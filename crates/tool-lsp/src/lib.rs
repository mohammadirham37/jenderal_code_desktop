//! Language-server diagnostics for files the agent just wrote, so the model
//! sees type and syntax errors right after an edit (like opencode).
//!
//! One server per (workspace root, language), started lazily in the
//! background on the first edit of a matching file. Servers come from the
//! user's PATH (login shell) or, when allowed, are downloaded and run with
//! `npx`. A server that fails to start is not retried for a while.

mod client;
pub mod editor;
pub mod format;

pub use client::{Diagnostic, Location, LspClient};

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::process::{Child, Command};
use tokio::sync::watch;

/// Wait for a server started by this edit before giving up on diagnostics.
const FIRST_START_WAIT: Duration = Duration::from_secs(8);
/// Wait for diagnostics after each change.
const DIAGNOSTICS_WAIT: Duration = Duration::from_secs(5);
/// `initialize` can take long when npx downloads the server first.
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(180);
const RETRY_FAILED_AFTER: Duration = Duration::from_secs(300);
/// Errors reported to the model per file.
const MAX_REPORTED: usize = 20;
/// On-demand queries (`lsp` tool) wait longer for a server that is
/// starting (npx may download it first).
const QUERY_START_WAIT: Duration = Duration::from_secs(45);
/// Definition/references/hover answer time (servers index on first use).
const QUERY_TIMEOUT: Duration = Duration::from_secs(30);

/// An on-demand language-server request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Query {
    Definition,
    References,
    Hover,
}

#[derive(Debug, Clone, PartialEq)]
pub enum QueryResult {
    Locations(Vec<Location>),
    Hover(Option<String>),
}

struct ServerSpec {
    id: &'static str,
    extensions: &'static [&'static str],
    /// Installed binary + arguments.
    command: &'static [&'static str],
    /// `npx` fallback that downloads the server.
    npx: Option<&'static [&'static str]>,
}

const SERVERS: &[ServerSpec] = &[
    ServerSpec {
        id: "typescript",
        extensions: &["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
        // vtsls bundles TypeScript, so it also works in projects without a
        // `typescript` dependency (typescript-language-server refuses those).
        command: &["vtsls", "--stdio"],
        npx: Some(&["npx", "--yes", "@vtsls/language-server", "--stdio"]),
    },
    ServerSpec {
        id: "php",
        extensions: &["php"],
        command: &["intelephense", "--stdio"],
        npx: Some(&["npx", "--yes", "intelephense", "--stdio"]),
    },
    ServerSpec {
        id: "python",
        extensions: &["py", "pyi"],
        command: &["pyright-langserver", "--stdio"],
        npx: Some(&["npx", "--yes", "-p", "pyright", "pyright-langserver", "--stdio"]),
    },
    ServerSpec { id: "rust", extensions: &["rs"], command: &["rust-analyzer"], npx: None },
    ServerSpec { id: "go", extensions: &["go"], command: &["gopls"], npx: None },
];

fn language_id(ext: &str) -> &'static str {
    match ext {
        "ts" | "mts" | "cts" => "typescript",
        "tsx" => "typescriptreact",
        "js" | "mjs" | "cjs" => "javascript",
        "jsx" => "javascriptreact",
        "php" => "php",
        "py" | "pyi" => "python",
        "rs" => "rust",
        "go" => "go",
        _ => "plaintext",
    }
}

enum Slot {
    Starting(watch::Receiver<bool>),
    Ready(Arc<LspClient>),
    Failed(Instant),
}

struct Server {
    slot: Slot,
    child: Option<Child>,
}

/// Whether the user trusts a project root (canonical) to run its own
/// tooling: language servers build and load project code (rust-analyzer
/// runs `build.rs` and proc-macros, TypeScript servers load plugins from
/// `node_modules`, ...).
pub type TrustCheck = Arc<dyn Fn(&Path) -> bool + Send + Sync>;

/// What the agent's `lsp` tool reports for a project the user has not
/// trusted.
pub const UNTRUSTED_MESSAGE: &str = "code intelligence is off for this project until the user trusts it in the \
     editor (language servers run the project's own build scripts and packages); use fs_read and search instead";

#[derive(Default)]
pub struct LspManager {
    servers: Arc<Mutex<HashMap<(PathBuf, &'static str), Server>>>,
    /// The code editor's unsaved buffers by absolute path (see `editor`).
    editor_docs: Mutex<HashMap<PathBuf, editor::EditorDoc>>,
    /// Which roots may start servers; `None` trusts no project.
    trust: Option<TrustCheck>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl LspManager {
    /// A manager that trusts no project (servers never start).
    pub fn new() -> Self {
        Self::default()
    }

    /// A manager that starts servers only for roots `trust` accepts. This
    /// is the single gate for the editor, the `lsp` tool and post-write
    /// diagnostics.
    pub fn with_trust(trust: impl Fn(&Path) -> bool + Send + Sync + 'static) -> Self {
        let mut m = Self::default();
        m.trust = Some(Arc::new(trust));
        m
    }

    /// The user trusts `root` to run its own tooling.
    pub fn is_trusted(&self, root: &Path) -> bool {
        self.trust.as_ref().is_some_and(|t| t(root))
    }

    /// Stop the servers of one project (its trust was revoked).
    pub fn stop_root(&self, root: &Path) {
        let mut servers = lock(&self.servers);
        let keys: Vec<_> = servers.keys().filter(|(r, _)| r == root).cloned().collect();
        for key in keys {
            if let Some(mut server) = servers.remove(&key) {
                if let Some(child) = server.child.as_mut() {
                    let _ = child.start_kill();
                }
            }
        }
    }

    /// Diagnostics for `file` (absolute, inside `root`) with content `text`.
    /// `None` when no server applies, it is not available, or it did not
    /// answer in time; never an error for the caller to surface.
    pub async fn diagnostics(&self, root: &Path, file: &Path, text: &str, allow_download: bool) -> Option<Vec<Diagnostic>> {
        let ext = file.extension()?.to_str()?.to_ascii_lowercase();
        let spec = SERVERS.iter().find(|s| s.extensions.contains(&ext.as_str()))?;
        let client = self.client(root, spec, allow_download).await?;
        client.diagnostics(file, language_id(&ext), text, DIAGNOSTICS_WAIT).await.ok()
    }

    /// The server that handles `file` and its language id, or why there is
    /// none.
    fn spec_for(file: &Path) -> anyhow::Result<(&'static ServerSpec, &'static str)> {
        let ext = file.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
        match SERVERS.iter().find(|s| s.extensions.contains(&ext.as_str())) {
            Some(spec) => Ok((spec, language_id(&ext))),
            None => anyhow::bail!(
                "no language server for {} files (supported: TypeScript/JavaScript, PHP, Python, Rust, Go)",
                if ext.is_empty() { "these".to_string() } else { format!(".{ext}") }
            ),
        }
    }

    /// A ready client for an on-demand query, with a clear error when the
    /// server is missing or did not start in time.
    async fn query_client(&self, root: &Path, file: &Path, allow_download: bool) -> anyhow::Result<(Arc<LspClient>, &'static str)> {
        let (spec, lang) = Self::spec_for(file)?;
        if !self.is_trusted(root) {
            anyhow::bail!(UNTRUSTED_MESSAGE);
        }
        match self.client_with_wait(root, spec, allow_download, QUERY_START_WAIT).await {
            Some(c) => Ok((c, lang)),
            None if resolve_command(spec, allow_download).is_none() => anyhow::bail!(
                "the {} language server (`{}`) is not installed{}",
                spec.id,
                spec.command[0],
                if spec.npx.is_some() && !allow_download {
                    "; install it or enable automatic language-server downloads in Settings"
                } else {
                    ""
                }
            ),
            None => anyhow::bail!("the {} language server did not start (or is still starting); try again shortly", spec.id),
        }
    }

    /// On-demand diagnostics (every severity) for `file`.
    pub async fn query_diagnostics(&self, root: &Path, file: &Path, text: &str, allow_download: bool) -> anyhow::Result<Vec<Diagnostic>> {
        let (client, lang) = self.query_client(root, file, allow_download).await?;
        client.diagnostics(file, lang, text, DIAGNOSTICS_WAIT).await
    }

    /// Definition, references or hover at a 1-based `(line, column)`
    /// (column counted in characters; converted to LSP's UTF-16 offsets).
    pub async fn query(
        &self,
        root: &Path,
        file: &Path,
        text: &str,
        allow_download: bool,
        query: Query,
        (line, column): (u32, u32),
    ) -> anyhow::Result<QueryResult> {
        let position = lsp_position(text, line, column)?;
        let (client, lang) = self.query_client(root, file, allow_download).await?;
        Ok(match query {
            Query::Definition => QueryResult::Locations(
                client.locations("textDocument/definition", file, lang, text, position, QUERY_TIMEOUT).await?,
            ),
            Query::References => QueryResult::Locations(
                client.locations("textDocument/references", file, lang, text, position, QUERY_TIMEOUT).await?,
            ),
            Query::Hover => QueryResult::Hover(client.hover(file, lang, text, position, QUERY_TIMEOUT).await?),
        })
    }

    async fn client(&self, root: &Path, spec: &'static ServerSpec, allow_download: bool) -> Option<Arc<LspClient>> {
        self.client_with_wait(root, spec, allow_download, FIRST_START_WAIT).await
    }

    async fn client_with_wait(
        &self,
        root: &Path,
        spec: &'static ServerSpec,
        allow_download: bool,
        wait: Duration,
    ) -> Option<Arc<LspClient>> {
        if !self.is_trusted(root) {
            return None;
        }
        let key = (root.to_path_buf(), spec.id);
        let mut ready = {
            let mut servers = lock(&self.servers);
            match servers.get(&key).map(|s| &s.slot) {
                Some(Slot::Ready(c)) if c.is_alive() => return Some(c.clone()),
                Some(Slot::Starting(rx)) => rx.clone(),
                Some(Slot::Failed(at)) if at.elapsed() < RETRY_FAILED_AFTER => return None,
                _ => {
                    let argv = resolve_command(spec, allow_download)?;
                    let (tx, rx) = watch::channel(false);
                    servers.insert(key.clone(), Server { slot: Slot::Starting(rx.clone()), child: None });
                    let servers = self.servers.clone();
                    let root = root.to_path_buf();
                    tokio::spawn(async move {
                        let started = start_server(&argv, &root).await;
                        let mut map = lock(&servers);
                        let entry = map.entry(key).or_insert(Server { slot: Slot::Failed(Instant::now()), child: None });
                        match started {
                            Some((client, child)) => {
                                entry.slot = Slot::Ready(client);
                                entry.child = Some(child);
                            }
                            None => entry.slot = Slot::Failed(Instant::now()),
                        }
                        drop(map);
                        let _ = tx.send(true);
                    });
                    rx
                }
            }
        };
        // Give a server that is starting a little time; later edits will
        // find it ready.
        let _ = tokio::time::timeout(wait, ready.wait_for(|done| *done)).await;
        match lock(&self.servers).get(&(root.to_path_buf(), spec.id)).map(|s| &s.slot) {
            Some(Slot::Ready(c)) if c.is_alive() => Some(c.clone()),
            _ => None,
        }
    }

    /// Stop every language server (app exit).
    pub fn shutdown(&self) {
        for (_, mut server) in lock(&self.servers).drain() {
            if let Some(child) = server.child.as_mut() {
                let _ = child.start_kill();
            }
        }
    }
}

impl Drop for LspManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// argv for the installed server, else the npx fallback when allowed.
fn resolve_command(spec: &ServerSpec, allow_download: bool) -> Option<Vec<String>> {
    let path = search_path();
    let owned = |argv: &[&str]| argv.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    if find_program(spec.command[0], &path).is_some() {
        return Some(owned(spec.command));
    }
    match spec.npx {
        Some(npx) if allow_download && find_program("npx", &path).is_some() => Some(owned(npx)),
        _ => None,
    }
}

/// The login-shell PATH without relative entries (`.`, `node_modules/.bin`),
/// which would resolve inside whatever directory a program runs in.
fn search_path() -> String {
    let path = jcode_tool_terminal::user_path::user_path()
        .map(String::from)
        .unwrap_or_else(|| std::env::var("PATH").unwrap_or_default());
    absolute_path_entries(&path)
}

fn absolute_path_entries(path: &str) -> String {
    let dirs: Vec<PathBuf> = std::env::split_paths(path).filter(|d| d.is_absolute()).collect();
    std::env::join_paths(dirs).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The working directory for `npx`: never the project, so its `.npmrc`
/// (registry) and `node_modules` do not decide what runs. The empty
/// `package.json` stops npm's search for a project further up; the user's
/// own npm config still applies.
pub fn neutral_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .map(PathBuf::from)
            .filter(|h| h.is_absolute());
        let dir = match home {
            Some(h) => h.join(".config").join("jenderalcode").join("npx-cwd"),
            None => std::env::temp_dir().join("jenderalcode-npx-cwd"),
        };
        let _ = std::fs::create_dir_all(&dir);
        let pkg = dir.join("package.json");
        if !pkg.is_file() {
            let _ = std::fs::write(&pkg, "{\"name\": \"jenderalcode-npx-cwd\", \"private\": true}\n");
        }
        dir
    })
    .clone()
}

/// `npx` (any spelling, e.g. `npx.cmd`) as the program of `argv`.
fn is_npx(program: &str) -> bool {
    Path::new(program).file_stem().is_some_and(|s| s.eq_ignore_ascii_case("npx"))
}

fn find_program(name: &str, path: &str) -> Option<PathBuf> {
    std::env::split_paths(path).map(|d| d.join(name)).find(|p| p.is_file())
}

async fn start_server(argv: &[String], root: &Path) -> Option<(Arc<LspClient>, Child)> {
    let path = search_path();
    let program = find_program(&argv[0], &path)?;
    let mut cmd = Command::new(program);
    jcode_tool_terminal::hide_console_async(&mut cmd);
    // The server learns the project from `rootUri`; npx must not run there.
    let cwd = if is_npx(&argv[0]) { neutral_dir() } else { root.to_path_buf() };
    cmd.args(&argv[1..])
        .current_dir(cwd)
        .env("PATH", &path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    for key in jcode_tool_terminal::scrubbed_env_keys() {
        cmd.env_remove(key);
    }
    let mut child = cmd.spawn().ok()?;
    let client = LspClient::start(child.stdout.take()?, child.stdin.take()?);
    if client.initialize(root, INITIALIZE_TIMEOUT).await.is_err() {
        let _ = child.start_kill();
        return None;
    }
    Some((client, child))
}

/// 0-based LSP position (UTF-16 character offset) for a 1-based line and
/// character column.
pub fn lsp_position(text: &str, line: u32, column: u32) -> anyhow::Result<(u32, u32)> {
    if line == 0 || column == 0 {
        anyhow::bail!("line and character are 1-based");
    }
    let total = text.lines().count().max(1);
    let Some(content) = text.lines().nth(line as usize - 1).or((text.is_empty() && line == 1).then_some("")) else {
        anyhow::bail!("line {line} is past the end of the file ({total} lines)");
    };
    let utf16: usize = content.chars().take(column as usize - 1).map(char::len_utf16).sum();
    Ok((line - 1, utf16 as u32))
}

/// Every diagnostic of a file, for the `lsp` tool.
pub fn format_all(path: &str, diagnostics: &[Diagnostic]) -> String {
    if diagnostics.is_empty() {
        return format!("No diagnostics for {path}.");
    }
    let label = |s: u8| match s {
        1 => "ERROR",
        2 => "WARN",
        3 => "INFO",
        _ => "HINT",
    };
    let mut sorted: Vec<&Diagnostic> = diagnostics.iter().collect();
    sorted.sort_by_key(|d| (d.severity, d.line, d.column));
    let mut out = format!("{} diagnostic(s) in {path}:\n", diagnostics.len());
    for d in sorted.iter().take(100) {
        out.push_str(&format!("{} [{}:{}] {}\n", label(d.severity), d.line, d.column, d.message.lines().next().unwrap_or_default()));
    }
    if sorted.len() > 100 {
        out.push_str(&format!("... and {} more\n", sorted.len() - 100));
    }
    out
}

/// Text appended to a tool result: the file's errors, if any.
pub fn format_errors(path: &str, diagnostics: &[Diagnostic]) -> Option<String> {
    let errors: Vec<&Diagnostic> = diagnostics.iter().filter(|d| d.severity == 1).collect();
    if errors.is_empty() {
        return None;
    }
    let mut out = format!("\n\nThe language server reports {} error(s) in {path} after this change:\n", errors.len());
    for d in errors.iter().take(MAX_REPORTED) {
        let message = d.message.lines().next().unwrap_or_default();
        out.push_str(&format!("ERROR [{}:{}] {message}\n", d.line, d.column));
    }
    if errors.len() > MAX_REPORTED {
        out.push_str(&format!("... and {} more\n", errors.len() - MAX_REPORTED));
    }
    out.push_str("Fix them unless they are expected (e.g. code you are about to add).");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_errors_are_reported() {
        let d = |severity, message: &str| Diagnostic { line: 3, column: 5, severity, message: message.into() };
        assert_eq!(format_errors("a.ts", &[d(2, "unused")]), None);
        let out = format_errors("a.ts", &[d(1, "Cannot find name 'x'.\nmore"), d(2, "unused")]).unwrap();
        assert!(out.contains("1 error(s) in a.ts"));
        assert!(out.contains("ERROR [3:5] Cannot find name 'x'."));
        assert!(!out.contains("unused") && !out.contains("more"));
    }

    #[test]
    fn positions_are_converted_to_utf16() {
        let text = "fn a() {}\nlet é😀x = 1;\n";
        assert_eq!(lsp_position(text, 1, 4).unwrap(), (0, 3));
        // `é` is one UTF-16 unit, the emoji two.
        assert_eq!(lsp_position(text, 2, 7).unwrap(), (1, 7));
        assert!(lsp_position(text, 9, 1).unwrap_err().to_string().contains("past the end"));
        assert!(lsp_position(text, 0, 1).is_err());
        assert_eq!(lsp_position("", 1, 1).unwrap(), (0, 0));
    }

    #[test]
    fn all_diagnostics_are_listed_by_severity() {
        let d = |severity, line, message: &str| Diagnostic { line, column: 1, severity, message: message.into() };
        let out = format_all("a.ts", &[d(2, 1, "unused"), d(1, 9, "bad type")]);
        assert!(out.starts_with("2 diagnostic(s) in a.ts:\nERROR [9:1] bad type\nWARN [1:1] unused"), "{out}");
        assert_eq!(format_all("a.ts", &[]), "No diagnostics for a.ts.");
    }

    #[tokio::test]
    async fn queries_explain_missing_servers() {
        let m = LspManager::new();
        let e = m.query(Path::new("/tmp"), Path::new("/tmp/a.txt"), "x", false, Query::Hover, (1, 1)).await.unwrap_err();
        assert!(e.to_string().contains("no language server for .txt files"), "{e}");
    }

    #[tokio::test]
    async fn unknown_extensions_have_no_server() {
        let m = LspManager::new();
        assert!(m.diagnostics(Path::new("/tmp"), Path::new("/tmp/a.txt"), "x", true).await.is_none());
    }

    /// Untrusted projects never start a server: queries explain why,
    /// diagnostics stay silent and the editor is told trust is needed.
    #[tokio::test]
    async fn untrusted_projects_start_no_server() {
        let trusted = PathBuf::from("/trusted/project");
        let t = trusted.clone();
        let m = LspManager::with_trust(move |root| root == t);
        assert!(m.is_trusted(&trusted));
        assert!(!m.is_trusted(Path::new("/other")));
        assert!(!LspManager::new().is_trusted(&trusted));

        let root = Path::new("/other");
        let e = m.query(root, &root.join("a.ts"), "x", true, Query::Hover, (1, 1)).await.unwrap_err();
        assert!(e.to_string().contains("until the user trusts it"), "{e}");
        let e = m.query_diagnostics(root, &root.join("a.rs"), "x", true).await.unwrap_err();
        assert!(e.to_string().contains("until the user trusts it"), "{e}");
        assert!(m.diagnostics(root, &root.join("a.ts"), "x", true).await.is_none());
        assert!(lock(&m.servers).is_empty(), "nothing was started");
    }

    #[test]
    fn relative_path_entries_are_dropped() {
        let abs = if cfg!(windows) { "C:\\bin" } else { "/usr/bin" };
        let joined = std::env::join_paths([abs, ".", "node_modules/.bin"]).unwrap();
        assert_eq!(absolute_path_entries(&joined.to_string_lossy()), abs);
    }

    #[test]
    fn npx_runs_outside_the_project() {
        assert!(is_npx("npx") && is_npx("/usr/local/bin/npx") && is_npx("npx.cmd"));
        assert!(!is_npx("vtsls"));
        let dir = neutral_dir();
        assert!(dir.is_absolute() && dir.join("package.json").is_file());
    }
}

/// Live checks against real servers (downloads via npx):
/// `cargo test -p jcode-tool-lsp live_ -- --ignored --nocapture`.
#[cfg(test)]
mod live {
    use super::*;

    async fn run(file: &str, text: &str) -> Option<Vec<Diagnostic>> {
        jcode_tool_terminal::user_path::init_from_login_shell();
        let dir = std::env::temp_dir().join(format!("jcode-lsp-live-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(file);
        std::fs::write(&path, text).unwrap();
        let m = LspManager::with_trust(|_| true);
        // First call starts the server; retry until it is ready.
        for _ in 0..40 {
            if let Some(d) = m.diagnostics(&dir, &path, text, true).await {
                return Some(d);
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        None
    }

    #[tokio::test]
    #[ignore]
    async fn live_php_syntax_error() {
        let d = run("broken.php", "<?php\nfunction a( {\n  return 1;\n}\n").await.expect("diagnostics");
        println!("{d:#?}");
        assert!(d.iter().any(|d| d.severity == 1));
    }

    #[tokio::test]
    #[ignore]
    async fn live_typescript_type_error() {
        let d = run("broken.ts", "const n: number = \"text\";\n").await.expect("diagnostics");
        println!("{d:#?}");
        assert!(d.iter().any(|d| d.severity == 1));
    }
}
