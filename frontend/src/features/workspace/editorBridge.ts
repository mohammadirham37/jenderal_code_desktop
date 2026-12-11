/** Glue between an editor view and the app: "Format document" (Shift+Alt+F,
 *  the tab bar button, format-on-save) and revealing a position after go
 *  to definition opened the file. */
import { getIndentUnit, indentUnit } from "@codemirror/language";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, keymap } from "@codemirror/view";
import { api } from "@/lib/ipc";
import { editorFormatters, useEditor } from "@/stores/editor";
import { fromLsp } from "./lspExtension";
import { useLspTrust } from "@/stores/lspTrust";

/** The single change turning `before` into `after`: common leading and
 *  trailing lines are kept, so the cursor and scroll stay put outside the
 *  reformatted part. */
export function lineDiff(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  const a = before.split("\n");
  const b = after.split("\n");
  let p = 0;
  while (p < a.length - 1 && p < b.length - 1 && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p - 1 && s < b.length - p - 1 && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const from = a.slice(0, p).reduce((n, l) => n + l.length + 1, 0);
  const tail = a.slice(a.length - s).reduce((n, l) => n + l.length + 1, 0);
  const to = before.length - tail;
  const insertEnd = after.length - tail;
  return { from, to, insert: after.slice(from, insertEnd) };
}

/** Format the view's document. Returns the formatter's name, or null when
 *  the result arrived too late (the text changed or `deadline` passed). */
export async function formatView(
  view: EditorView,
  workspaceId: string,
  path: string,
  deadline?: number,
): Promise<string | null> {
  const text = view.state.doc.toString();
  const unit = view.state.facet(indentUnit);
  const res = await api.editorFormat(workspaceId, path, text, getIndentUnit(view.state), !unit.includes("\t"));
  // Formatted without the project's own setup: offer to trust it.
  if (res.restricted) useLspTrust.getState().need(workspaceId);
  if (view.state.doc.toString() !== text || (deadline && Date.now() > deadline)) return null;
  const change = lineDiff(text, res.text);
  if (!change) return res.formatter;
  // A cursor inside the rewritten block keeps its line and column.
  const head = view.state.selection.main.head;
  let anchor: number | undefined;
  if (head >= change.from && head <= change.to) {
    const rel = text.slice(change.from, head);
    const lineIdx = rel.split("\n").length - 1;
    const col = rel.length - (rel.lastIndexOf("\n") + 1);
    const lines = change.insert.split("\n");
    const idx = Math.min(lineIdx, lines.length - 1);
    const start = lines.slice(0, idx).reduce((n, l) => n + l.length + 1, 0);
    anchor = change.from + start + Math.min(col, lines[idx].length);
  }
  view.dispatch({
    changes: change,
    selection: anchor === undefined ? undefined : { anchor },
    userEvent: "input.format",
  });
  return res.formatter;
}

export interface BridgeOptions {
  workspaceId: string;
  path: string;
  /** Called with an error message when a keyboard-started format fails. */
  onFormatError?: (message: string) => void;
}

export function editorBridge(opts: BridgeOptions): Extension {
  const reveal = (view: EditorView) => {
    const want = useEditor.getState().pendingReveal;
    if (!want || want.path !== opts.path) return;
    useEditor.setState({ pendingReveal: null });
    const at = fromLsp(view.state.doc, want);
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    view.focus();
  };
  const plugin = ViewPlugin.define((view) => {
    const format = async (deadline: number) => {
      await formatView(view, opts.workspaceId, opts.path, deadline);
    };
    editorFormatters.set(opts.path, format);
    // After mount, and whenever a later go to definition targets this file.
    queueMicrotask(() => reveal(view));
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.pendingReveal && s.pendingReveal !== prev.pendingReveal) queueMicrotask(() => reveal(view));
    });
    return {
      destroy() {
        unsub();
        if (editorFormatters.get(opts.path) === format) editorFormatters.delete(opts.path);
      },
    };
  });
  return [
    plugin,
    Prec.high(
      keymap.of([
        {
          key: "Shift-Alt-f",
          run: (view) => {
            formatView(view, opts.workspaceId, opts.path).catch((e) => opts.onFormatError?.(String(e)));
            return true;
          },
        },
      ]),
    ),
  ];
}
