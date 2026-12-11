//! Command-line formatters used when no language server formats a file:
//! Prettier, gofmt, rustfmt, ruff / black. They read the buffer on stdin
//! and run with the login-shell PATH, never through a shell; `npx` (and
//! Prettier in an untrusted project) runs from a neutral directory, the
//! others in the project directory.
//!
//! In a project the user has not trusted nothing may execute project code:
//! no `node_modules/.bin`, and Prettier runs with `--no-config` (its config
//! files are JavaScript and can load plugins). gofmt, rustfmt, ruff and
//! black only read their config.

use anyhow::{anyhow, bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

const TIMEOUT: Duration = Duration::from_secs(10);
/// `npx` may download Prettier first.
const NPX_TIMEOUT: Duration = Duration::from_secs(60);

/// Extensions Prettier formats.
pub const PRETTIER_EXTS: &[&str] = &[
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "json", "jsonc", "css", "scss", "less",
    "html", "htm", "vue", "md", "markdown", "yaml", "yml", "graphql",
];

/// The project's own Prettier (`node_modules/.bin/prettier`), for files it
/// formats.
pub fn local_prettier(root: &Path, ext: &str) -> Option<PathBuf> {
    if !PRETTIER_EXTS.contains(&ext) {
        return None;
    }
    let bin = root.join("node_modules").join(".bin");
    let candidates: &[&str] = if cfg!(windows) {
        &["prettier.cmd", "prettier.exe", "prettier"]
    } else {
        &["prettier"]
    };
    candidates.iter().map(|c| bin.join(c)).find(|p| p.is_file())
}

pub fn prettier_argv(program: &str, file: &Path) -> Vec<String> {
    vec![
        program.into(),
        "--stdin-filepath".into(),
        file.to_string_lossy().into_owned(),
    ]
}

/// The fallback formatter for a file extension: its name and argv.
/// `has(program)` says whether a program is on the PATH; `local_prettier`
/// is the project's Prettier, if any (ignored unless `trusted`).
pub fn choose_fallback(
    ext: &str,
    file: &Path,
    local_prettier: Option<&Path>,
    allow_download: bool,
    trusted: bool,
    has: impl Fn(&str) -> bool,
) -> Option<(&'static str, Vec<String>)> {
    let file_arg = file.to_string_lossy().into_owned();
    let owned = |argv: &[&str]| argv.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    if PRETTIER_EXTS.contains(&ext) {
        let mut argv = match local_prettier {
            Some(p) if trusted => prettier_argv(&p.to_string_lossy(), file),
            _ if has("prettier") => prettier_argv("prettier", file),
            _ if allow_download && has("npx") => {
                let mut argv = owned(&["npx", "--yes", "prettier"]);
                argv.extend(["--stdin-filepath".to_string(), file_arg]);
                argv
            }
            _ => return None,
        };
        if !trusted {
            // Plugins only come from config files in Prettier 3.
            argv.push("--no-config".into());
        }
        return Some(("prettier", argv));
    }
    match ext {
        "go" if has("gofmt") => Some(("gofmt", owned(&["gofmt"]))),
        "rs" if has("rustfmt") => Some(("rustfmt", owned(&["rustfmt", "--edition", "2021"]))),
        "py" | "pyi" if has("ruff") => {
            let mut argv = owned(&["ruff", "format", "--stdin-filename"]);
            argv.extend([file_arg, "-".into()]);
            Some(("ruff", argv))
        }
        "py" | "pyi" if has("black") => {
            let mut argv = owned(&["black", "-q", "--stdin-filename"]);
            argv.extend([file_arg, "-".into()]);
            Some(("black", argv))
        }
        _ => None,
    }
}

/// `name` on `path` (with the usual Windows extensions).
pub fn find_program(name: &str, path: &str) -> Option<PathBuf> {
    let p = Path::new(name);
    if p.is_absolute() {
        return p.is_file().then(|| p.to_path_buf());
    }
    let exts: &[&str] = if cfg!(windows) {
        &["", ".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };
    std::env::split_paths(path)
        .flat_map(|d| exts.iter().map(move |e| d.join(format!("{name}{e}"))))
        .find(|p| p.is_file())
}

/// Where a fallback formatter runs: `npx` never in the project (its
/// `.npmrc` / `node_modules` would choose the package), nor Prettier in an
/// untrusted project.
pub fn working_dir(name: &str, argv: &[String], root: &Path, trusted: bool) -> PathBuf {
    let npx = argv.first().is_some_and(|p| Path::new(p).file_stem().is_some_and(|s| s.eq_ignore_ascii_case("npx")));
    if npx || (!trusted && name == "prettier") {
        crate::neutral_dir()
    } else {
        root.to_path_buf()
    }
}

/// Run a formatter on `text` in directory `root`; its stdout is the result.
pub async fn run(argv: &[String], root: &Path, path_env: &str, text: &str) -> Result<String> {
    let name = argv.first().context("empty formatter command")?;
    let program = find_program(name, path_env).ok_or_else(|| anyhow!("{name} is not installed"))?;
    let label = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.clone());
    let timeout = if label == "npx" { NPX_TIMEOUT } else { TIMEOUT };
    let mut cmd = Command::new(program);
    jcode_tool_terminal::hide_console_async(&mut cmd);
    cmd.args(&argv[1..])
        .current_dir(root)
        .env("PATH", path_env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for key in jcode_tool_terminal::scrubbed_env_keys() {
        cmd.env_remove(key);
    }
    let mut child = cmd.spawn().with_context(|| format!("starting {label}"))?;
    let mut stdin = child.stdin.take().context("formatter stdin")?;
    let input = text.to_string();
    let writer = tokio::spawn(async move {
        let _ = stdin.write_all(input.as_bytes()).await;
        let _ = stdin.shutdown().await;
    });
    let output = tokio::time::timeout(timeout, child.wait_with_output())
        .await
        .map_err(|_| anyhow!("{label} did not finish within {}s", timeout.as_secs()))??;
    let _ = writer.await;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let first = stderr
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("failed");
        bail!("{label}: {}", first.chars().take(300).collect::<String>());
    }
    let out =
        String::from_utf8(output.stdout).map_err(|_| anyhow!("{label} returned invalid UTF-8"))?;
    if out.is_empty() && !text.trim().is_empty() {
        bail!("{label} returned nothing");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_formatters_are_chosen_by_language_and_availability() {
        let file = Path::new("/p/src/a.ts");
        let none = |_: &str| false;
        let only = |names: &'static [&'static str]| move |p: &str| names.contains(&p);

        assert_eq!(choose_fallback("ts", file, None, true, true, none), None);
        let (name, argv) = choose_fallback("ts", file, None, true, true, only(&["npx"])).unwrap();
        assert_eq!(name, "prettier");
        assert_eq!(
            argv,
            [
                "npx",
                "--yes",
                "prettier",
                "--stdin-filepath",
                "/p/src/a.ts"
            ]
        );
        // No download without permission.
        assert_eq!(
            choose_fallback("ts", file, None, false, true, only(&["npx"])),
            None
        );
        // Installed or project Prettier first.
        assert_eq!(
            choose_fallback("css", file, None, false, true, only(&["prettier", "npx"]))
                .unwrap()
                .1[0],
            "prettier"
        );
        let local = Path::new("/p/node_modules/.bin/prettier");
        assert_eq!(
            choose_fallback("md", file, Some(local), false, true, none)
                .unwrap()
                .1[0],
            "/p/node_modules/.bin/prettier"
        );

        assert_eq!(
            choose_fallback("go", file, None, true, true, only(&["gofmt"]))
                .unwrap()
                .1,
            ["gofmt"]
        );
        assert_eq!(
            choose_fallback("rs", file, None, true, true, only(&["rustfmt"]))
                .unwrap()
                .1,
            ["rustfmt", "--edition", "2021"]
        );
        assert_eq!(
            choose_fallback("py", file, None, true, true, only(&["ruff", "black"]))
                .unwrap()
                .0,
            "ruff"
        );
        assert_eq!(
            choose_fallback("py", file, None, true, true, only(&["black"]))
                .unwrap()
                .0,
            "black"
        );
        assert_eq!(choose_fallback("py", file, None, true, true, none), None);
        assert_eq!(
            choose_fallback("php", file, None, true, true, only(&["npx", "prettier"])),
            None
        );
    }

    /// Untrusted projects: no project Prettier, `--no-config`, and Prettier
    /// / npx run outside the project; the config-only formatters are kept.
    #[test]
    fn untrusted_projects_never_run_project_code() {
        let file = Path::new("/p/src/a.ts");
        let root = Path::new("/p");
        let local = Path::new("/p/node_modules/.bin/prettier");
        let only = |names: &'static [&'static str]| move |p: &str| names.contains(&p);

        let (name, argv) = choose_fallback("ts", file, Some(local), true, false, only(&["prettier"])).unwrap();
        assert_eq!(argv, ["prettier", "--stdin-filepath", "/p/src/a.ts", "--no-config"]);
        assert_ne!(working_dir(name, &argv, root, false), root);
        let (name, argv) = choose_fallback("json", file, Some(local), true, false, only(&["npx"])).unwrap();
        assert_eq!(argv, ["npx", "--yes", "prettier", "--stdin-filepath", "/p/src/a.ts", "--no-config"]);
        assert_eq!(working_dir(name, &argv, root, false), crate::neutral_dir());
        assert_eq!(choose_fallback("md", file, Some(local), true, false, |_: &str| false), None);

        // Trusted: the project's Prettier with its config, in the project;
        // npx still runs outside it.
        let (name, argv) = choose_fallback("ts", file, Some(local), true, true, only(&["npx"])).unwrap();
        assert_eq!(argv[0], "/p/node_modules/.bin/prettier");
        assert_eq!(working_dir(name, &argv, root, true), root);
        let (name, argv) = choose_fallback("ts", file, None, true, true, only(&["npx"])).unwrap();
        assert_eq!(working_dir(name, &argv, root, true), crate::neutral_dir());

        let (name, argv) = choose_fallback("rs", file, None, true, false, only(&["rustfmt"])).unwrap();
        assert_eq!(argv, ["rustfmt", "--edition", "2021"]);
        assert_eq!(working_dir(name, &argv, root, false), root);
        assert_eq!(choose_fallback("go", file, None, true, false, only(&["gofmt"])).unwrap().0, "gofmt");
        assert_eq!(choose_fallback("py", file, None, true, false, only(&["black"])).unwrap().0, "black");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn runs_a_formatter_on_stdin() {
        let path = std::env::var("PATH").unwrap_or_default();
        let dir = std::env::temp_dir();
        let out = run(
            &["tr".into(), "a-z".into(), "A-Z".into()],
            &dir,
            &path,
            "hello\n",
        )
        .await
        .unwrap();
        assert_eq!(out, "HELLO\n");
        let err = run(&["false".into()], &dir, &path, "x").await.unwrap_err();
        assert!(err.to_string().starts_with("false:"), "{err}");
        let err = run(&["no-such-formatter-xyz".into()], &dir, &path, "x")
            .await
            .unwrap_err();
        assert!(err.to_string().contains("not installed"), "{err}");
    }
}
