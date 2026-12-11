//! Code-editor intelligence: completion, hover, go to definition,
//! diagnostics and formatting from the language servers the agent uses
//! (`jcode_tool_lsp::editor`). The editor sends its live buffer with a
//! version; requests for an outdated version come back empty.
//!
//! Positions are LSP positions: 0-based line, 0-based UTF-16 character.

use crate::state::AppState;
use jcode_common::AppSettings;
use jcode_tool_filesystem::Workspace;
use jcode_tool_lsp::editor::{
    CompletionItem, CompletionList, DiagnosticsSnapshot, Formatted, Hover, Pos, SyncInfo,
};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

type CmdResult<T> = Result<T, String>;

/// Longest wait of one diagnostics poll.
const DIAGNOSTICS_POLL: Duration = Duration::from_secs(15);

struct Target {
    ws: Workspace,
    file: PathBuf,
    /// Editor language features are on.
    lsp: bool,
    allow_download: bool,
}

/// The project root and the file's absolute path (through
/// `Workspace::resolve`), plus the relevant settings.
async fn target(
    state: &State<'_, AppState>,
    workspace_id: String,
    path: String,
) -> CmdResult<Target> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let info = db
            .get_workspace(&workspace_id)
            .map_err(|e| e.to_string())?
            .ok_or("project not found")?;
        let ws = Workspace::open(&info.root_path).map_err(|e| format!("{e:#}"))?;
        let file = ws.resolve(&path).map_err(|e| format!("{e:#}"))?;
        let settings = db.get_settings().unwrap_or_default();
        Ok(Target {
            ws,
            file,
            lsp: settings.editor_lsp,
            allow_download: settings.lsp_auto_download,
        })
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))?
}

#[tauri::command]
pub async fn editor_lsp_sync(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    text: String,
    version: i64,
) -> CmdResult<SyncInfo> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(SyncInfo {
            available: false,
            ready: false,
            trigger_characters: vec![],
            can_format: false,
            needs_trust: false,
        });
    }
    Ok(state
        .runtime
        .lsp()
        .editor_sync(t.ws.root(), &t.file, text, version, t.allow_download)
        .await)
}

#[tauri::command]
pub async fn editor_lsp_close(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
) -> CmdResult<()> {
    let t = target(&state, workspace_id, path).await?;
    state.runtime.lsp().editor_close(&t.file);
    Ok(())
}

#[tauri::command]
pub async fn editor_lsp_complete(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    version: i64,
    line: u32,
    character: u32,
    trigger: Option<String>,
) -> CmdResult<Option<CompletionList>> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(None);
    }
    let pos = Pos { line, character };
    Ok(state
        .runtime
        .lsp()
        .editor_complete(
            t.ws.root(),
            &t.file,
            version,
            pos,
            trigger,
            t.allow_download,
        )
        .await)
}

#[tauri::command]
pub async fn editor_lsp_resolve(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    item: Value,
) -> CmdResult<Option<CompletionItem>> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(None);
    }
    Ok(state
        .runtime
        .lsp()
        .editor_resolve(t.ws.root(), &t.file, item, t.allow_download)
        .await)
}

#[tauri::command]
pub async fn editor_lsp_hover(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    version: i64,
    line: u32,
    character: u32,
) -> CmdResult<Option<Hover>> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(None);
    }
    let pos = Pos { line, character };
    Ok(state
        .runtime
        .lsp()
        .editor_hover(t.ws.root(), &t.file, version, pos, t.allow_download)
        .await)
}

#[derive(Debug, Serialize)]
pub struct DefinitionLocation {
    /// Workspace-relative, `/`-separated.
    pub path: String,
    pub line: u32,
    pub character: u32,
}

#[tauri::command]
pub async fn editor_lsp_definition(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    version: i64,
    line: u32,
    character: u32,
) -> CmdResult<Vec<DefinitionLocation>> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(vec![]);
    }
    let pos = Pos { line, character };
    let targets = state
        .runtime
        .lsp()
        .editor_definition(t.ws.root(), &t.file, version, pos, t.allow_download)
        .await;
    // Only locations inside the project (library sources and SDK files are
    // skipped); resolving also rejects symlink escapes.
    let ws = t.ws;
    tauri::async_runtime::spawn_blocking(move || {
        targets
            .into_iter()
            .filter_map(|d| {
                let abs = ws.resolve(&d.path.to_string_lossy()).ok()?;
                abs.is_file().then(|| DefinitionLocation {
                    path: ws.rel_string(&abs),
                    line: d.pos.line,
                    character: d.pos.character,
                })
            })
            .collect()
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))
}

/// The file's diagnostics. With `after` (the last `seq` seen), waits up to
/// 15 s for new ones, so the editor can poll without spinning.
#[tauri::command]
pub async fn editor_lsp_diagnostics(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    after: Option<u64>,
) -> CmdResult<DiagnosticsSnapshot> {
    let t = target(&state, workspace_id, path).await?;
    if !t.lsp {
        return Ok(DiagnosticsSnapshot {
            available: false,
            seq: 0,
            items: vec![],
        });
    }
    Ok(state
        .runtime
        .lsp()
        .editor_diagnostics(
            t.ws.root(),
            &t.file,
            after,
            DIAGNOSTICS_POLL,
            t.allow_download,
        )
        .await)
}

/// Format the editor's buffer; returns the whole formatted text.
#[tauri::command]
pub async fn editor_format(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
    text: String,
    tab_size: Option<u32>,
    insert_spaces: Option<bool>,
) -> CmdResult<Formatted> {
    let t = target(&state, workspace_id, path).await?;
    state
        .runtime
        .lsp()
        .editor_format(
            t.ws.root(),
            &t.file,
            &text,
            tab_size.unwrap_or(2).clamp(1, 16),
            insert_spaces.unwrap_or(true),
            t.lsp,
            t.allow_download,
        )
        .await
        .map_err(|e| format!("{e:#}"))
}

/// Trust a project to run its own tooling for code intelligence (language
/// servers, the project's Prettier and config). Returns the saved settings.
#[tauri::command]
pub async fn lsp_trust_project(
    state: State<'_, AppState>,
    workspace_id: String,
) -> CmdResult<AppSettings> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let info = db
            .get_workspace(&workspace_id)
            .map_err(|e| e.to_string())?
            .ok_or("project not found")?;
        let ws = Workspace::open(&info.root_path).map_err(|e| format!("{e:#}"))?;
        let mut settings = db.get_settings().map_err(|e| e.to_string())?;
        jcode_agent_runtime::lsp_trust::set_trusted(&mut settings, ws.root(), true);
        db.save_settings(&settings).map_err(|e| e.to_string())?;
        Ok(settings)
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))?
}

/// Stop trusting a project root (as listed in the settings) and stop its
/// language servers. Returns the saved settings.
#[tauri::command]
pub async fn lsp_untrust_project(
    state: State<'_, AppState>,
    root: String,
) -> CmdResult<AppSettings> {
    let db = state.db.clone();
    let settings = tauri::async_runtime::spawn_blocking(move || {
        let mut settings = db.get_settings().map_err(|e| e.to_string())?;
        settings.lsp_trusted_projects.retain(|r| *r != root);
        db.save_settings(&settings).map_err(|e| e.to_string())?;
        Ok::<_, String>((settings, root))
    })
    .await
    .map_err(|e| format!("background task failed: {e}"))??;
    state.runtime.lsp().stop_root(std::path::Path::new(&settings.1));
    Ok(settings.0)
}
