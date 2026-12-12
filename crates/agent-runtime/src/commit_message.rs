//! Commit messages for the Git panel, written by a model from the diff (the
//! "AI" button; only offered with JenderalCode Cloud AI). One model call
//! without tools; the text only fills the commit box for the user to edit.

use crate::enhance::clean_reply;
use crate::{create_provider, AgentRuntime};
use anyhow::{bail, Context, Result};
use futures::StreamExt;
use jcode_common::*;
use std::time::Duration;

pub const COMMIT_INSTRUCTIONS: &str = "You write git commit messages.

From the diff, write one commit message for these changes:
- First line: a short summary in the imperative mood (\"Add\", \"Fix\", \"Update\"…), at most 72 characters, no trailing period.
- Then, only when the change is not obvious from that line, a blank line and a short body (plain sentences or `- ` bullets, wrapped near 72 characters) saying what changed and why.
- Follow the style of the recent commit subjects (language, prefixes such as `feat:` or `Area: `, capitalisation) when there are any; otherwise write in English.
- Describe only what the diff shows. Never invent issue numbers, names or reasons.

Reply with the commit message only: no preamble, no quotes, no code fence.";

/// Diff characters sent at most (the file summary always goes in full).
pub const MAX_DIFF_CHARS: usize = 40_000;
const TIMEOUT: Duration = Duration::from_secs(90);

/// The user message: branch, recent subjects, the change summary and the
/// (possibly cut) diff, marked as data.
pub fn commit_request(branch: Option<&str>, recent: &[String], staged: bool, stat: &str, diff: &str) -> String {
    let mut out = String::new();
    if let Some(b) = branch {
        out.push_str(&format!("Branch: {b}\n"));
    }
    out.push_str(if staged {
        "Changes: the staged changes\n"
    } else {
        "Changes: all uncommitted changes (nothing is staged yet)\n"
    });
    if !recent.is_empty() {
        out.push_str("\n<recent_commit_subjects>\n");
        for s in recent {
            out.push_str(s.trim());
            out.push('\n');
        }
        out.push_str("</recent_commit_subjects>\n");
    }
    out.push_str(&format!("\n<summary>\n{}\n</summary>\n", stat.trim_end()));
    let cut: String = diff.chars().take(MAX_DIFF_CHARS).collect();
    out.push_str("\n<diff>\n");
    out.push_str(cut.trim_end());
    if diff.chars().count() > MAX_DIFF_CHARS {
        out.push_str("\n… (diff cut; the summary above lists every file)");
    }
    out.push_str("\n</diff>");
    out
}

impl AgentRuntime {
    /// A commit message from `request` (see [`commit_request`]) with the
    /// given provider and model.
    pub async fn commit_message(&self, provider_id: &str, model: &str, request: String) -> Result<String> {
        let provider_cfg = self.db.get_provider(provider_id)?.context("the provider is not set up")?;
        if !provider_cfg.enabled {
            bail!("provider {} is disabled", provider_cfg.name);
        }
        let provider = create_provider(&provider_cfg, self.creds.clone())?;
        let req = ModelRequest {
            model: model.into(),
            messages: vec![ChatMessage::new(Role::User, request)],
            tools: vec![],
            system: Some(COMMIT_INSTRUCTIONS.into()),
            temperature: None,
            max_tokens: Some(1_024),
        };
        let run = async {
            let mut stream = provider.stream(req).await?;
            let mut text = String::new();
            while let Some(ev) = stream.next().await {
                match ev {
                    StreamEvent::TextDelta(t) => text.push_str(&t),
                    StreamEvent::Error(e) => bail!("{e}"),
                    StreamEvent::Done { .. } => break,
                    _ => {}
                }
            }
            Ok::<_, anyhow::Error>(text)
        };
        let text = tokio::time::timeout(TIMEOUT, run).await.context("the model did not answer in time")??;
        let out = clean_reply(&text);
        if out.is_empty() {
            bail!("the model returned an empty message");
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_lists_context_and_cuts_long_diffs() {
        let r = commit_request(Some("main"), &["Fix login".into()], true, " a.rs | 2 +-\n", "diff --git a/a.rs b/a.rs\n+x\n");
        assert!(r.starts_with("Branch: main\nChanges: the staged changes"));
        assert!(r.contains("<recent_commit_subjects>\nFix login\n</recent_commit_subjects>"));
        assert!(r.contains("<summary>\n a.rs | 2 +-\n</summary>"));
        assert!(r.ends_with("+x\n</diff>"));
        let long = "x".repeat(MAX_DIFF_CHARS + 10);
        let r = commit_request(None, &[], false, "", &long);
        assert!(r.contains("nothing is staged") && r.contains("diff cut"));
        assert!(!r.contains("<recent_commit_subjects>"));
    }
}
