//! Which projects may run their own tooling for code intelligence
//! (`AppSettings.lsp_trusted_projects`). Language servers build and load
//! project code (rust-analyzer runs `build.rs` and proc-macros, TypeScript
//! servers load plugins from `node_modules`) and the project's Prettier
//! loads JavaScript config, so nothing starts until the user trusts the
//! project. `LspManager` enforces it for the editor, the `lsp` tool and
//! post-write diagnostics.

use jcode_common::AppSettings;
use std::path::Path;

/// `root` is the canonical project root (`Workspace::root`).
pub fn is_trusted(settings: &AppSettings, root: &Path) -> bool {
    let root = root.to_string_lossy();
    settings.lsp_trusted_projects.iter().any(|r| *r == root)
}

/// Record (or revoke) trust in a project.
pub fn set_trusted(settings: &mut AppSettings, root: &Path, trusted: bool) {
    let root = root.to_string_lossy().to_string();
    settings.lsp_trusted_projects.retain(|r| *r != root);
    if trusted {
        settings.lsp_trusted_projects.push(root);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_is_per_exact_root() {
        let mut s = AppSettings::default();
        let root = Path::new("/p/app");
        assert!(!is_trusted(&s, root));
        set_trusted(&mut s, root, true);
        set_trusted(&mut s, root, true);
        assert_eq!(s.lsp_trusted_projects, ["/p/app"]);
        assert!(is_trusted(&s, root));
        assert!(!is_trusted(&s, Path::new("/p/app/sub")) && !is_trusted(&s, Path::new("/p")));
        set_trusted(&mut s, root, false);
        assert!(!is_trusted(&s, root));
    }
}
