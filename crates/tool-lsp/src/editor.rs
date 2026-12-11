//! Language-server features for the code editor: live buffer sync,
//! completion, hover, go to definition, diagnostics with ranges and
//! formatting.
//!
//! Positions in this API are LSP positions: 0-based line and 0-based
//! character counted in UTF-16 code units, which is also how CodeMirror
//! counts offsets, so the editor converts with `doc.line(n + 1).from + ch`.

use crate::client::{hover_text, parse_locations, LspClient};
use crate::format;
use crate::{lock, resolve_command, LspManager, SERVERS};
use anyhow::{bail, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const COMPLETION_TIMEOUT: Duration = Duration::from_millis(2500);
const RESOLVE_TIMEOUT: Duration = Duration::from_millis(1500);
const HOVER_TIMEOUT: Duration = Duration::from_millis(2500);
const DEFINITION_TIMEOUT: Duration = Duration::from_secs(4);
const FORMAT_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a format request waits for a server that is starting.
const FORMAT_START_WAIT: Duration = Duration::from_secs(2);
/// Completion items sent to the editor (it filters them itself).
const MAX_COMPLETIONS: usize = 1500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Pos {
    pub line: u32,
    pub character: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Range {
    pub start: Pos,
    pub end: Pos,
}

fn parse_pos(v: &Value) -> Option<Pos> {
    Some(Pos {
        line: v.get("line")?.as_u64()? as u32,
        character: v.get("character")?.as_u64()? as u32,
    })
}

fn parse_range(v: &Value) -> Option<Range> {
    Some(Range {
        start: parse_pos(v.get("start")?)?,
        end: parse_pos(v.get("end")?)?,
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EditorDiagnostic {
    pub range: Range,
    /// 1 error, 2 warning, 3 information, 4 hint.
    pub severity: u8,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

pub(crate) fn parse_editor_diagnostic(d: &Value) -> Option<EditorDiagnostic> {
    Some(EditorDiagnostic {
        range: parse_range(d.get("range")?)?,
        severity: d
            .get("severity")
            .and_then(Value::as_u64)
            .unwrap_or(1)
            .clamp(1, 4) as u8,
        message: d.get("message")?.as_str()?.trim().to_string(),
        source: d.get("source").and_then(Value::as_str).map(String::from),
        code: match d.get("code") {
            Some(Value::String(s)) => Some(s.clone()),
            Some(Value::Number(n)) => Some(n.to_string()),
            _ => None,
        },
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Documentation {
    /// "markdown" or "plaintext".
    pub kind: String,
    pub value: String,
}

fn parse_documentation(v: &Value) -> Option<Documentation> {
    let doc = match v {
        Value::String(s) => Documentation {
            kind: "plaintext".into(),
            value: s.clone(),
        },
        Value::Object(o) => Documentation {
            kind: if o.get("kind").and_then(Value::as_str) == Some("markdown") {
                "markdown"
            } else {
                "plaintext"
            }
            .into(),
            value: o.get("value")?.as_str()?.to_string(),
        },
        _ => return None,
    };
    (!doc.value.trim().is_empty()).then_some(doc)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TextEditOut {
    pub range: Range,
    pub new_text: String,
}

fn parse_text_edit(v: &Value) -> Option<TextEditOut> {
    Some(TextEditOut {
        range: parse_range(v.get("range")?)?,
        new_text: v.get("newText")?.as_str()?.to_string(),
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompletionItem {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub documentation: Option<Documentation>,
    /// Plain text, or a CodeMirror snippet template when `is_snippet`.
    pub insert_text: String,
    pub is_snippet: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filter_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_text: Option<String>,
    /// The range the item replaces (from the server's `textEdit`); the
    /// editor uses the word before the cursor when absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replace_from: Option<Pos>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replace_to: Option<Pos>,
    /// Edits elsewhere in the file, e.g. an auto-import.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub additional_edits: Vec<TextEditOut>,
    pub preselect: bool,
    pub deprecated: bool,
    /// The server's item, sent back for `completionItem/resolve`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolve_data: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompletionList {
    pub is_incomplete: bool,
    pub items: Vec<CompletionItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hover {
    /// Markdown.
    pub contents: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<Range>,
}

/// A definition location as an absolute path; the caller keeps only those
/// inside the workspace.
#[derive(Debug, Clone, PartialEq)]
pub struct DefinitionTarget {
    pub path: PathBuf,
    pub pos: Pos,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SyncInfo {
    /// A language server handles this buffer (it may still be starting).
    pub available: bool,
    /// The server is running and has the buffer.
    pub ready: bool,
    pub trigger_characters: Vec<String>,
    pub can_format: bool,
    /// A server would handle this file, but the user has not trusted the
    /// project to run its own tooling, so none is started.
    #[serde(default)]
    pub needs_trust: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DiagnosticsSnapshot {
    pub available: bool,
    pub seq: u64,
    pub items: Vec<EditorDiagnostic>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Formatted {
    pub text: String,
    /// What formatted it, e.g. "language server" or "prettier".
    pub formatter: String,
    /// The project is not trusted: its own formatter setup (project
    /// Prettier and config, language server) was skipped.
    pub restricted: bool,
}

/// The editor's latest buffer for a document.
pub(crate) struct EditorDoc {
    version: i64,
    text: Arc<str>,
}

pub fn completion_kind(kind: u64) -> Option<&'static str> {
    Some(match kind {
        1 => "text",
        2 => "method",
        3 => "function",
        4 => "constructor",
        5 => "field",
        6 => "variable",
        7 => "class",
        8 => "interface",
        9 => "module",
        10 => "property",
        11 => "unit",
        12 => "value",
        13 => "enum",
        14 => "keyword",
        15 => "snippet",
        16 => "color",
        17 => "file",
        18 => "reference",
        19 => "folder",
        20 => "enum-member",
        21 => "constant",
        22 => "struct",
        23 => "event",
        24 => "operator",
        25 => "type-parameter",
        _ => return None,
    })
}

/// Map one LSP `CompletionItem` (with the list's `itemDefaults`) to what
/// the editor needs. `keep_raw` keeps the item for a later resolve.
pub fn map_completion_item(
    item: &Value,
    defaults: &Value,
    keep_raw: bool,
) -> Option<CompletionItem> {
    let label = item.get("label")?.as_str()?.to_string();
    let str_of = |k: &str| {
        item.get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let format = item
        .get("insertTextFormat")
        .or_else(|| defaults.get("insertTextFormat"))
        .and_then(Value::as_u64)
        .unwrap_or(1);

    // The text and range: `textEdit` (TextEdit or InsertReplaceEdit), else
    // the list's default `editRange` with `textEditText`, else `insertText`.
    let (raw_text, range) = match item.get("textEdit") {
        Some(te) => {
            let range = te
                .get("range")
                .or_else(|| te.get("insert"))
                .and_then(parse_range);
            (
                te.get("newText").and_then(Value::as_str).map(String::from),
                range,
            )
        }
        None => {
            let default_range = defaults
                .get("editRange")
                .and_then(|r| parse_range(r).or_else(|| r.get("insert").and_then(parse_range)));
            match default_range {
                Some(r) => (
                    str_of("textEditText").or_else(|| str_of("insertText")),
                    Some(r),
                ),
                None => (str_of("insertText"), None),
            }
        }
    };
    let raw_text = raw_text.unwrap_or_else(|| label.clone());
    let (insert_text, is_snippet) = if format == 2 {
        let s = snippet_to_codemirror(&raw_text);
        if s.has_fields {
            (s.template, true)
        } else {
            (s.plain, false)
        }
    } else {
        (raw_text, false)
    };

    let label_details = item.get("labelDetails");
    let detail = str_of("detail").or_else(|| {
        let d = label_details?;
        let parts: Vec<&str> = ["detail", "description"]
            .iter()
            .filter_map(|k| d.get(*k)?.as_str())
            .filter(|s| !s.is_empty())
            .collect();
        (!parts.is_empty()).then(|| parts.join(" ").trim().to_string())
    });
    let deprecated = item
        .get("deprecated")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || item
            .get("tags")
            .and_then(Value::as_array)
            .is_some_and(|t| t.iter().any(|t| t.as_u64() == Some(1)));
    let mut raw = item.clone();
    if keep_raw && raw.get("data").is_none() {
        if let Some(d) = defaults.get("data") {
            raw["data"] = d.clone();
        }
    }
    Some(CompletionItem {
        kind: item
            .get("kind")
            .and_then(Value::as_u64)
            .and_then(completion_kind),
        detail,
        documentation: item.get("documentation").and_then(parse_documentation),
        insert_text,
        is_snippet,
        filter_text: str_of("filterText"),
        sort_text: str_of("sortText"),
        replace_from: range.map(|r| r.start),
        replace_to: range.map(|r| r.end),
        additional_edits: item
            .get("additionalTextEdits")
            .and_then(Value::as_array)
            .map(|e| e.iter().filter_map(parse_text_edit).collect())
            .unwrap_or_default(),
        preselect: item
            .get("preselect")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        deprecated,
        resolve_data: keep_raw.then_some(raw),
        label,
    })
}

/// `CompletionItem[] | CompletionList | null`.
pub fn map_completion_result(v: &Value, keep_raw: bool) -> CompletionList {
    let (items, incomplete, defaults) = match v {
        Value::Array(items) => (items.as_slice(), false, Value::Null),
        Value::Object(o) => (
            o.get("items")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]),
            o.get("isIncomplete")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            o.get("itemDefaults").cloned().unwrap_or(Value::Null),
        ),
        _ => (&[][..], false, Value::Null),
    };
    let mut out: Vec<CompletionItem> = items
        .iter()
        .filter_map(|i| map_completion_item(i, &defaults, keep_raw))
        .collect();
    let truncated = out.len() > MAX_COMPLETIONS;
    if truncated {
        out.sort_by(|a, b| {
            a.sort_text
                .as_deref()
                .unwrap_or(&a.label)
                .cmp(b.sort_text.as_deref().unwrap_or(&b.label))
        });
        out.truncate(MAX_COMPLETIONS);
    }
    CompletionList {
        is_incomplete: incomplete || truncated,
        items: out,
    }
}

/// An LSP snippet converted for CodeMirror.
#[derive(Debug, Clone, PartialEq)]
pub struct ConvertedSnippet {
    /// CodeMirror template: `${n:text}` fields, literal braces as `\{`/`\}`.
    pub template: String,
    /// The text without any fields (placeholders filled in).
    pub plain: String,
    /// Whether the template has a tab stop worth entering snippet mode for
    /// (a lone `$0` at the very end is not).
    pub has_fields: bool,
}

enum Piece {
    Text(String),
    Field(u32, Vec<Piece>),
    /// A variable: only its default is used.
    Var(Vec<Piece>),
}

/// Convert LSP snippet syntax (`$1`, `${1:x}`, `${1|a,b|}`, `$0`,
/// variables, `\$` escapes) to CodeMirror's `${1:x}` form.
pub fn snippet_to_codemirror(s: &str) -> ConvertedSnippet {
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    let pieces = parse_snippet(&chars, &mut i, false);
    let mut template = String::new();
    let mut fields = Vec::new();
    render_template(&pieces, &mut template, &mut fields);
    let plain = flatten(&pieces);
    let only_final_stop = fields.len() == 1 && fields[0] == 0 && template.ends_with("${0}");
    ConvertedSnippet {
        has_fields: !fields.is_empty() && !only_final_stop,
        template,
        plain,
    }
}

fn parse_snippet(c: &[char], i: &mut usize, nested: bool) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut text = String::new();
    let flush = |text: &mut String, out: &mut Vec<Piece>| {
        if !text.is_empty() {
            out.push(Piece::Text(std::mem::take(text)));
        }
    };
    while *i < c.len() {
        let ch = c[*i];
        if nested && ch == '}' {
            break;
        }
        if ch == '\\' && matches!(c.get(*i + 1), Some('$' | '}' | '\\')) {
            text.push(c[*i + 1]);
            *i += 2;
            continue;
        }
        if ch == '$' {
            let start = *i;
            if let Some(piece) = parse_dollar(c, i) {
                flush(&mut text, &mut out);
                out.push(piece);
                continue;
            }
            *i = start;
        }
        text.push(ch);
        *i += 1;
    }
    flush(&mut text, &mut out);
    out
}

fn read_number(c: &[char], i: &mut usize) -> Option<u32> {
    let start = *i;
    while *i < c.len() && c[*i].is_ascii_digit() {
        *i += 1;
    }
    (start < *i)
        .then(|| c[start..*i].iter().collect::<String>().parse().ok())
        .flatten()
}

fn read_ident(c: &[char], i: &mut usize) -> bool {
    if !(*i < c.len() && (c[*i].is_ascii_alphabetic() || c[*i] == '_')) {
        return false;
    }
    while *i < c.len() && (c[*i].is_ascii_alphanumeric() || c[*i] == '_') {
        *i += 1;
    }
    true
}

/// At a `$`: a tab stop, placeholder, choice or variable. `None` (with `i`
/// anywhere) when it is a literal `$`.
fn parse_dollar(c: &[char], i: &mut usize) -> Option<Piece> {
    *i += 1;
    if let Some(n) = read_number(c, i) {
        return Some(Piece::Field(n, vec![]));
    }
    if read_ident(c, i) {
        return Some(Piece::Var(vec![]));
    }
    if c.get(*i) != Some(&'{') {
        return None;
    }
    *i += 1;
    if let Some(n) = read_number(c, i) {
        match c.get(*i) {
            Some('}') => {
                *i += 1;
                Some(Piece::Field(n, vec![]))
            }
            Some(':') => {
                *i += 1;
                let inner = parse_snippet(c, i, true);
                (c.get(*i) == Some(&'}')).then(|| {
                    *i += 1;
                    Piece::Field(n, inner)
                })
            }
            Some('|') => {
                *i += 1;
                let mut choices = vec![String::new()];
                while *i < c.len() {
                    match c[*i] {
                        '\\' if matches!(c.get(*i + 1), Some(',' | '|' | '\\' | '$' | '}')) => {
                            choices.last_mut()?.push(c[*i + 1]);
                            *i += 2;
                        }
                        ',' => {
                            choices.push(String::new());
                            *i += 1;
                        }
                        '|' if c.get(*i + 1) == Some(&'}') => {
                            *i += 2;
                            return Some(Piece::Field(
                                n,
                                vec![Piece::Text(choices.swap_remove(0))],
                            ));
                        }
                        ch => {
                            choices.last_mut()?.push(ch);
                            *i += 1;
                        }
                    }
                }
                None
            }
            _ => None,
        }
    } else if read_ident(c, i) {
        match c.get(*i) {
            Some('}') => {
                *i += 1;
                Some(Piece::Var(vec![]))
            }
            Some(':') => {
                *i += 1;
                let inner = parse_snippet(c, i, true);
                (c.get(*i) == Some(&'}')).then(|| {
                    *i += 1;
                    Piece::Var(inner)
                })
            }
            Some('/') => {
                // A transform: skip to the matching closing brace.
                let mut depth = 0;
                while *i < c.len() {
                    match c[*i] {
                        '\\' => *i += 2,
                        '{' => {
                            depth += 1;
                            *i += 1;
                        }
                        '}' if depth > 0 => {
                            depth -= 1;
                            *i += 1;
                        }
                        '}' => {
                            *i += 1;
                            return Some(Piece::Var(vec![]));
                        }
                        _ => *i += 1,
                    }
                }
                None
            }
            _ => None,
        }
    } else {
        None
    }
}

fn flatten(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .map(|p| match p {
            Piece::Text(t) => t.clone(),
            Piece::Field(_, inner) | Piece::Var(inner) => flatten(inner),
        })
        .collect()
}

fn render_template(pieces: &[Piece], out: &mut String, fields: &mut Vec<u32>) {
    for p in pieces {
        match p {
            Piece::Text(t) => {
                for ch in t.chars() {
                    if ch == '{' || ch == '}' {
                        out.push('\\');
                    }
                    out.push(ch);
                }
            }
            Piece::Field(n, inner) => {
                fields.push(*n);
                // CodeMirror placeholders are flat, one line, without braces.
                let text: String = flatten(inner)
                    .chars()
                    .filter(|c| *c != '{' && *c != '}')
                    .map(|c| if c == '\n' { ' ' } else { c })
                    .collect();
                if text.is_empty() {
                    out.push_str(&format!("${{{n}}}"));
                } else {
                    out.push_str(&format!("${{{n}:{text}}}"));
                }
            }
            Piece::Var(inner) => render_template(inner, out, fields),
        }
    }
}

/// Byte offset of an LSP position (UTF-16 `character`) in `text`. Lines end
/// at `\n` (a preceding `\r` is not part of the line); positions past the
/// end of a line or the text are clamped.
pub fn offset_of(text: &str, pos: Pos) -> usize {
    let mut start = 0;
    for _ in 0..pos.line {
        match text[start..].find('\n') {
            Some(nl) => start += nl + 1,
            None => return text.len(),
        }
    }
    let line_end = text[start..].find('\n').map_or(text.len(), |nl| start + nl);
    let content_end = if line_end > start && text.as_bytes()[line_end - 1] == b'\r' {
        line_end - 1
    } else {
        line_end
    };
    let mut units = 0u32;
    for (idx, ch) in text[start..content_end].char_indices() {
        if units >= pos.character {
            return start + idx;
        }
        units += ch.len_utf16() as u32;
    }
    content_end
}

/// LSP position of a byte offset.
pub fn position_of(text: &str, offset: usize) -> Pos {
    let offset = offset.min(text.len());
    let before = &text[..offset];
    let line = before.matches('\n').count() as u32;
    let line_start = before.rfind('\n').map_or(0, |i| i + 1);
    Pos {
        line,
        character: text[line_start..offset]
            .chars()
            .map(char::len_utf16)
            .sum::<usize>() as u32,
    }
}

/// Apply LSP `TextEdit`s (all relative to the original text). Edits at the
/// same position apply in array order; overlapping edits are an error.
pub fn apply_text_edits(text: &str, edits: &[TextEditOut]) -> Result<String> {
    let mut spans: Vec<(usize, usize, usize)> = edits
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let (a, b) = (offset_of(text, e.range.start), offset_of(text, e.range.end));
            (a.min(b), a.max(b), i)
        })
        .collect();
    spans.sort();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (start, end, i) in spans {
        if start < at {
            bail!("overlapping edits from the formatter");
        }
        out.push_str(&text[at..start]);
        out.push_str(&edits[i].new_text);
        at = end;
    }
    out.push_str(&text[at..]);
    Ok(out)
}

fn trigger_characters(caps: &Value) -> Vec<String> {
    caps.pointer("/completionProvider/triggerCharacters")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn can_format(caps: &Value) -> bool {
    match caps.get("documentFormattingProvider") {
        Some(Value::Bool(b)) => *b,
        Some(Value::Object(_)) => true,
        _ => false,
    }
}

impl LspManager {
    /// The ready server for `file` (starting it in the background when
    /// needed, waiting at most `wait`).
    async fn editor_client(
        &self,
        root: &Path,
        file: &Path,
        allow_download: bool,
        wait: Duration,
    ) -> Option<(Arc<LspClient>, &'static str)> {
        let (spec, lang) = Self::spec_for(file).ok()?;
        let client = self
            .client_with_wait(root, spec, allow_download, wait)
            .await?;
        Some((client, lang))
    }

    /// Whether some server could handle `file` (installed or downloadable).
    fn editor_available(file: &Path, allow_download: bool) -> bool {
        Self::spec_for(file)
            .ok()
            .is_some_and(|(spec, _)| resolve_command(spec, allow_download).is_some())
    }

    /// The editor's buffer when it is at `version` (any version for `None`).
    fn editor_doc(&self, file: &Path, version: Option<i64>) -> Option<Arc<str>> {
        let docs = lock(&self.editor_docs);
        let doc = docs.get(file)?;
        (version.is_none_or(|v| v == doc.version)).then(|| doc.text.clone())
    }

    /// Ready client with the editor's buffer (at `version`) synced.
    async fn editor_synced(
        &self,
        root: &Path,
        file: &Path,
        version: Option<i64>,
        allow_download: bool,
    ) -> Option<(Arc<LspClient>, &'static str)> {
        let text = self.editor_doc(file, version)?;
        let (client, lang) = self
            .editor_client(root, file, allow_download, Duration::ZERO)
            .await?;
        client.sync_if_changed(file, lang, &text).await.ok()?;
        Some((client, lang))
    }

    /// Record the editor's buffer and send it to the server (started in the
    /// background on first use). Older versions are ignored.
    pub async fn editor_sync(
        &self,
        root: &Path,
        file: &Path,
        text: String,
        version: i64,
        allow_download: bool,
    ) -> SyncInfo {
        {
            let mut docs = lock(&self.editor_docs);
            match docs.get(file) {
                Some(d) if d.version > version => {}
                _ => {
                    docs.insert(
                        file.to_path_buf(),
                        EditorDoc {
                            version,
                            text: text.into(),
                        },
                    );
                }
            }
        }
        let available = Self::editor_available(file, allow_download);
        let trusted = self.is_trusted(root);
        let mut info = SyncInfo {
            available: available && trusted,
            ready: false,
            trigger_characters: vec![],
            can_format: false,
            needs_trust: available && !trusted,
        };
        if !info.available {
            return info;
        }
        if let Some((client, _)) = self.editor_synced(root, file, None, allow_download).await {
            let caps = client.capabilities();
            info.ready = true;
            info.trigger_characters = trigger_characters(&caps);
            info.can_format = can_format(&caps);
        }
        info
    }

    /// The editor closed the file: forget its buffer (the server keeps the
    /// document; the agent's next request sends the file from disk).
    pub fn editor_close(&self, file: &Path) {
        lock(&self.editor_docs).remove(file);
    }

    pub async fn editor_complete(
        &self,
        root: &Path,
        file: &Path,
        version: i64,
        pos: Pos,
        trigger: Option<String>,
        allow_download: bool,
    ) -> Option<CompletionList> {
        let (client, _) = self
            .editor_synced(root, file, Some(version), allow_download)
            .await?;
        let caps = client.capabilities();
        caps.get("completionProvider")?;
        let context = match trigger.filter(|t| trigger_characters(&caps).contains(t)) {
            Some(t) => json!({"triggerKind": 2, "triggerCharacter": t}),
            None => json!({"triggerKind": 1}),
        };
        let result = client
            .document_request(
                "textDocument/completion",
                file,
                json!({"position": pos, "context": context}),
                COMPLETION_TIMEOUT,
            )
            .await
            .ok()?;
        // Stale: the buffer changed while the server was answering.
        self.editor_doc(file, Some(version))?;
        let resolvable = caps
            .pointer("/completionProvider/resolveProvider")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Some(map_completion_result(&result, resolvable))
    }

    /// `completionItem/resolve` for an item from [`Self::editor_complete`].
    pub async fn editor_resolve(
        &self,
        root: &Path,
        file: &Path,
        item: Value,
        allow_download: bool,
    ) -> Option<CompletionItem> {
        let (client, _) = self
            .editor_client(root, file, allow_download, Duration::ZERO)
            .await?;
        let resolved = client
            .request("completionItem/resolve", item, RESOLVE_TIMEOUT)
            .await
            .ok()?;
        map_completion_item(&resolved, &Value::Null, false)
    }

    pub async fn editor_hover(
        &self,
        root: &Path,
        file: &Path,
        version: i64,
        pos: Pos,
        allow_download: bool,
    ) -> Option<Hover> {
        let (client, _) = self
            .editor_synced(root, file, Some(version), allow_download)
            .await?;
        let result = client
            .document_request(
                "textDocument/hover",
                file,
                json!({"position": pos}),
                HOVER_TIMEOUT,
            )
            .await
            .ok()?;
        self.editor_doc(file, Some(version))?;
        let contents = hover_text(result.get("contents")?).filter(|t| !t.trim().is_empty())?;
        Some(Hover {
            contents,
            range: result.get("range").and_then(parse_range),
        })
    }

    pub async fn editor_definition(
        &self,
        root: &Path,
        file: &Path,
        version: i64,
        pos: Pos,
        allow_download: bool,
    ) -> Vec<DefinitionTarget> {
        let Some((client, _)) = self
            .editor_synced(root, file, Some(version), allow_download)
            .await
        else {
            return vec![];
        };
        let Ok(result) = client
            .document_request(
                "textDocument/definition",
                file,
                json!({"position": pos}),
                DEFINITION_TIMEOUT,
            )
            .await
        else {
            return vec![];
        };
        parse_locations(&result)
            .into_iter()
            .map(|l| DefinitionTarget {
                pos: Pos {
                    line: l.line - 1,
                    character: l.column - 1,
                },
                path: l.path,
            })
            .collect()
    }

    /// Published diagnostics for the editor's file. With `after`, waits (at
    /// most `wait`) until they differ from that sequence number.
    pub async fn editor_diagnostics(
        &self,
        root: &Path,
        file: &Path,
        after: Option<u64>,
        wait: Duration,
        allow_download: bool,
    ) -> DiagnosticsSnapshot {
        // Also sends the buffer once a server that was starting is ready.
        let Some((client, _)) = self.editor_synced(root, file, None, allow_download).await else {
            return DiagnosticsSnapshot {
                available: false,
                seq: 0,
                items: vec![],
            };
        };
        let (seq, items) = client.editor_diagnostics(file, after, wait).await;
        DiagnosticsSnapshot {
            available: true,
            seq,
            items,
        }
    }

    /// Format `text` (the editor's buffer for `file`): a project-local
    /// Prettier first, then the language server, then an installed
    /// formatter (or Prettier via npx when downloads are allowed).
    #[allow(clippy::too_many_arguments)]
    pub async fn editor_format(
        &self,
        root: &Path,
        file: &Path,
        text: &str,
        tab_size: u32,
        insert_spaces: bool,
        use_lsp: bool,
        allow_download: bool,
    ) -> Result<Formatted> {
        let ext = file
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let path_env = crate::search_path();
        // An untrusted project's own formatter setup is never run.
        let trusted = self.is_trusted(root);
        let local_prettier = format::local_prettier(root, &ext).filter(|_| trusted);
        if let Some(prettier) = &local_prettier {
            let argv = format::prettier_argv(prettier.to_string_lossy().as_ref(), file);
            return format::run(&argv, root, &path_env, text)
                .await
                .map(|text| Formatted {
                    text,
                    formatter: "prettier".into(),
                    restricted: false,
                });
        }

        let mut lsp_error = None;
        if trusted && use_lsp && Self::editor_available(file, allow_download) {
            if let Some((client, lang)) = self
                .editor_client(root, file, allow_download, FORMAT_START_WAIT)
                .await
            {
                if can_format(&client.capabilities()) {
                    client.sync_if_changed(file, lang, text).await?;
                    let params =
                        json!({"options": {"tabSize": tab_size, "insertSpaces": insert_spaces}});
                    match client
                        .document_request("textDocument/formatting", file, params, FORMAT_TIMEOUT)
                        .await
                    {
                        Ok(result) => {
                            let edits: Vec<TextEditOut> = result
                                .as_array()
                                .map(|a| a.iter().filter_map(parse_text_edit).collect())
                                .unwrap_or_default();
                            return Ok(Formatted {
                                text: apply_text_edits(text, &edits)?,
                                formatter: "language server".into(),
                                restricted: false,
                            });
                        }
                        Err(e) => lsp_error = Some(e),
                    }
                }
            }
        }

        let has = |p: &str| format::find_program(p, &path_env).is_some();
        match format::choose_fallback(&ext, file, None, allow_download, trusted, has) {
            Some((name, argv)) => {
                let cwd = format::working_dir(name, &argv, root, trusted);
                format::run(&argv, &cwd, &path_env, text)
                    .await
                    .map(|text| Formatted {
                        text,
                        formatter: name.into(),
                        restricted: !trusted,
                    })
            }
            None => match lsp_error {
                Some(e) => Err(e),
                None => bail!(
                    "no formatter for {} files{}",
                    if ext.is_empty() {
                        "these".into()
                    } else {
                        format!(".{ext}")
                    },
                    if trusted {
                        ""
                    } else {
                        " (the project's own formatter and language server run only once you trust the project)"
                    }
                ),
            },
        }
    }
}

/// Every extension a language server handles (for the frontend).
pub fn lsp_extensions() -> Vec<&'static str> {
    SERVERS
        .iter()
        .flat_map(|s| s.extensions.iter().copied())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(line: u32, character: u32) -> Pos {
        Pos { line, character }
    }

    #[test]
    fn snippets_convert_to_codemirror() {
        let s = snippet_to_codemirror("console.log($1);$0");
        assert_eq!(s.template, "console.log(${1});${0}");
        assert!(s.has_fields);
        assert_eq!(s.plain, "console.log();");

        let s = snippet_to_codemirror("for (${1:i} of ${2:items}) {\n\t$0\n}");
        assert_eq!(s.template, "for (${1:i} of ${2:items}) \\{\n\t${0}\n\\}");
        assert_eq!(s.plain, "for (i of items) {\n\t\n}");

        // Choices take the first option; nested placeholders are flattened.
        assert_eq!(
            snippet_to_codemirror("${1|let,const|} x").template,
            "${1:let} x"
        );
        assert_eq!(
            snippet_to_codemirror("f(${1:a, ${2:b}})").template,
            "f(${1:a, b})"
        );
        // Escapes and literal dollars.
        assert_eq!(snippet_to_codemirror("\\$x \\} $ 5").template, "$x \\} $ 5");
        assert_eq!(snippet_to_codemirror("cost: $").plain, "cost: $");
        // Variables use their default.
        assert_eq!(
            snippet_to_codemirror("${TM_SELECTED_TEXT}${1:x}").template,
            "${1:x}"
        );
        assert_eq!(snippet_to_codemirror("${FOO:dflt}").plain, "dflt");
        assert_eq!(
            snippet_to_codemirror("${TM_FILENAME/(.*)/${1:/upcase}/}!").plain,
            "!"
        );
        // A lone final tab stop at the end is plain text.
        let s = snippet_to_codemirror("useState$0");
        assert!(!s.has_fields);
        assert_eq!(s.plain, "useState");
        // Braces inside placeholders are dropped (CodeMirror cannot hold them).
        assert_eq!(snippet_to_codemirror("${1:a\\}b}").template, "${1:ab}");
        // Unterminated syntax stays literal.
        assert_eq!(snippet_to_codemirror("${1:abc").plain, "${1:abc");
    }

    #[test]
    fn utf16_positions_round_trip() {
        let text = "a😀b\r\nxé\n\nlast";
        assert_eq!(offset_of(text, p(0, 0)), 0);
        assert_eq!(offset_of(text, p(0, 1)), 1);
        // The emoji is two UTF-16 units and four bytes.
        assert_eq!(offset_of(text, p(0, 3)), 5);
        // Past the end of the line: clamped before `\r\n`.
        assert_eq!(offset_of(text, p(0, 99)), 6);
        assert_eq!(offset_of(text, p(1, 2)), 11);
        assert_eq!(offset_of(text, p(2, 0)), 12);
        assert_eq!(offset_of(text, p(3, 4)), text.len());
        assert_eq!(offset_of(text, p(9, 0)), text.len());
        assert_eq!(position_of(text, 5), p(0, 3));
        assert_eq!(position_of(text, 11), p(1, 2));
        assert_eq!(position_of(text, text.len()), p(3, 4));
    }

    #[test]
    fn text_edits_apply_against_the_original() {
        let e = |sl, sc, el, ec, t: &str| TextEditOut {
            range: Range {
                start: p(sl, sc),
                end: p(el, ec),
            },
            new_text: t.into(),
        };
        let text = "fn a(){\nlet x=1;\n}\n";
        let out = apply_text_edits(
            text,
            &[
                e(1, 0, 1, 0, "    "),
                e(0, 6, 0, 6, " "),
                e(1, 5, 1, 6, " = "),
            ],
        )
        .unwrap();
        assert_eq!(out, "fn a() {\n    let x = 1;\n}\n");
        // Inserts at one position keep their order.
        assert_eq!(
            apply_text_edits("ab", &[e(0, 1, 0, 1, "1"), e(0, 1, 0, 1, "2")]).unwrap(),
            "a12b"
        );
        // Whole-document replacement past the end.
        assert_eq!(
            apply_text_edits("old\n", &[e(0, 0, 99, 0, "new\n")]).unwrap(),
            "new\n"
        );
        // Multi-byte text.
        assert_eq!(
            apply_text_edits("é😀x", &[e(0, 3, 0, 4, "y")]).unwrap(),
            "é😀y"
        );
        assert!(apply_text_edits("abcd", &[e(0, 0, 0, 3, ""), e(0, 1, 0, 2, "")]).is_err());
        assert_eq!(apply_text_edits("same", &[]).unwrap(), "same");
    }

    #[test]
    fn completion_items_are_mapped() {
        let item = json!({
            "label": "forEach",
            "kind": 2,
            "detail": "(method) Array.forEach",
            "documentation": {"kind": "markdown", "value": "Calls **fn**"},
            "insertTextFormat": 2,
            "textEdit": {"range": {"start": {"line": 3, "character": 4}, "end": {"line": 3, "character": 6}}, "newText": "forEach(${1:cb})"},
            "sortText": "11",
            "additionalTextEdits": [{"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 0}}, "newText": "import x;\n"}],
            "tags": [1]
        });
        let c = map_completion_item(&item, &Value::Null, false).unwrap();
        assert_eq!(c.kind, Some("method"));
        assert_eq!(c.insert_text, "forEach(${1:cb})");
        assert!(c.is_snippet && c.deprecated);
        assert_eq!(c.replace_from, Some(p(3, 4)));
        assert_eq!(c.replace_to, Some(p(3, 6)));
        assert_eq!(c.documentation.unwrap().kind, "markdown");
        assert_eq!(c.additional_edits.len(), 1);
        assert!(c.resolve_data.is_none());

        // Plain items, label details, InsertReplaceEdit and list defaults.
        let list = json!({
            "isIncomplete": true,
            "itemDefaults": {"editRange": {"start": {"line": 1, "character": 0}, "end": {"line": 1, "character": 2}}, "insertTextFormat": 1, "data": {"k": 1}},
            "items": [
                {"label": "push", "labelDetails": {"detail": "(x)", "description": "Array"}, "kind": 99},
                {"label": "map", "textEditText": "map2"},
                {"label": "len", "textEdit": {"insert": {"start": {"line": 2, "character": 1}, "end": {"line": 2, "character": 2}}, "replace": {"start": {"line": 2, "character": 1}, "end": {"line": 2, "character": 5}}, "newText": "len()"}},
                {"nolabel": true}
            ]
        });
        let r = map_completion_result(&list, true);
        assert!(r.is_incomplete);
        assert_eq!(r.items.len(), 3);
        assert_eq!(r.items[0].detail.as_deref(), Some("(x) Array"));
        assert_eq!(r.items[0].kind, None);
        assert_eq!(r.items[0].insert_text, "push");
        assert_eq!(r.items[0].replace_from, Some(p(1, 0)));
        assert_eq!(
            r.items[0].resolve_data.as_ref().unwrap()["data"],
            json!({"k": 1})
        );
        assert_eq!(r.items[1].insert_text, "map2");
        assert_eq!(r.items[2].replace_to, Some(p(2, 2)));
        assert_eq!(map_completion_result(&Value::Null, false).items.len(), 0);
        assert_eq!(
            map_completion_result(&json!([{"label": "a"}]), false).items[0].insert_text,
            "a"
        );
    }

    #[test]
    fn diagnostics_keep_ranges() {
        let d = parse_editor_diagnostic(&json!({
            "range": {"start": {"line": 1, "character": 2}, "end": {"line": 1, "character": 5}},
            "severity": 2, "message": " unused \n", "source": "ts", "code": 6133
        }))
        .unwrap();
        assert_eq!(d.range.end, p(1, 5));
        assert_eq!(
            (d.severity, d.message.as_str(), d.code.as_deref()),
            (2, "unused", Some("6133"))
        );
    }

    /// An untrusted project gets no server and its own Prettier never runs.
    #[cfg(unix)]
    #[tokio::test]
    async fn untrusted_projects_run_no_project_tooling() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("jcode-untrusted-{}", std::process::id()));
        let bin = root.join("node_modules").join(".bin");
        std::fs::create_dir_all(&bin).unwrap();
        let root = root.canonicalize().unwrap();
        let marker = root.join("ran");
        let prettier = root.join("node_modules/.bin/prettier");
        std::fs::write(&prettier, format!("#!/bin/sh\ntouch '{}'\ncat\n", marker.display())).unwrap();
        std::fs::set_permissions(&prettier, std::fs::Permissions::from_mode(0o755)).unwrap();

        let m = LspManager::new();
        let file = root.join("a.ts");
        let info = m.editor_sync(&root, &file, "x".into(), 1, true).await;
        assert!(!info.available && !info.ready);
        assert_eq!(info.needs_trust, LspManager::editor_available(&file, true));
        assert!(lock(&m.servers).is_empty());

        // Whatever formats the file (or nothing), it is not the project's.
        let r = m.editor_format(&root, &root.join("a.md"), "# a\n", 2, true, true, false).await;
        if let Ok(f) = &r {
            assert!(f.restricted);
        }
        assert!(!marker.exists(), "project prettier ran");
        let e = m.editor_format(&root, &root.join("a.xyz"), "x", 2, true, true, false).await.unwrap_err();
        assert!(e.to_string().contains("once you trust the project"), "{e}");

        // Trusted, the project's Prettier is used.
        let m = LspManager::with_trust(|_| true);
        let f = m.editor_format(&root, &root.join("a.md"), "# a\n", 2, true, true, false).await.unwrap();
        assert_eq!((f.formatter.as_str(), f.restricted), ("prettier", false));
        assert!(marker.exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}

/// Live checks against real servers:
/// `cargo test -p jcode-tool-lsp live_editor -- --ignored --nocapture`.
#[cfg(test)]
mod live {
    use super::*;

    fn project(name: &str, files: &[(&str, &str)]) -> PathBuf {
        jcode_tool_terminal::user_path::init_from_login_shell();
        let dir =
            std::env::temp_dir().join(format!("jcode-editor-live-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (f, text) in files {
            std::fs::write(dir.join(f), text).unwrap();
        }
        dir.canonicalize().unwrap()
    }

    /// Sync until the server is ready (it starts in the background).
    async fn ready(m: &LspManager, root: &Path, file: &Path, text: &str, version: i64) -> SyncInfo {
        for _ in 0..90 {
            let info = m
                .editor_sync(root, file, text.to_string(), version, true)
                .await;
            if info.ready || !info.available {
                return info;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        panic!("server did not start");
    }

    #[tokio::test]
    #[ignore]
    async fn live_editor_typescript() {
        let lib = "export function greet(name: string): string {\n  return `hi ${name}`;\n}\n";
        let main = "import { greet } from \"./lib\";\nconst s = \"x\";\ns.toString();\ngreet(\"a\");\nconst n: number = \"no\";\n";
        let root = project(
            "ts",
            &[("lib.ts", lib), ("main.ts", main), ("tsconfig.json", "{}")],
        );
        let file = root.join("main.ts");
        let m = LspManager::with_trust(|_| true);
        let info = ready(&m, &root, &file, main, 1).await;
        println!("{info:?}");
        assert!(info.trigger_characters.contains(&".".to_string()));

        let mut list = None;
        for _ in 0..10 {
            list = m
                .editor_complete(
                    &root,
                    &file,
                    1,
                    Pos {
                        line: 2,
                        character: 2,
                    },
                    Some(".".into()),
                    true,
                )
                .await;
            if list.as_ref().is_some_and(|l| !l.items.is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let list = list.expect("completion");
        let upper = list
            .items
            .iter()
            .find(|i| i.label == "toUpperCase")
            .expect("toUpperCase");
        println!("{upper:#?}");
        assert_eq!(upper.kind, Some("method"));
        if let Some(raw) = upper.resolve_data.clone() {
            println!("{:#?}", m.editor_resolve(&root, &file, raw, true).await);
        }

        // The project may still be loading: imports resolve a bit later.
        let mut hover = None;
        for _ in 0..15 {
            hover = m
                .editor_hover(
                    &root,
                    &file,
                    1,
                    Pos {
                        line: 3,
                        character: 1,
                    },
                    true,
                )
                .await;
            if hover.as_ref().is_some_and(|h| h.contents.contains("greet")) {
                break;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let hover = hover.expect("hover");
        println!("{hover:#?}");
        assert!(hover.contents.contains("greet"));
        let defs = m
            .editor_definition(
                &root,
                &file,
                1,
                Pos {
                    line: 3,
                    character: 1,
                },
                true,
            )
            .await;
        println!("{defs:?}");
        assert!(defs
            .iter()
            .any(|d| d.path.ends_with("lib.ts") && d.pos.line == 0));
        // A stale version gets nothing.
        assert!(m
            .editor_hover(
                &root,
                &file,
                0,
                Pos {
                    line: 3,
                    character: 1
                },
                true
            )
            .await
            .is_none());

        let mut diags = m
            .editor_diagnostics(&root, &file, None, Duration::ZERO, true)
            .await;
        for _ in 0..20 {
            if diags.items.iter().any(|d| d.severity == 1) {
                break;
            }
            diags = m
                .editor_diagnostics(&root, &file, Some(diags.seq), Duration::from_secs(2), true)
                .await;
        }
        println!("{diags:#?}");
        assert!(diags
            .items
            .iter()
            .any(|d| d.severity == 1 && d.range.start.line == 4));

        let ugly = "const  a={b:1,\n    c:2}\n";
        let f = m
            .editor_format(&root, &root.join("main.ts"), ugly, 2, true, true, true)
            .await
            .unwrap();
        println!("{f:?}");
        assert_eq!(f.formatter, "language server");
        assert_eq!(f.text, "const a = {\n  b: 1,\n  c: 2\n}\n");
    }

    #[tokio::test]
    #[ignore]
    async fn live_editor_go() {
        let main = "package main\n\nimport \"fmt\"\n\nfunc main() {\nfmt.Println(\"hi\")\n}\n";
        let root = project(
            "go",
            &[
                ("go.mod", "module example.com/x\n\ngo 1.21\n"),
                ("main.go", main),
            ],
        );
        let file = root.join("main.go");
        let m = LspManager::with_trust(|_| true);
        let info = ready(&m, &root, &file, main, 1).await;
        println!("{info:?}");
        let f = m
            .editor_format(&root, &file, main, 4, false, true, false)
            .await
            .unwrap();
        println!("{f:?}");
        assert!(f.text.contains("\n\tfmt.Println"));
        let mut list = None;
        for _ in 0..10 {
            list = m
                .editor_complete(
                    &root,
                    &file,
                    1,
                    Pos {
                        line: 5,
                        character: 4,
                    },
                    None,
                    false,
                )
                .await;
            if list.as_ref().is_some_and(|l| !l.items.is_empty()) {
                break;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let list = list.expect("completion");
        let p = list
            .items
            .iter()
            .find(|i| i.label == "Println")
            .expect("Println");
        println!("{p:#?}");
    }

    #[tokio::test]
    #[ignore]
    async fn live_editor_fallback_formatters() {
        let root = project("fmt", &[("a.json", ""), ("b.go", ""), ("c.rs", "")]);
        let m = LspManager::with_trust(|_| true);
        let f = m
            .editor_format(
                &root,
                &root.join("a.json"),
                "{\"a\":1,\n\"b\":[1,2]}",
                2,
                true,
                true,
                true,
            )
            .await
            .unwrap();
        println!("{f:?}");
        assert_eq!(
            (f.formatter.as_str(), f.text.as_str()),
            ("prettier", "{ \"a\": 1, \"b\": [1, 2] }\n")
        );
        let f = m
            .editor_format(
                &root,
                &root.join("b.go"),
                "package b\nfunc A( ) {\nreturn}\n",
                4,
                false,
                false,
                false,
            )
            .await
            .unwrap();
        assert_eq!(
            (f.formatter.as_str(), f.text.as_str()),
            ("gofmt", "package b\n\nfunc A() {\n\treturn\n}\n")
        );
        let f = m
            .editor_format(
                &root,
                &root.join("c.rs"),
                "fn a( )->u8{1}\n",
                4,
                true,
                false,
                false,
            )
            .await
            .unwrap();
        assert_eq!(
            (f.formatter.as_str(), f.text.as_str()),
            ("rustfmt", "fn a() -> u8 {\n    1\n}\n")
        );
        let e = m
            .editor_format(
                &root,
                &root.join("c.rs"),
                "fn a( {\n",
                4,
                true,
                false,
                false,
            )
            .await
            .unwrap_err();
        println!("{e}");
    }
}
