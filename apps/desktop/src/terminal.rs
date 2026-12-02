//! Interactive PTY terminals for the workspace terminal panel (xterm.js on
//! the frontend, portable-pty on the backend).
//!
//! Ownership model: the handle map keeps the real `Child` (so `kill` works),
//! the reader thread owns a cloned reader, and shell exit is detected via
//! reader EOF (the slave end is dropped after spawn, so EOF is reliable).

use anyhow::{Context, Result};
use jcode_common::{TerminalDataEvent, TerminalExitEvent, EVENT_TERMINAL_DATA, EVENT_TERMINAL_EXIT};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter};

/// Recent output kept per terminal, so a phone attaching later sees context.
pub const SCROLLBACK_BYTES: usize = 128 * 1024;

/// Who opened a terminal: a desktop tab, or a paired phone (remote control).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminalOrigin {
    Desktop,
    Remote,
}

impl TerminalOrigin {
    pub fn as_str(self) -> &'static str {
        match self {
            TerminalOrigin::Desktop => "desktop",
            TerminalOrigin::Remote => "remote",
        }
    }
}

/// What a running terminal is, for the remote terminal list.
#[derive(Debug, Clone)]
pub struct TerminalInfo {
    pub id: String,
    pub title: String,
    /// Agent CLI tab (runs a command) rather than a plain shell.
    pub agent: bool,
    pub origin: TerminalOrigin,
    /// Agent CLI started with its bypass-permissions flags.
    pub bypass: bool,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
}

/// Output and lifecycle of terminals, for observers other than the webview.
#[derive(Debug, Clone)]
pub enum TerminalEvent {
    Data { id: String, data: String },
    Exit { id: String, code: Option<i32> },
    Resized { id: String, cols: u16, rows: u16 },
}

type Observer = Arc<dyn Fn(&TerminalEvent) + Send + Sync>;

/// Text ring buffer cut at char boundaries, plus the total output length
/// (the `seq` of terminal data events), plus a headless emulator of the
/// screen.
///
/// The raw tail alone cannot redraw a full-screen program (OpenCode, vim,
/// …): it only sends what changed, so replaying the last bytes on a blank
/// emulator left a nearly empty screen. [`Scrollback::replay`] therefore
/// adds a full repaint of the alternate screen from the emulator.
struct Scrollback(String, u64, vt100::Parser);

impl Default for Scrollback {
    fn default() -> Self {
        Self::new(24, 80)
    }
}

fn nz(n: u16) -> std::num::NonZeroU16 {
    std::num::NonZeroU16::new(n).unwrap_or(std::num::NonZeroU16::MIN)
}

impl Scrollback {
    fn new(rows: u16, cols: u16) -> Self {
        Self(String::new(), 0, vt100::Parser::new(nz(rows), nz(cols), 0))
    }

    fn resize(&mut self, rows: u16, cols: u16) {
        self.2.set_size(nz(rows), nz(cols));
    }

    /// What a fresh emulator needs to show the terminal as it is now: the
    /// recent output (history for the normal screen), then, while a
    /// full-screen program runs, its whole screen, and always the input
    /// modes (mouse reporting, application cursor, bracketed paste). Without
    /// them a re-attached phone lost touch scrolling in agent CLIs when the
    /// mode switch had left the raw tail.
    fn replay(&self) -> String {
        let screen = self.2.screen();
        let mut out = self.0.clone();
        if screen.alternate_screen() {
            out.push_str("\x1b[?1049h");
            out.push_str(&screen.state_formatted());
        } else {
            out.push_str(&screen.input_mode_formatted());
        }
        out
    }

    /// Append and return the new total.
    fn push(&mut self, data: &str) -> u64 {
        self.1 += data.len() as u64;
        self.2.process(data.as_bytes());
        self.0.push_str(data);
        if self.0.len() > SCROLLBACK_BYTES + SCROLLBACK_BYTES / 4 {
            let mut cut = self.0.len() - SCROLLBACK_BYTES;
            while !self.0.is_char_boundary(cut) {
                cut += 1;
            }
            self.0.drain(..cut);
        }
        self.1
    }
}

struct PtyHandle {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    /// Distinguishes successive terminals reusing the same id, so a stale
    /// reader thread never removes its replacement.
    generation: u64,
    info: TerminalInfo,
    scrollback: Arc<Mutex<Scrollback>>,
}

type HandleMap = Arc<Mutex<HashMap<String, PtyHandle>>>;

/// Cheap to clone (shared state), so commands can move it into
/// `spawn_blocking`.
#[derive(Clone, Default)]
pub struct TerminalManager {
    handles: HandleMap,
    next_generation: Arc<AtomicU64>,
    observer: Arc<RwLock<Option<Observer>>>,
}

/// Options beyond the PTY basics.
pub struct TerminalOptions<'a> {
    pub command: Option<&'a str>,
    /// Tab label shown to phones (e.g. "shell 2", "Claude Code").
    pub title: Option<&'a str>,
    pub origin: TerminalOrigin,
    pub bypass: bool,
}

fn lock(map: &HandleMap) -> std::sync::MutexGuard<'_, HashMap<String, PtyHandle>> {
    map.lock().unwrap_or_else(|e| e.into_inner())
}

/// The user's login shell (Unix).
pub(crate) fn user_shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| {
        if cfg!(target_os = "macos") {
            "/bin/zsh".to_string()
        } else {
            "/bin/bash".to_string()
        }
    })
}

fn default_shell() -> CommandBuilder {
    if cfg!(windows) {
        if let Some(pwsh) = which("pwsh.exe").or_else(|| which("powershell.exe")) {
            return CommandBuilder::new(pwsh);
        }
        return CommandBuilder::new("cmd.exe");
    }
    let shell = user_shell();
    // Started like the OS terminal (login + interactive on macOS, `bash -i`
    // on Linux), so the user's profile and rc files set the same PATH.
    let mut cmd = CommandBuilder::new(&shell);
    cmd.args(jcode_tool_terminal::user_path::interactive_shell_args(&shell));
    cmd
}

/// The process for a terminal: an interactive login shell, or (for agent
/// tabs) `command` run through that shell so the user's PATH and aliases
/// apply. Apps started from Finder do not inherit the terminal's PATH.
fn build_command(command: Option<&str>) -> CommandBuilder {
    let Some(command) = command.map(str::trim).filter(|c| !c.is_empty()) else {
        return default_shell();
    };
    if cfg!(windows) {
        if let Some(pwsh) = which("pwsh.exe").or_else(|| which("powershell.exe")) {
            let mut cmd = CommandBuilder::new(pwsh);
            cmd.args(["-NoLogo", "-Command", command]);
            return cmd;
        }
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.args(["/C", command]);
        return cmd;
    }
    let mut cmd = default_shell();
    cmd.args(["-c", command]);
    cmd
}

pub(crate) fn which(prog: &str) -> Option<String> {
    which_in(prog, &std::env::var("PATH").unwrap_or_default())
}

/// `prog` in the directories of `path` (a PATH value).
pub(crate) fn which_in(prog: &str, path: &str) -> Option<String> {
    for dir in path.split(if cfg!(windows) { ';' } else { ':' }) {
        let candidate = Path::new(dir).join(prog);
        if candidate.is_file() {
            return candidate.to_str().map(String::from);
        }
    }
    None
}

impl TerminalManager {
    /// Receive every terminal's output, exit and resize (remote control).
    pub fn set_observer(&self, f: impl Fn(&TerminalEvent) + Send + Sync + 'static) {
        *self.observer.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(f));
    }

    fn notify(observer: &RwLock<Option<Observer>>, ev: TerminalEvent) {
        let f = observer.read().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(f) = f {
            f(&ev);
        }
    }

    /// Spawn a new terminal. `id` is chosen by the frontend (or the remote
    /// controller); `opts.command`, when set, runs instead of an interactive
    /// shell (agent CLI tabs).
    pub fn create_with(
        &self,
        app: &AppHandle,
        id: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        opts: TerminalOptions<'_>,
    ) -> Result<()> {
        let command = opts.command;
        {
            let mut handles = lock(&self.handles);
            if let Some(h) = handles.get_mut(id) {
                // Reuse only a live shell; replace one that has exited.
                match h.child.try_wait() {
                    Ok(None) => return Ok(()), // already running
                    _ => {
                        if let Some(mut dead) = handles.remove(id) {
                            let _ = dead.child.kill();
                        }
                    }
                }
            }
        }
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("opening pty")?;

        let mut cmd = build_command(command);
        cmd.cwd(cwd);
        // Windows: the PATH of a new terminal, so programs installed while
        // the app runs (e.g. from an agent's install tab) are found.
        if let Some(path) = jcode_tool_terminal::user_path::fresh_windows_path() {
            cmd.env("PATH", path);
        }
        // Apps launched from Finder/launchd inherit an environment WITHOUT
        // TERM. Without a terminal description the shell cannot move the
        // cursor left, so Backspace echoes a space and the cursor moves
        // RIGHT instead of erasing (verified with examples/pty_probe.rs).
        // xterm.js speaks xterm-256color.
        if cmd.get_env("TERM").is_none() {
            cmd.env("TERM", "xterm-256color");
        }
        cmd.env("COLORTERM", "truecolor");
        // Never hand provider API keys / tokens from the app's environment
        // to the interactive shell (or anything it runs).
        for key in jcode_tool_terminal::scrubbed_env_keys() {
            cmd.env_remove(key);
        }
        let child = pair.slave.spawn_command(cmd).context("spawning terminal process")?;
        drop(pair.slave); // close the slave end in the parent so EOF works

        let mut reader = pair
            .master
            .try_clone_reader()
            .context("cloning pty reader")?;
        let writer = pair.master.take_writer().context("taking pty writer")?;

        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        let command = command.map(str::trim).filter(|c| !c.is_empty());
        let title = opts
            .title
            .map(|t| t.trim().chars().take(80).collect::<String>())
            .filter(|t| !t.is_empty())
            .or_else(|| command.and_then(|c| c.split_whitespace().next()).map(str::to_string))
            .unwrap_or_else(|| "shell".to_string());
        let scrollback = Arc::new(Mutex::new(Scrollback::new(rows, cols)));
        // Insert before the reader starts so its EOF cleanup always finds it.
        lock(&self.handles).insert(
            id.to_string(),
            PtyHandle {
                writer,
                master: pair.master,
                child,
                generation,
                info: TerminalInfo {
                    id: id.to_string(),
                    title,
                    agent: command.is_some(),
                    origin: opts.origin,
                    bypass: opts.bypass && command.is_some(),
                    cwd: cwd.to_path_buf(),
                    cols,
                    rows,
                },
                scrollback: scrollback.clone(),
            },
        );
        let observer = self.observer.clone();

        // Reader thread: forward PTY output; EOF means the shell exited.
        // UTF-8 sequences can be split across read() chunks — keep the
        // incomplete tail in a buffer instead of corrupting it with lossy
        // conversion (which would inject U+FFFD into the terminal stream).
        let app_reader = app.clone();
        let term_id = id.to_string();
        let handles = self.handles.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let data = match std::str::from_utf8(&pending) {
                            Ok(s) => {
                                let s = s.to_string();
                                pending.clear();
                                s
                            }
                            Err(e) => {
                                let valid = e.valid_up_to();
                                let s = String::from_utf8_lossy(&pending[..valid]).to_string();
                                pending.drain(..valid);
                                if let Some(invalid_len) = e.error_len() {
                                    // Truly invalid bytes (not just an
                                    // incomplete tail): drop them to resync.
                                    pending.drain(..invalid_len);
                                }
                                s
                            }
                        };
                        if !data.is_empty() {
                            let seq = scrollback.lock().unwrap_or_else(|e| e.into_inner()).push(&data);
                            Self::notify(&observer, TerminalEvent::Data { id: term_id.clone(), data: data.clone() });
                            let _ = app_reader.emit(
                                EVENT_TERMINAL_DATA,
                                TerminalDataEvent {
                                    terminal_id: term_id.clone(),
                                    data,
                                    seq,
                                },
                            );
                        }
                    }
                }
            }
            // Shell exited: drop our handle (unless it was already killed or
            // replaced) and reap the child to get its exit code.
            let removed = {
                let mut map = lock(&handles);
                if map.get(&term_id).is_some_and(|h| h.generation == generation) {
                    map.remove(&term_id)
                } else {
                    None
                }
            };
            let code = removed.and_then(|mut h| {
                h.child.wait().ok().map(|s| s.exit_code() as i32)
            });
            Self::notify(&observer, TerminalEvent::Exit { id: term_id.clone(), code });
            let _ = app_reader.emit(
                EVENT_TERMINAL_EXIT,
                TerminalExitEvent {
                    terminal_id: term_id,
                    code,
                },
            );
        });

        Ok(())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<()> {
        let mut handles = lock(&self.handles);
        let handle = handles
            .get_mut(id)
            .ok_or_else(|| anyhow::anyhow!("terminal {id} not found"))?;
        handle
            .writer
            .write_all(data.as_bytes())
            .context("writing to pty")?;
        handle.writer.flush().ok();
        Ok(())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        let mut handles = lock(&self.handles);
        let handle = handles
            .get_mut(id)
            .ok_or_else(|| anyhow::anyhow!("terminal {id} not found"))?;
        let changed = handle.info.cols != cols || handle.info.rows != rows;
        handle.info.cols = cols;
        handle.info.rows = rows;
        handle.scrollback.lock().unwrap_or_else(|e| e.into_inner()).resize(rows, cols);
        handle
            .master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("resizing pty")?;
        drop(handles);
        if changed {
            Self::notify(&self.observer, TerminalEvent::Resized { id: id.to_string(), cols, rows });
        }
        Ok(())
    }

    /// Running terminals.
    pub fn infos(&self) -> Vec<TerminalInfo> {
        lock(&self.handles).values().map(|h| h.info.clone()).collect()
    }

    pub fn info(&self, id: &str) -> Option<TerminalInfo> {
        lock(&self.handles).get(id).map(|h| h.info.clone())
    }

    /// The recent output of a terminal (up to [`SCROLLBACK_BYTES`]), plus a
    /// repaint of a full-screen program's screen (see [`Scrollback::replay`]).
    pub fn scrollback(&self, id: &str) -> Option<String> {
        let sb = lock(&self.handles).get(id).map(|h| h.scrollback.clone())?;
        let text = sb.lock().unwrap_or_else(|e| e.into_inner()).replay();
        Some(text)
    }

    /// The recent output and its end `seq`, taken atomically: data events
    /// with a larger `seq` come after the snapshot.
    pub fn snapshot(&self, id: &str) -> Option<(String, u64)> {
        let sb = lock(&self.handles).get(id).map(|h| h.scrollback.clone())?;
        let sb = sb.lock().unwrap_or_else(|e| e.into_inner());
        Some((sb.replay(), sb.1))
    }

    pub fn kill(&self, id: &str) -> Result<()> {
        let removed = lock(&self.handles).remove(id);
        if let Some(mut handle) = removed {
            let _ = handle.child.kill();
            let _ = handle.child.wait();
        }
        Ok(())
    }

    pub fn kill_all(&self) {
        let drained: Vec<PtyHandle> = lock(&self.handles).drain().map(|(_, h)| h).collect();
        for mut h in drained {
            let _ = h.child.kill();
            let _ = h.child.wait();
        }
    }

    pub fn list(&self) -> Vec<String> {
        lock(&self.handles).keys().cloned().collect()
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn argv(cmd: &CommandBuilder) -> Vec<String> {
        cmd.get_argv()
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn plain_terminal_is_interactive_login_shell() {
        let a = argv(&build_command(None));
        assert_eq!(a[0], user_shell());
        assert_eq!(&a[1..], shell_args());
    }

    fn shell_args() -> Vec<&'static str> {
        jcode_tool_terminal::user_path::interactive_shell_args(&user_shell()).to_vec()
    }

    #[test]
    fn agent_command_runs_through_login_shell() {
        let a = argv(&build_command(Some("goose session")));
        assert_eq!(a[0], user_shell());
        assert_eq!(&a[1..], [shell_args(), vec!["-c", "goose session"]].concat());
    }

    #[test]
    fn replay_repaints_a_full_screen_program() {
        let mut sb = Scrollback::new(5, 20);
        sb.push("$ opencode\r\n\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[2J\x1b[1;1HHasil kerja\x1b[3;1Hbaris tiga");
        // Lots of small updates push the first paint out of the raw tail.
        for i in 0..(SCROLLBACK_BYTES / 2) {
            sb.push(&format!("\x1b[5;1H{}", i % 10));
        }
        assert!(!sb.0.contains("Hasil kerja"));
        let replay = sb.replay();
        let mut fresh = vt100::Parser::new(nz(5), nz(20), 0);
        fresh.process(replay.as_bytes());
        let text = fresh.screen().contents();
        assert!(fresh.screen().alternate_screen());
        assert!(text.contains("Hasil kerja") && text.contains("baris tiga"), "{text}");

        // Mouse reporting survives even when its switch left the raw tail.
        let mut fresh = vt100::Parser::new(nz(5), nz(20), 0);
        fresh.process(replay.as_bytes());
        assert!(fresh.screen().mouse_protocol_mode() != vt100::MouseProtocolMode::None);

        // Back on the normal screen: the raw output, plus the input modes.
        sb.push("\x1b[?1049l");
        assert!(sb.replay().starts_with(&sb.0));
        assert!(!sb.replay()[sb.0.len()..].contains("\x1b[?1049h"));
    }

    #[test]
    fn scrollback_keeps_the_newest_output_at_char_boundaries() {
        let mut sb = Scrollback::default();
        for _ in 0..(SCROLLBACK_BYTES / 4) {
            sb.push("é ab"); // 5 bytes with a 2-byte char
        }
        assert!(sb.0.len() <= SCROLLBACK_BYTES + SCROLLBACK_BYTES / 4);
        assert!(sb.0.len() >= SCROLLBACK_BYTES);
        let total = sb.push("END");
        assert!(sb.0.ends_with("END"));
        // The total counts everything written, not just what is kept.
        assert_eq!(total, (SCROLLBACK_BYTES / 4 * 5 + 3) as u64);
    }

    #[test]
    fn blank_command_is_a_plain_shell() {
        let a = argv(&build_command(Some("   ")));
        assert_eq!(&a[1..], shell_args());
    }
}
