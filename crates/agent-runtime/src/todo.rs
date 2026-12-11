//! `todo_write`: the model keeps a checklist for multi-step work. The list
//! lives in the tool call arguments (persisted with the tool run), so the UI
//! renders the latest one; execution only validates and echoes it.
//! `todo_read` returns the newest valid list from the session history.

use anyhow::{bail, Result};
use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
struct Todo {
    content: String,
    status: String,
}

/// `(summary, result)` for `todo_read`: the latest valid `todo_write` list
/// among the session's assistant messages.
pub fn read(messages: &[jcode_common::MessageRecord]) -> (String, String) {
    let latest = messages
        .iter()
        .rev()
        .filter(|m| m.role == jcode_common::Role::Assistant)
        .flat_map(|m| m.tool_calls.iter().rev())
        .filter(|c| c.name == "todo_write")
        .find_map(|c| serde_json::from_str::<Value>(&c.arguments).ok().and_then(|a| render(&a).ok()));
    match latest {
        Some((done, total, list)) => (format!("Todos: {done}/{total} done"), format!("Current todo list ({done}/{total} done):\n{list}")),
        None => ("No todos".into(), "There is no todo list in this session yet (create one with todo_write).".into()),
    }
}

/// `(done, total, "[x] item\n…")`.
fn render(args: &Value) -> Result<(usize, usize, String)> {
    let todos: Vec<Todo> = serde_json::from_value(args.get("todos").cloned().unwrap_or(Value::Null))
        .map_err(|e| anyhow::anyhow!("`todos` must be a list of {{content, status}} items: {e}"))?;
    if todos.is_empty() {
        bail!("`todos` is empty");
    }
    let mut out = String::new();
    for t in &todos {
        let mark = match t.status.as_str() {
            "completed" => "[x]",
            "in_progress" => "[>]",
            "pending" => "[ ]",
            other => bail!("unknown status `{other}` (use pending, in_progress or completed)"),
        };
        out.push_str(&format!("{mark} {}\n", t.content.trim()));
    }
    let done = todos.iter().filter(|t| t.status == "completed").count();
    Ok((done, todos.len(), out))
}

/// `(summary for the UI, result for the model)`.
pub fn apply(args: &Value) -> Result<(String, String)> {
    let (done, total, out) = render(args)?;
    Ok((
        format!("Todos: {done}/{total} done"),
        format!("Todo list updated ({done}/{total} done):\n{out}Keep it current: mark items in_progress/completed as you go."),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn renders_and_validates() {
        let (summary, text) = apply(&json!({"todos": [
            {"content": "Read config", "status": "completed"},
            {"content": "Add route", "status": "in_progress"},
            {"content": "Run tests", "status": "pending"}
        ]}))
        .unwrap();
        assert_eq!(summary, "Todos: 1/3 done");
        assert!(text.contains("[x] Read config\n[>] Add route\n[ ] Run tests"));
        assert!(apply(&json!({"todos": []})).is_err());
        assert!(apply(&json!({"todos": [{"content": "x", "status": "done"}]})).is_err());
        assert!(apply(&json!({})).is_err());
    }

    #[test]
    fn read_returns_the_latest_valid_list() {
        use jcode_common::{MessageRecord, Role, ToolCall};
        let msg = |role: Role, calls: Vec<(&str, &str)>| MessageRecord {
            images: vec![],
            id: "m".into(),
            session_id: "s".into(),
            role,
            content: String::new(),
            tool_calls: calls
                .into_iter()
                .map(|(name, args)| ToolCall { id: "c".into(), name: name.into(), arguments: args.into() })
                .collect(),
            tool_call_id: None,
            tool_name: None,
            reasoning: None,
            created_at: 0,
        };
        assert_eq!(read(&[]).0, "No todos");
        let history = vec![
            msg(Role::Assistant, vec![("todo_write", r#"{"todos":[{"content":"old","status":"pending"}]}"#)]),
            msg(Role::Assistant, vec![
                ("todo_write", r#"{"todos":[{"content":"Read","status":"completed"},{"content":"Fix","status":"in_progress"}]}"#),
                ("fs_read", r#"{"path":"a"}"#),
            ]),
            // An invalid later list is skipped.
            msg(Role::Assistant, vec![("todo_write", r#"{"todos":[{"content":"x","status":"bogus"}]}"#)]),
        ];
        let (summary, text) = read(&history);
        assert_eq!(summary, "Todos: 1/2 done");
        assert!(text.contains("[x] Read\n[>] Fix"), "{text}");
        assert!(!text.contains("old"));
    }
}
