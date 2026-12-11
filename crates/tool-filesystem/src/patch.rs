//! The `apply_patch` format used by Codex and OpenCode: a multi-file patch
//! with whole-file additions, deletions and context-anchored hunks.
//!
//! ```text
//! *** Begin Patch
//! *** Add File: src/new.rs
//! +fn main() {}
//! *** Update File: src/lib.rs
//! *** Move to: src/core.rs
//! @@ fn helper() {
//!  context line
//! -old line
//! +new line
//! *** Delete File: src/old.rs
//! *** End Patch
//! ```
//!
//! This module only parses patches and computes new file contents; reading,
//! permission checks and writing are up to the caller. Hunks are located
//! exactly first, then ignoring trailing whitespace, then ignoring
//! indentation (like `edit.rs`), searching forward from the previous hunk.

use anyhow::{bail, Result};

/// One file operation of a patch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchOp {
    Add {
        path: String,
        contents: String,
    },
    Delete {
        path: String,
    },
    Update {
        path: String,
        move_to: Option<String>,
        chunks: Vec<PatchChunk>,
    },
}

impl PatchOp {
    pub fn path(&self) -> &str {
        match self {
            PatchOp::Add { path, .. } | PatchOp::Delete { path } | PatchOp::Update { path, .. } => {
                path
            }
        }
    }
}

/// One `@@` section of an `Update File`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PatchChunk {
    /// Text after `@@` (a line to find before the hunk, e.g. a function
    /// signature), if any.
    pub context: Option<String>,
    pub lines: Vec<HunkLine>,
    /// `*** End of File`: the hunk is anchored at the end of the file.
    pub end_of_file: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HunkLine {
    Context(String),
    Remove(String),
    Add(String),
}

impl PatchChunk {
    /// Lines the hunk replaces (context and `-` lines).
    pub fn old_lines(&self) -> Vec<String> {
        self.lines
            .iter()
            .filter_map(|l| match l {
                HunkLine::Context(s) | HunkLine::Remove(s) => Some(s.clone()),
                HunkLine::Add(_) => None,
            })
            .collect()
    }

    /// Lines it puts in their place (context and `+` lines).
    pub fn new_lines(&self) -> Vec<String> {
        self.lines
            .iter()
            .filter_map(|l| match l {
                HunkLine::Context(s) | HunkLine::Add(s) => Some(s.clone()),
                HunkLine::Remove(_) => None,
            })
            .collect()
    }
}

const BEGIN: &str = "*** Begin Patch";
const END: &str = "*** End Patch";
const ADD: &str = "*** Add File: ";
const DELETE: &str = "*** Delete File: ";
const UPDATE: &str = "*** Update File: ";
const MOVE: &str = "*** Move to: ";
const EOF_MARK: &str = "*** End of File";

/// Parse a patch. Tolerates surrounding blank lines, a heredoc wrapper
/// (`apply_patch <<'EOF'` … `EOF`) and CRLF line endings.
pub fn parse_patch(text: &str) -> Result<Vec<PatchOp>> {
    let text = text.replace("\r\n", "\n");
    let mut lines: Vec<&str> = text.lines().collect();
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    // `apply_patch <<'EOF'` ... `EOF`, as models sometimes copy it from a
    // shell invocation.
    if lines
        .first()
        .is_some_and(|l| l.contains("<<") && l.trim() != BEGIN)
    {
        lines.remove(0);
        if lines.last().is_some_and(|l| !l.trim().starts_with("***")) {
            lines.pop();
        }
    }
    match lines.first() {
        Some(l) if l.trim() == BEGIN => {}
        _ => bail!("the patch must start with `{BEGIN}`"),
    }
    match lines.last() {
        Some(l) if l.trim() == END => {}
        _ => bail!("the patch must end with `{END}`"),
    }
    let body = &lines[1..lines.len() - 1];

    let mut ops = Vec::new();
    let mut i = 0;
    while i < body.len() {
        let line = body[i];
        let header = line.trim_end();
        if header.trim().is_empty() {
            i += 1;
            continue;
        }
        if let Some(path) = header.strip_prefix(ADD) {
            let path = clean_path(path, i + 2)?;
            i += 1;
            let mut contents = String::new();
            while i < body.len() && !is_file_header(body[i]) {
                let l = body[i];
                match l.strip_prefix('+') {
                    Some(rest) => {
                        contents.push_str(rest);
                        contents.push('\n');
                    }
                    None => bail!(
                        "line {} in `Add File: {path}` must start with `+` (every line of a new file is an addition): {l:?}",
                        i + 2
                    ),
                }
                i += 1;
            }
            ops.push(PatchOp::Add { path, contents });
        } else if let Some(path) = header.strip_prefix(DELETE) {
            ops.push(PatchOp::Delete {
                path: clean_path(path, i + 2)?,
            });
            i += 1;
        } else if let Some(path) = header.strip_prefix(UPDATE) {
            let path = clean_path(path, i + 2)?;
            i += 1;
            let mut move_to = None;
            if let Some(dest) = body.get(i).and_then(|l| l.trim_end().strip_prefix(MOVE)) {
                move_to = Some(clean_path(dest, i + 2)?);
                i += 1;
            }
            let mut chunks: Vec<PatchChunk> = Vec::new();
            while i < body.len() && !is_file_header(body[i]) {
                let l = body[i];
                if l.trim_end() == "@@" || l.starts_with("@@ ") {
                    let context = l
                        .strip_prefix("@@")
                        .map(str::trim)
                        .filter(|c| !c.is_empty())
                        .map(String::from);
                    chunks.push(PatchChunk {
                        context,
                        ..Default::default()
                    });
                    i += 1;
                    continue;
                }
                if l.trim_end() == EOF_MARK {
                    match chunks.last_mut() {
                        Some(c) => c.end_of_file = true,
                        None => bail!("line {}: `{EOF_MARK}` before any hunk in {path}", i + 2),
                    }
                    i += 1;
                    continue;
                }
                // The first hunk may omit its `@@` line.
                if chunks.is_empty() {
                    chunks.push(PatchChunk::default());
                }
                let chunk = chunks.last_mut().unwrap();
                if chunk.end_of_file {
                    bail!(
                        "line {}: lines after `{EOF_MARK}` in {path} need a new `@@` hunk",
                        i + 2
                    );
                }
                match l.chars().next() {
                    Some('+') => chunk.lines.push(HunkLine::Add(l[1..].to_string())),
                    Some('-') => chunk.lines.push(HunkLine::Remove(l[1..].to_string())),
                    Some(' ') => chunk.lines.push(HunkLine::Context(l[1..].to_string())),
                    // An empty line inside a hunk is an empty context line
                    // whose leading space was stripped.
                    None => chunk.lines.push(HunkLine::Context(String::new())),
                    Some(_) => bail!(
                        "line {} in `Update File: {path}` must start with ` ` (context), `-`, `+` or `@@`: {l:?}",
                        i + 2
                    ),
                }
                i += 1;
            }
            chunks.retain(|c| !c.lines.is_empty());
            if chunks.is_empty() && move_to.is_none() {
                bail!("`Update File: {path}` has no changes");
            }
            ops.push(PatchOp::Update {
                path,
                move_to,
                chunks,
            });
        } else {
            bail!(
                "line {}: expected `{ADD}<path>`, `{UPDATE}<path>` or `{DELETE}<path>`, found {line:?}",
                i + 2
            );
        }
    }
    if ops.is_empty() {
        bail!("the patch contains no file operations");
    }
    Ok(ops)
}

fn is_file_header(line: &str) -> bool {
    let l = line.trim_end();
    l.starts_with(ADD) || l.starts_with(DELETE) || l.starts_with(UPDATE) || l == END
}

fn clean_path(raw: &str, line_no: usize) -> Result<String> {
    let p = raw
        .trim()
        .trim_matches(|c| c == '`' || c == '"' || c == '\'');
    if p.is_empty() {
        bail!("line {line_no}: missing file path");
    }
    Ok(p.to_string())
}

/// Apply the hunks of an `Update File` to `content`. Errors name the hunk
/// (1-based) that did not match and show what was expected.
pub fn apply_chunks(content: &str, chunks: &[PatchChunk], path: &str) -> Result<String> {
    let crlf = content.contains("\r\n")
        && content.matches("\r\n").count() == content.matches('\n').count();
    let text = if crlf {
        content.replace("\r\n", "\n")
    } else {
        content.to_string()
    };
    let mut lines: Vec<String> = text.split('\n').map(String::from).collect();
    // `split` yields a trailing "" for a final newline; it is not a line.
    let trailing_newline = lines.last().is_some_and(|l| l.is_empty());
    if trailing_newline {
        lines.pop();
    }

    // (start, old length, new lines), found in order, applied in reverse.
    let mut replacements: Vec<(usize, usize, Vec<String>)> = Vec::new();
    let mut cursor = 0usize;
    for (n, chunk) in chunks.iter().enumerate() {
        let label = || {
            let ctx = chunk
                .context
                .as_deref()
                .map(|c| format!(" (`@@ {c}`)"))
                .unwrap_or_default();
            format!("hunk {} of {}{ctx} in {path}", n + 1, chunks.len())
        };
        if let Some(ctx) = &chunk.context {
            match seek(&lines, std::slice::from_ref(ctx), cursor, false) {
                Some(i) => cursor = i + 1,
                None => bail!(
                    "{} did not match: the context line {ctx:?} was not found{}. Read the file again and copy the lines exactly.",
                    label(),
                    if cursor > 0 { " after the previous hunk" } else { "" }
                ),
            }
        }
        let mut hunk: &[HunkLine] = &chunk.lines;
        if !hunk.iter().any(|l| !matches!(l, HunkLine::Add(_))) {
            // Pure insertion: right after the `@@` context line, else at
            // the end of the file.
            let at = if chunk.context.is_some() {
                cursor
            } else {
                lines.len()
            };
            replacements.push((at, 0, chunk.new_lines()));
            cursor = at;
            continue;
        }
        let old_of = |h: &[HunkLine]| -> Vec<String> {
            h.iter()
                .filter_map(|l| match l {
                    HunkLine::Context(s) | HunkLine::Remove(s) => Some(s.clone()),
                    HunkLine::Add(_) => None,
                })
                .collect()
        };
        let mut old = old_of(hunk);
        let mut found = seek(&lines, &old, cursor, chunk.end_of_file);
        // A trailing empty context line often stands for the file's final
        // newline.
        if found.is_none() && matches!(hunk.last(), Some(HunkLine::Context(s)) if s.is_empty()) {
            hunk = &hunk[..hunk.len() - 1];
            old = old_of(hunk);
            if !old.is_empty() {
                found = seek(&lines, &old, cursor, chunk.end_of_file);
            }
        }
        match found {
            Some(start) => {
                // Context lines keep the file's own text (a relaxed match
                // must not rewrite their whitespace).
                let mut new = Vec::new();
                let mut at = start;
                for l in hunk {
                    match l {
                        HunkLine::Context(_) => {
                            new.push(lines[at].clone());
                            at += 1;
                        }
                        HunkLine::Remove(_) => at += 1,
                        HunkLine::Add(s) => new.push(s.clone()),
                    }
                }
                replacements.push((start, old.len(), new));
                cursor = start + old.len();
            }
            None => {
                let all_old = chunk.old_lines();
                let expected: String = all_old.iter().take(8).map(|l| format!("  {l}\n")).collect();
                let more = if all_old.len() > 8 { "  …\n" } else { "" };
                bail!(
                    "{} did not match. These lines (context and `-` lines) were not found{}:\n{expected}{more}\
                     Read the file again and copy the lines exactly; no change was applied.",
                    label(),
                    if cursor > 0 { " after the previous hunk" } else { "" }
                );
            }
        }
    }
    for (start, len, new) in replacements.into_iter().rev() {
        lines.splice(start..start + len, new);
    }
    let mut out = lines.join("\n");
    // Keep the file's final newline (an empty file gets one once it has
    // content).
    if (trailing_newline || text.is_empty()) && !lines.is_empty() {
        out.push('\n');
    }
    Ok(if crlf { out.replace('\n', "\r\n") } else { out })
}

/// Index of the first window of `lines` (at or after `from`) equal to
/// `pattern`: exact, then ignoring trailing whitespace, then ignoring
/// indentation. With `eof`, a match at the very end of the file wins.
fn seek(lines: &[String], pattern: &[String], from: usize, eof: bool) -> Option<usize> {
    if pattern.is_empty() || pattern.len() > lines.len() {
        return None;
    }
    let tiers: [fn(&str, &str) -> bool; 3] = [
        |a, b| a == b,
        |a, b| a.trim_end() == b.trim_end(),
        |a, b| a.trim() == b.trim(),
    ];
    let last_start = lines.len() - pattern.len();
    for eq in tiers {
        let matches = |s: usize| {
            lines[s..s + pattern.len()]
                .iter()
                .zip(pattern)
                .all(|(a, b)| eq(a, b))
        };
        if eof && last_start >= from && matches(last_start) {
            return Some(last_start);
        }
        if let Some(s) = (from..=last_start).find(|&s| matches(s)) {
            return Some(s);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch(body: &str) -> String {
        format!("*** Begin Patch\n{body}*** End Patch\n")
    }

    #[test]
    fn parses_every_operation() {
        let ops = parse_patch(&patch(
            "*** Add File: a/new.txt\n+one\n+two\n\
             *** Delete File: old.txt\n\
             *** Update File: src/lib.rs\n*** Move to: src/core.rs\n@@ fn main() {\n-    old();\n+    new();\n \n*** End of File\n",
        ))
        .unwrap();
        assert_eq!(ops.len(), 3);
        assert_eq!(
            ops[0],
            PatchOp::Add {
                path: "a/new.txt".into(),
                contents: "one\ntwo\n".into()
            }
        );
        assert_eq!(
            ops[1],
            PatchOp::Delete {
                path: "old.txt".into()
            }
        );
        let PatchOp::Update {
            path,
            move_to,
            chunks,
        } = &ops[2]
        else {
            panic!()
        };
        assert_eq!(path, "src/lib.rs");
        assert_eq!(move_to.as_deref(), Some("src/core.rs"));
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].context.as_deref(), Some("fn main() {"));
        assert_eq!(chunks[0].old_lines(), vec!["    old();", ""]);
        assert_eq!(chunks[0].new_lines(), vec!["    new();", ""]);
        assert!(chunks[0].end_of_file);
    }

    #[test]
    fn tolerates_heredoc_wrapper_and_crlf() {
        let ops = parse_patch("apply_patch <<'EOF'\r\n*** Begin Patch\r\n*** Delete File: x\r\n*** End Patch\r\nEOF\r\n").unwrap();
        assert_eq!(ops, vec![PatchOp::Delete { path: "x".into() }]);
    }

    #[test]
    fn rejects_malformed_patches() {
        assert!(parse_patch("*** Update File: a\n")
            .unwrap_err()
            .to_string()
            .contains("Begin Patch"));
        assert!(parse_patch("*** Begin Patch\n*** Delete File: a\n")
            .unwrap_err()
            .to_string()
            .contains("End Patch"));
        assert!(parse_patch(&patch(""))
            .unwrap_err()
            .to_string()
            .contains("no file operations"));
        let e = parse_patch(&patch("*** Add File: a\nno plus\n"))
            .unwrap_err()
            .to_string();
        assert!(e.contains("must start with `+`"), "{e}");
        let e = parse_patch(&patch("*** Update File: a\n@@\n*bad\n"))
            .unwrap_err()
            .to_string();
        assert!(e.contains("must start with"), "{e}");
        let e = parse_patch(&patch("*** Frobnicate: a\n"))
            .unwrap_err()
            .to_string();
        assert!(e.contains("expected"), "{e}");
        assert!(parse_patch(&patch("*** Update File: a\n"))
            .unwrap_err()
            .to_string()
            .contains("no changes"));
    }

    fn update(content: &str, body: &str) -> Result<String> {
        let ops = parse_patch(&patch(&format!("*** Update File: f\n{body}")))?;
        let PatchOp::Update { chunks, .. } = &ops[0] else {
            panic!()
        };
        apply_chunks(content, chunks, "f")
    }

    #[test]
    fn applies_hunks_in_order() {
        let src = "a\nb\nc\nd\ne\nb\n";
        // The second `b` is replaced because the hunk is anchored after `d`.
        assert_eq!(
            update(src, "@@ d\n e\n-b\n+B\n").unwrap(),
            "a\nb\nc\nd\ne\nB\n"
        );
        // Several hunks, the first without `@@`.
        assert_eq!(
            update(src, " a\n-b\n+x\n@@\n d\n-e\n+y\n").unwrap(),
            "a\nx\nc\nd\ny\nb\n"
        );
        // Pure insertion after a context line, and at the end of the file.
        assert_eq!(
            update("a\nb\n", "@@ a\n+inserted\n").unwrap(),
            "a\ninserted\nb\n"
        );
        assert_eq!(update("a\nb\n", "@@\n+tail\n").unwrap(), "a\nb\ntail\n");
    }

    #[test]
    fn end_of_file_prefers_the_last_match() {
        let src = "x\nend\nx\nend\n";
        assert_eq!(
            update(src, "@@\n x\n-end\n+END\n*** End of File\n").unwrap(),
            "x\nend\nx\nEND\n"
        );
    }

    #[test]
    fn tolerates_trailing_whitespace_and_indentation() {
        let src = "fn a() {   \n    let x = 1;\n}\n";
        assert_eq!(
            update(src, " fn a() {\n-    let x = 1;\n+    let x = 2;\n").unwrap(),
            "fn a() {   \n    let x = 2;\n}\n"
        );
        assert_eq!(
            update(src, " fn a() {\n-let x = 1;\n+    let x = 3;\n").unwrap(),
            "fn a() {   \n    let x = 3;\n}\n"
        );
    }

    #[test]
    fn keeps_crlf_and_missing_final_newline() {
        assert_eq!(update("a\r\nb\r\n", "-b\n+c\n").unwrap(), "a\r\nc\r\n");
        assert_eq!(update("a\nb", "-b\n+c\n").unwrap(), "a\nc");
    }

    #[test]
    fn trailing_empty_context_line_matches_the_final_newline() {
        assert_eq!(update("a\nb\n", " a\n-b\n+c\n \n").unwrap(), "a\nc\n");
    }

    #[test]
    fn failed_hunk_is_named() {
        let e = update("a\nb\nc\n", " a\n-b\n+B\n@@ c\n-zzz\n+y\n")
            .unwrap_err()
            .to_string();
        assert!(e.contains("hunk 2 of 2"), "{e}");
        let e = update("a\nb\n", "@@ fn missing()\n-a\n+b\n")
            .unwrap_err()
            .to_string();
        assert!(
            e.contains("hunk 1 of 1 (`@@ fn missing()`)") && e.contains("context line"),
            "{e}"
        );
        let e = update("a\nb\n", "-nope\n+x\n").unwrap_err().to_string();
        assert!(e.contains("  nope"), "{e}");
    }
}
