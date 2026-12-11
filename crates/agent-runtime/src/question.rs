//! `question`: the agent asks the user one or more multiple-choice
//! questions and waits for the answers (like OpenCode's question tool).
//! The runtime handles the waiting (see `AgentRuntime::answer_question`);
//! this module validates the arguments and formats the answers.

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_QUESTIONS: usize = 6;
pub const MAX_OPTIONS: usize = 12;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuestionOption {
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Question {
    pub question: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    #[serde(default)]
    pub options: Vec<QuestionOption>,
    /// Several options may be picked.
    #[serde(default)]
    pub multiple: bool,
}

/// Validate the tool arguments.
pub fn parse(args: &Value) -> Result<Vec<Question>> {
    let questions: Vec<Question> = serde_json::from_value(args.get("questions").cloned().unwrap_or(Value::Null))
        .map_err(|e| anyhow::anyhow!("`questions` must be a list of {{question, header?, options: [{{label, description?}}], multiple?}}: {e}"))?;
    if questions.is_empty() {
        bail!("`questions` is empty");
    }
    if questions.len() > MAX_QUESTIONS {
        bail!("ask at most {MAX_QUESTIONS} questions at once");
    }
    for (i, q) in questions.iter().enumerate() {
        if q.question.trim().is_empty() {
            bail!("question {} has no text", i + 1);
        }
        if q.options.len() > MAX_OPTIONS {
            bail!("question {} has more than {MAX_OPTIONS} options", i + 1);
        }
        if q.options.iter().any(|o| o.label.trim().is_empty()) {
            bail!("question {} has an option without a label", i + 1);
        }
    }
    Ok(questions)
}

/// `(summary for the UI, result for the model)`. `answers[i]` holds the
/// picked labels and any free text for question `i`; `None` means the user
/// dismissed the questions.
pub fn format_answers(questions: &[Question], answers: Option<&[Vec<String>]>) -> (String, String) {
    let Some(answers) = answers else {
        return (
            "Dismissed".into(),
            "The user dismissed the question without answering. Continue with your best judgment and say which \
             assumption you made, or ask in your reply if you cannot proceed."
                .into(),
        );
    };
    let mut summary = Vec::new();
    let mut text = String::from("The user answered:\n");
    for (i, q) in questions.iter().enumerate() {
        let picked: Vec<&str> = answers
            .get(i)
            .map(|a| {
                a.iter()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let answer = if picked.is_empty() {
            "(no answer)".to_string()
        } else {
            picked.join(", ")
        };
        summary.push(format!(
            "{}: {answer}",
            q.header
                .as_deref()
                .filter(|h| !h.trim().is_empty())
                .unwrap_or(&q.question)
        ));
        text.push_str(&format!(
            "{}. {}\n   Answer: {answer}\n",
            i + 1,
            q.question.trim()
        ));
    }
    (summary.join("\n"), text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn args() -> Value {
        json!({"questions": [
            {"question": "Which database?", "header": "Database", "options": [{"label": "Postgres"}, {"label": "SQLite", "description": "file based"}]},
            {"question": "Which features?", "options": [{"label": "Auth"}, {"label": "Billing"}], "multiple": true}
        ]})
    }

    #[test]
    fn parses_and_validates() {
        let qs = parse(&args()).unwrap();
        assert_eq!(qs.len(), 2);
        assert_eq!(qs[0].options[1].description.as_deref(), Some("file based"));
        assert!(qs[1].multiple && !qs[0].multiple);
        assert!(parse(&json!({})).is_err());
        assert!(parse(&json!({"questions": []})).is_err());
        assert!(parse(&json!({"questions": [{"question": " "}]})).is_err());
        assert!(
            parse(&json!({"questions": [{"question": "q", "options": [{"label": ""}]}]})).is_err()
        );
        // Free-text questions need no options.
        assert!(parse(&json!({"questions": [{"question": "Name?"}]})).is_ok());
    }

    #[test]
    fn formats_answers_and_dismissal() {
        let qs = parse(&args()).unwrap();
        let (summary, text) = format_answers(
            &qs,
            Some(&[
                vec!["Postgres".into()],
                vec!["Auth".into(), "Also SSO".into()],
            ]),
        );
        assert_eq!(
            summary,
            "Database: Postgres\nWhich features?: Auth, Also SSO"
        );
        assert!(text.contains("1. Which database?\n   Answer: Postgres"));
        assert!(text.contains("2. Which features?\n   Answer: Auth, Also SSO"));
        let (summary, _) = format_answers(&qs, Some(&[vec![]]));
        assert!(summary.ends_with("Which features?: (no answer)"));
        let (summary, text) = format_answers(&qs, None);
        assert_eq!(summary, "Dismissed");
        assert!(text.contains("dismissed"));
    }
}
