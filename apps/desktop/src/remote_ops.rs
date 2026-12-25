//! Blocking request handlers for the phone (docs/REMOTE_PROTOCOL.md §6.6–§6.8):
//! agents, models, session settings, skills, files and git. Everything is
//! scoped to the project named by `workspace_id` (or the session's project),
//! never to whichever project the desktop window has open.

use jcode_common::*;
use jcode_remote::protocol::AppError;
use jcode_storage::Db;
use jcode_tool_filesystem::{is_sensitive_name, Workspace};
use jcode_tool_git::GitRepo;
use serde_json::{json, Value};
use std::path::Path;

// Below the relay's 1 MiB frame once JSON-escaped, sealed and base64-encoded.
const MAX_FILE_BYTES: usize = 512 * 1024;
/// `fs.read_bytes` piece size: base64 of it stays well under the relay's
/// 1 MiB frame once encrypted (same as `http.read`).
const BYTES_CHUNK: usize = 384 * 1024;
const MAX_DIFF_BYTES: usize = 512 * 1024;

pub fn bad(msg: impl Into<String>) -> AppError {
    AppError::new("bad_request", msg)
}

fn not_found(msg: impl Into<String>) -> AppError {
    AppError::new("not_found", msg)
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::new("internal", format!("{e:#}"))
}

pub fn not_allowed() -> AppError {
    AppError::new(
        "not_allowed",
        "Not allowed from the phone. Turn on \"Allow Full access & terminal from phone\" on the desktop (Settings → Remote control).",
    )
}

pub fn str_param<'a>(params: &'a Value, key: &str) -> Result<&'a str, AppError> {
    params
        .get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && s.len() <= 1000)
        .ok_or_else(|| bad(format!("missing {key}")))
}

fn opt_str<'a>(params: &'a Value, key: &str) -> Option<&'a str> {
    params.get(key).and_then(|v| v.as_str()).filter(|s| !s.is_empty())
}

pub fn workspace_root(db: &Db, workspace_id: &str) -> Result<String, AppError> {
    db.get_workspace(workspace_id)
        .map_err(internal)?
        .map(|w| w.root_path)
        .ok_or_else(|| not_found("project not found"))
}

fn workspace(db: &Db, params: &Value) -> Result<Workspace, AppError> {
    let root = workspace_root(db, str_param(params, "workspace_id")?)?;
    Workspace::open(&root).map_err(|e| bad(format!("{e:#}")))
}

fn repo(db: &Db, params: &Value) -> Result<GitRepo, AppError> {
    let root = workspace_root(db, str_param(params, "workspace_id")?)?;
    GitRepo::detect(Path::new(&root)).ok_or_else(|| bad("this project is not a git repository"))
}

fn session(db: &Db, id: &str) -> Result<SessionSummary, AppError> {
    db.get_session(id).map_err(internal)?.ok_or_else(|| not_found("session not found"))
}

/// Refuse secret-like files (`.env`, keys, …) for the phone, as for `@`:
/// by the requested name and, through `Workspace::resolve`, by the file it
/// actually is (a symlink `config.txt` → `.env` is refused too).
fn check_not_sensitive(ws: &Workspace, path: &str) -> Result<(), AppError> {
    let sensitive = |p: &Path| is_sensitive_name(p) || jcode_permissions::is_sensitive_path(p);
    let resolved = ws.resolve(path).ok();
    if sensitive(Path::new(path)) || resolved.as_deref().is_some_and(sensitive) {
        return Err(bad("this file may hold secrets and cannot be opened from the phone"));
    }
    Ok(())
}

fn cap_text(mut s: String, max: usize) -> String {
    if s.len() > max {
        let mut cut = max;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
        s.push_str("\n… (truncated)\n");
    }
    s
}

fn paths_param(params: &Value) -> Result<Vec<String>, AppError> {
    let list = params
        .get("paths")
        .and_then(|v| v.as_array())
        .ok_or_else(|| bad("missing paths"))?;
    let paths: Vec<String> = list.iter().filter_map(|p| p.as_str().map(str::to_string)).collect();
    if paths.is_empty() || paths.len() > 500 {
        return Err(bad("paths must hold 1–500 entries"));
    }
    Ok(paths)
}

/// Methods handled here. `None` = not one of ours. `can_edit` is the
/// desktop's "Allow Full access & terminal from phone" setting.
pub fn dispatch(db: &Db, method: &str, params: &Value, can_edit: bool) -> Option<Result<Value, AppError>> {
    let edit = || if can_edit { Ok(()) } else { Err(not_allowed()) };
    let r = match method {
        // §6.6 chat
        "agents.list" => db.list_agent_profiles().map_err(internal).map(|list| {
            let agents: Vec<Value> = list
                .into_iter()
                .map(|p| json!({ "id": p.id, "name": p.name, "mode": p.mode, "policy_mode": p.policy_mode, "built_in": p.built_in }))
                .collect();
            json!({ "agents": agents })
        }),
        "models.list" => (|| {
            let providers: Vec<ProviderConfig> =
                // Mock stays for tests and is hidden like in the desktop's pickers.
                db.list_providers()
                    .map_err(internal)?
                    .into_iter()
                    .filter(|p| p.enabled && p.kind != jcode_common::ProviderKind::Mock)
                    .collect();
            let ids: std::collections::HashSet<&str> = providers.iter().map(|p| p.id.as_str()).collect();
            let models: Vec<ModelInfo> = db
                .list_models(None)
                .map_err(internal)?
                .into_iter()
                .filter(|m| ids.contains(m.provider_id.as_str()))
                .collect();
            let providers: Vec<Value> = providers
                .iter()
                .map(|p| json!({ "id": p.id, "name": p.name, "kind": p.kind }))
                .collect();
            Ok(json!({ "providers": providers, "models": models }))
        })(),
        "session.set_agent" => (|| {
            let sid = str_param(params, "session_id")?;
            let pid = str_param(params, "agent_profile_id")?;
            let exists = db.list_agent_profiles().map_err(internal)?.iter().any(|p| p.id == pid);
            if !exists {
                return Err(not_found("agent not found"));
            }
            session(db, sid)?;
            db.update_session_agent(sid, Some(pid)).map_err(internal)?;
            Ok(json!({ "session": session(db, sid)? }))
        })(),
        "session.set_model" => (|| {
            let sid = str_param(params, "session_id")?;
            let provider = str_param(params, "provider_id")?;
            let model = str_param(params, "model_name")?;
            let known = db
                .list_models(Some(provider))
                .map_err(internal)?
                .iter()
                .any(|m| m.name == model);
            if !known {
                return Err(not_found("model not found"));
            }
            session(db, sid)?;
            db.update_session_model(sid, Some(provider), Some(model)).map_err(internal)?;
            Ok(json!({ "session": session(db, sid)? }))
        })(),
        "session.rename" => (|| {
            let sid = str_param(params, "session_id")?;
            let title = str_param(params, "title")?.trim();
            if title.is_empty() || title.chars().count() > 200 {
                return Err(bad("title must be 1–200 characters"));
            }
            session(db, sid)?;
            db.rename_session(sid, title).map_err(internal)?;
            Ok(json!({ "session": session(db, sid)? }))
        })(),
        "session.delete" => (|| {
            let sid = str_param(params, "session_id")?;
            session(db, sid)?;
            db.delete_session(sid).map_err(internal)?;
            Ok(json!({}))
        })(),
        "session.usage" => (|| {
            let sid = str_param(params, "session_id")?;
            db.session_usage(sid).map_err(internal).map(|u| json!(u))
        })(),
        "skills.list" => (|| {
            let root = workspace_root(db, str_param(params, "workspace_id")?)?;
            let disabled = db.get_settings().map(|s| s.disabled_skills).unwrap_or_default();
            let home = jcode_agent_runtime::skills::home_dir();
            let skills: Vec<Value> = jcode_agent_runtime::skills::discover(Some(Path::new(&root)), home.as_deref())
                .into_iter()
                .filter(|s| !disabled.contains(&s.name))
                .map(|s| json!({ "name": s.name, "description": s.description, "project": s.project }))
                .collect();
            Ok(json!({ "skills": skills }))
        })(),
        "fs.find" => (|| {
            let ws = workspace(db, params)?;
            let q = params.get("query").and_then(|v| v.as_str()).unwrap_or_default();
            Ok(json!({ "paths": ws.find_files(q, 30) }))
        })(),

        // §6.7 files
        "fs.list" => (|| {
            let ws = workspace(db, params)?;
            let path = params.get("path").and_then(|v| v.as_str()).unwrap_or_default();
            let hidden = params.get("show_hidden").and_then(|v| v.as_bool()).unwrap_or(true);
            let entries = ws.list_dir(path, hidden, true).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({ "entries": entries }))
        })(),
        "fs.read" => (|| {
            let ws = workspace(db, params)?;
            let path = str_param(params, "path")?;
            check_not_sensitive(&ws, path)?;
            let content = ws.read_file(path).map_err(|e| bad(format!("{e:#}")))?;
            if content.len() > MAX_FILE_BYTES {
                return Err(bad("file is larger than 512 KiB"));
            }
            Ok(json!({ "path": path, "size": content.len(), "content": content }))
        })(),
        "fs.read_bytes" => (|| {
            use base64::Engine;
            let ws = workspace(db, params)?;
            let path = str_param(params, "path")?;
            check_not_sensitive(&ws, path)?;
            let offset = params.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            let (size, data) = ws.read_range(path, offset, BYTES_CHUNK).map_err(|e| bad(format!("{e:#}")))?;
            let done = offset + data.len() as u64 >= size;
            Ok(json!({
                "path": path,
                "size": size,
                "offset": offset,
                "data": base64::engine::general_purpose::STANDARD.encode(&data),
                "done": done,
            }))
        })(),
        "fs.write" => edit().and_then(|_| {
            let ws = workspace(db, params)?;
            let path = str_param(params, "path")?;
            check_not_sensitive(&ws, path)?;
            let content = params.get("content").and_then(|v| v.as_str()).ok_or_else(|| bad("missing content"))?;
            if content.len() > MAX_FILE_BYTES {
                return Err(bad("content is larger than 512 KiB"));
            }
            ws.write_file(path, content).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        "fs.create" => edit().and_then(|_| {
            let ws = workspace(db, params)?;
            let path = str_param(params, "path")?;
            check_not_sensitive(&ws, path)?;
            let is_dir = params.get("is_dir").and_then(|v| v.as_bool()).unwrap_or(false);
            let abs = ws.resolve(path).map_err(|e| bad(format!("{e:#}")))?;
            if abs.exists() {
                return Err(bad("already exists"));
            }
            if is_dir {
                std::fs::create_dir_all(&abs).map_err(internal)?;
            } else {
                ws.write_file(path, "").map_err(|e| bad(format!("{e:#}")))?;
            }
            Ok(json!({}))
        }),
        "fs.delete" => edit().and_then(|_| {
            let ws = workspace(db, params)?;
            ws.delete_path(str_param(params, "path")?).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        "fs.rename" => edit().and_then(|_| {
            let ws = workspace(db, params)?;
            let to = str_param(params, "to")?;
            check_not_sensitive(&ws, to)?;
            ws.rename(str_param(params, "from")?, to).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),

        // §6.8 git
        "git.status" => (|| {
            let repo = repo(db, params)?;
            let files = repo.status().map_err(|e| bad(format!("{e:#}")))?;
            let branch = repo.current_branch().ok().flatten();
            Ok(json!({ "branch": branch, "files": files }))
        })(),
        "git.diff" => (|| {
            let repo = repo(db, params)?;
            let staged = params.get("staged").and_then(|v| v.as_bool()).unwrap_or(false);
            let diff = repo.diff(opt_str(params, "path"), staged).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({ "diff": cap_text(diff, MAX_DIFF_BYTES) }))
        })(),
        "git.diff_head" => (|| {
            let repo = repo(db, params)?;
            let diff = repo.diff_head(opt_str(params, "path")).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({ "diff": cap_text(diff, MAX_DIFF_BYTES) }))
        })(),
        "git.log" => (|| {
            let repo = repo(db, params)?;
            let limit = params.get("limit").and_then(|v| v.as_u64()).unwrap_or(20).clamp(1, 100) as usize;
            Ok(json!({ "commits": repo.log(limit).map_err(|e| bad(format!("{e:#}")))? }))
        })(),
        "git.branches" => (|| {
            let repo = repo(db, params)?;
            Ok(json!({ "branches": repo.branches().map_err(|e| bad(format!("{e:#}")))? }))
        })(),
        "git.stage" | "git.unstage" => edit().and_then(|_| {
            let repo = repo(db, params)?;
            let paths = paths_param(params)?;
            let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
            let r = if method == "git.stage" { repo.stage(&refs) } else { repo.unstage(&refs) };
            r.map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        "git.discard" => edit().and_then(|_| {
            let repo = repo(db, params)?;
            repo.discard(str_param(params, "path")?).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        "git.commit" => edit().and_then(|_| {
            let repo = repo(db, params)?;
            let message = str_param(params, "message")?.trim();
            if message.is_empty() {
                return Err(bad("empty commit message"));
            }
            Ok(json!({ "hash": repo.commit(message).map_err(|e| bad(format!("{e:#}")))? }))
        }),
        "git.checkout" => edit().and_then(|_| {
            let repo = repo(db, params)?;
            repo.checkout_branch(str_param(params, "name")?).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        "git.create_branch" => edit().and_then(|_| {
            let repo = repo(db, params)?;
            repo.create_branch(str_param(params, "name")?).map_err(|e| bad(format!("{e:#}")))?;
            Ok(json!({}))
        }),
        _ => return None,
    };
    Some(r)
}

/// Shorten every string in `v` longer than `max` bytes (at a char
/// boundary), noting how much was cut.
pub fn shorten_strings(v: &mut Value, max: usize) {
    match v {
        Value::String(s) if s.len() > max => {
            let mut cut = max;
            while !s.is_char_boundary(cut) {
                cut -= 1;
            }
            let dropped = s.len() - cut;
            s.truncate(cut);
            s.push_str(&format!("\n… [{dropped} more bytes on the desktop]"));
        }
        Value::Array(a) => a.iter_mut().for_each(|x| shorten_strings(x, max)),
        Value::Object(o) => o.values_mut().for_each(|x| shorten_strings(x, max)),
        _ => {}
    }
}

fn json_len(v: &Value) -> usize {
    serde_json::to_vec(v).map(|b| b.len()).unwrap_or(usize::MAX)
}

/// Make a `session.history` result fit in `budget` bytes of JSON: first
/// shorten long strings (tool output, file contents in tool arguments) in
/// messages and tool runs, then leave out the oldest messages and their tool
/// runs. Sets `truncated: true` when anything was cut.
pub fn fit_history(h: &mut Value, budget: usize) {
    if json_len(h) <= budget {
        return;
    }
    h["truncated"] = json!(true);
    for max in [16 * 1024, 4 * 1024, 1024] {
        for key in ["messages", "tool_runs"] {
            shorten_strings(&mut h[key], max);
        }
        if json_len(h) <= budget {
            return;
        }
    }
    // Still too big: drop the oldest messages (and older tool runs).
    loop {
        let Some(msgs) = h["messages"].as_array_mut() else { return };
        if msgs.is_empty() {
            break;
        }
        let drop = (msgs.len() / 8).max(1);
        msgs.drain(..drop);
        let oldest = msgs.first().and_then(|m| m["created_at"].as_i64()).unwrap_or(i64::MAX);
        if let Some(runs) = h["tool_runs"].as_array_mut() {
            runs.retain(|r| r["created_at"].as_i64().unwrap_or(0) >= oldest);
        }
        if json_len(h) <= budget {
            return;
        }
    }
    if let Some(runs) = h["tool_runs"].as_array_mut() {
        runs.clear();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn history_is_shrunk_to_fit_the_relay() {
        let big = "x".repeat(300 * 1024);
        let msgs: Vec<Value> = (0..40)
            .map(|i| json!({ "id": format!("m{i}"), "role": "tool", "content": big, "created_at": i }))
            .collect();
        let runs: Vec<Value> = (0..40)
            .map(|i| json!({ "id": format!("r{i}"), "args": { "content": big }, "created_at": i }))
            .collect();
        let mut h = json!({ "session": {"id": "s"}, "messages": msgs, "tool_runs": runs, "approvals": [], "busy": false });
        fit_history(&mut h, 700_000);
        assert!(json_len(&h) <= 700_000);
        assert_eq!(h["truncated"], json!(true));
        // Long strings were shortened before any message was dropped.
        assert_eq!(h["messages"].as_array().unwrap().len(), 40);
        assert!(h["messages"][0]["content"].as_str().unwrap().contains("more bytes on the desktop"));

        // A huge number of messages: the newest are kept.
        let many: Vec<Value> = (0..20_000)
            .map(|i| json!({ "id": format!("m{i}"), "role": "user", "content": "hello there", "created_at": i }))
            .collect();
        let mut h = json!({ "messages": many, "tool_runs": [] });
        fit_history(&mut h, 200_000);
        assert!(json_len(&h) <= 200_000);
        let kept = h["messages"].as_array().unwrap();
        assert_eq!(kept.last().unwrap()["id"], json!("m19999"));

        // Small histories are untouched.
        let mut h = json!({ "messages": [{"content": "hi"}], "tool_runs": [] });
        fit_history(&mut h, 1000);
        assert!(h.get("truncated").is_none());
    }

    use super::*;

    fn db_with_project() -> (tempfile::TempDir, Db, String) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("proj");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(root.join(".env"), "SECRET=1\n").unwrap();
        let db = Db::open(dir.path().join("t.db")).unwrap();
        let ws = db.upsert_workspace(root.to_str().unwrap(), "proj").unwrap();
        (dir, db, ws.id)
    }

    #[test]
    fn files_are_scoped_to_the_project_and_secrets_stay_closed() {
        let (_d, db, wid) = db_with_project();
        let list = dispatch(&db, "fs.list", &json!({ "workspace_id": wid, "path": "" }), false).unwrap().unwrap();
        let names: Vec<&str> = list["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
        assert!(names.contains(&"src"));
        let read = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": "src/main.rs" }), false).unwrap().unwrap();
        assert_eq!(read["content"], "fn main() {}\n");
        let env = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": ".env" }), false).unwrap();
        assert_eq!(env.unwrap_err().code, "bad_request");
        let escape = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": "../t.db" }), false).unwrap();
        assert!(escape.is_err());

        let bytes = dispatch(&db, "fs.read_bytes", &json!({ "workspace_id": wid, "path": "src/main.rs" }), false).unwrap().unwrap();
        assert_eq!((bytes["size"].as_u64(), bytes["done"].as_bool()), (Some(13), Some(true)));
        assert_eq!(bytes["data"], "Zm4gbWFpbigpIHt9Cg==");
        let env = dispatch(&db, "fs.read_bytes", &json!({ "workspace_id": wid, "path": ".env" }), false).unwrap();
        assert_eq!(env.unwrap_err().code, "bad_request");
        let escape = dispatch(&db, "fs.read_bytes", &json!({ "workspace_id": wid, "path": "../t.db" }), false).unwrap();
        assert!(escape.is_err());
    }

    /// A harmless name that links to a secret file is refused too.
    #[cfg(unix)]
    #[test]
    fn symlinks_to_secret_files_stay_closed() {
        let (_d, db, wid) = db_with_project();
        let root = std::path::PathBuf::from(workspace_root(&db, &wid).unwrap());
        std::os::unix::fs::symlink(root.join(".env"), root.join("config.txt")).unwrap();
        std::fs::create_dir_all(root.join("keys")).unwrap();
        std::fs::write(root.join("keys/server.pem"), "KEY").unwrap();
        std::os::unix::fs::symlink(root.join("keys/server.pem"), root.join("notes.md")).unwrap();
        for path in ["config.txt", "notes.md"] {
            let r = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": path }), false).unwrap();
            assert_eq!(r.unwrap_err().code, "bad_request", "{path}");
            let w = json!({ "workspace_id": wid, "path": path, "content": "x" });
            assert_eq!(dispatch(&db, "fs.write", &w, true).unwrap().unwrap_err().code, "bad_request", "{path}");
        }
        assert_eq!(std::fs::read_to_string(root.join(".env")).unwrap(), "SECRET=1\n");
        // A link to an ordinary file still opens.
        std::os::unix::fs::symlink(root.join("src/main.rs"), root.join("main-link.rs")).unwrap();
        let ok = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": "main-link.rs" }), false).unwrap().unwrap();
        assert_eq!(ok["content"], "fn main() {}\n");
    }

    #[test]
    fn writes_need_the_desktop_setting() {
        let (_d, db, wid) = db_with_project();
        let p = json!({ "workspace_id": wid, "path": "src/new.txt", "content": "hi" });
        assert_eq!(dispatch(&db, "fs.write", &p, false).unwrap().unwrap_err().code, "not_allowed");
        dispatch(&db, "fs.write", &p, true).unwrap().unwrap();
        let read = dispatch(&db, "fs.read", &json!({ "workspace_id": wid, "path": "src/new.txt" }), false).unwrap().unwrap();
        assert_eq!(read["content"], "hi");
        for m in ["fs.create", "fs.delete", "git.commit", "git.discard", "git.checkout", "git.stage"] {
            assert_eq!(dispatch(&db, m, &json!({}), false).unwrap().unwrap_err().code, "not_allowed", "{m}");
        }
    }

    #[test]
    fn git_needs_a_repository_and_unknown_methods_fall_through() {
        let (_d, db, wid) = db_with_project();
        let r = dispatch(&db, "git.status", &json!({ "workspace_id": wid }), false).unwrap();
        assert_eq!(r.unwrap_err().code, "bad_request");
        assert!(dispatch(&db, "chat.send", &json!({}), true).is_none());
        let missing = dispatch(&db, "fs.list", &json!({ "workspace_id": "nope" }), false).unwrap();
        assert_eq!(missing.unwrap_err().code, "not_found");
    }
}
