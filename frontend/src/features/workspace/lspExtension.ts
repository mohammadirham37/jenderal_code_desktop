/** Language-server features for the editor (one instance per open file):
 *  the buffer is synced to the backend (debounced, versioned), completions
 *  merge with the language's own and the snippets, hover shows docs,
 *  diagnostics become squiggles, F12 / Cmd(Ctrl)+click go to definition.
 *  Everything degrades to nothing when no server is available. */
import {
  insertCompletionText,
  pickedCompletion,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { EditorState, type Extension, type Text } from "@codemirror/state";
import { EditorView, ViewPlugin, hoverTooltip, keymap, type ViewUpdate } from "@codemirror/view";
import { api, type LspCompletionItem, type LspDiagnostic, type LspPos } from "@/lib/ipc";
import { renderMarkdown } from "./lspMarkdown";
import { useLspTrust } from "@/stores/lspTrust";

const SYNC_DELAY = 300;

/** Versions grow across editor instances, so a remounted editor's buffer
 *  is never taken for an older one. */
let lastVersion = Date.now();
const nextVersion = () => ++lastVersion;

export function toLsp(doc: Text, pos: number): LspPos {
  const line = doc.lineAt(pos);
  return { line: line.number - 1, character: pos - line.from };
}

export function fromLsp(doc: Text, p: LspPos): number {
  if (p.line + 1 > doc.lines) return doc.length;
  const line = doc.line(p.line + 1);
  return line.from + Math.min(p.character, line.length);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface LspOptions {
  workspaceId: string;
  path: string;
  /** Open another project file at a position (go to definition). */
  openAt: (path: string, pos: LspPos) => void;
}

/** Shared between the plugin and the completion/hover sources. */
class LspSession {
  view: EditorView | null = null;
  version = nextVersion();
  synced = 0;
  available = true;
  ready = false;
  triggers: string[] = [];
  destroyed = false;
  polling = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(readonly opts: LspOptions) {}

  changed() {
    this.version = nextVersion();
    if (!this.available) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SYNC_DELAY);
  }

  /** Send the buffer now if the server does not have the latest one. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(async () => {
      const view = this.view;
      if (!view || this.destroyed || this.synced === this.version) return;
      const version = this.version;
      const text = view.state.doc.toString();
      try {
        const info = await api.editorLspSync(this.opts.workspaceId, this.opts.path, text, version);
        this.synced = Math.max(this.synced, version);
        this.available = info.available;
        // No server until the user trusts the project (editor notice).
        if (info.needs_trust) useLspTrust.getState().need(this.opts.workspaceId);
        if (info.ready) {
          this.ready = true;
          // Whitespace triggers would open the list on every space.
          this.triggers = info.trigger_characters.filter((t) => t.trim() !== "");
        }
        if (info.available && !this.polling) void this.poll();
      } catch {
        this.available = false;
      }
    });
    return this.chain;
  }

  /** Long-poll the file's diagnostics and show them as squiggles. */
  private async poll() {
    this.polling = true;
    let after: number | null = null;
    while (!this.destroyed && this.available) {
      try {
        const r = await api.editorLspDiagnostics(this.opts.workspaceId, this.opts.path, after);
        if (this.destroyed) break;
        if (!r.available) {
          after = null;
          await sleep(3000);
          continue;
        }
        if (!this.ready) {
          // The server finished starting: learn its trigger characters.
          this.synced = 0;
          void this.flush();
        }
        if (after === null || r.seq !== after) this.show(r.items);
        after = r.seq;
      } catch {
        await sleep(5000);
      }
    }
    this.polling = false;
  }

  private show(items: LspDiagnostic[]) {
    const view = this.view;
    if (!view) return;
    const doc = view.state.doc;
    const severity = ["error", "error", "warning", "info", "hint"] as const;
    const list: Diagnostic[] = items.map((d) => {
      const from = fromLsp(doc, d.range.start);
      let to = Math.max(from, fromLsp(doc, d.range.end));
      // Zero-width ranges get one character so they show.
      if (to === from && from < doc.length && doc.sliceString(from, from + 1) !== "\n") to = from + 1;
      const tag = [d.source, d.code].filter(Boolean).join(" ");
      return {
        from,
        to,
        severity: severity[d.severity] ?? "error",
        message: d.message,
        source: tag || undefined,
      };
    });
    view.dispatch(setDiagnostics(view.state, list));
  }

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.view = null;
  }
}

const TYPE_OF_KIND: Record<string, string> = {
  method: "method",
  function: "function",
  constructor: "function",
  field: "property",
  variable: "variable",
  class: "class",
  interface: "interface",
  module: "namespace",
  property: "property",
  unit: "constant",
  value: "constant",
  enum: "enum",
  keyword: "keyword",
  snippet: "snippet",
  color: "constant",
  file: "text",
  reference: "variable",
  folder: "namespace",
  "enum-member": "enum",
  constant: "constant",
  struct: "class",
  event: "property",
  operator: "keyword",
  "type-parameter": "type",
};

interface LspCompletion extends Completion {
  item: LspCompletionItem;
}

function docNode(item: LspCompletionItem): Node | null {
  if (!item.detail && !item.documentation) return null;
  const wrap = document.createElement("div");
  wrap.className = "cm-lsp-doc";
  if (item.detail) {
    const d = document.createElement("div");
    d.className = "cm-lsp-detail";
    d.textContent = item.detail;
    wrap.appendChild(d);
  }
  if (item.documentation) {
    if (item.documentation.kind === "markdown") wrap.appendChild(renderMarkdown(item.documentation.value));
    else {
      const p = document.createElement("div");
      p.className = "cm-lsp-p";
      p.textContent = item.documentation.value;
      wrap.appendChild(p);
    }
  }
  return wrap;
}

function completionSource(s: LspSession): CompletionSource {
  return async (cx: CompletionContext): Promise<CompletionResult | null> => {
    if (!s.available) return null;
    const word = cx.matchBefore(/[\w$]+$/);
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const trigger = word ? undefined : s.triggers.find((t) => before.endsWith(t));
    if (!cx.explicit && !word && !trigger) return null;
    await s.flush();
    if (cx.aborted || !s.available) return null;
    let res;
    try {
      res = await api.editorLspComplete(
        s.opts.workspaceId,
        s.opts.path,
        s.synced,
        toLsp(cx.state.doc, cx.pos),
        trigger ? trigger.slice(-1) : null,
      );
    } catch {
      return null;
    }
    if (!res || cx.aborted || !res.items.length) return null;
    const from = word ? word.from : cx.pos;
    const doc = cx.state.doc;
    // sort_text order becomes a small boost (CodeMirror ranks by match first).
    const ranked = [...res.items].sort((a, b) => (a.sort_text ?? a.label).localeCompare(b.sort_text ?? b.label));
    const rank = new Map(ranked.map((it, i) => [it, i]));
    const n = ranked.length;
    const options: LspCompletion[] = res.items.map((item) => {
      const start = item.replace_from ? fromLsp(doc, item.replace_from) : from;
      // Text between the replaced range's start and the typed word (e.g. a
      // `.`) is not part of what CodeMirror matches against.
      let label = item.filter_text ?? item.label;
      if (start < from) {
        const lead = doc.sliceString(start, from);
        if (label.startsWith(lead)) label = label.slice(lead.length);
      }
      return {
        item,
        label,
        displayLabel: item.label,
        detail: item.detail && item.detail.length <= 60 ? item.detail : undefined,
        type: TYPE_OF_KIND[item.kind ?? ""] ?? "text",
        boost: Math.round(20 - (40 * (rank.get(item) ?? n)) / Math.max(1, n)) + (item.preselect ? 30 : 0),
        info: () => infoFor(s, item),
        apply: (view, completion, applyFrom, applyTo) => applyItem(s, view, completion as LspCompletion, applyFrom, applyTo),
      };
    });
    return {
      from,
      options,
      validFor: res.is_incomplete ? undefined : /^[\w$]*$/,
    };
  };
}

async function resolved(s: LspSession, item: LspCompletionItem): Promise<LspCompletionItem> {
  if (!item.resolve_data) return item;
  const cached = resolvedItems.get(item);
  if (cached) return cached;
  const p = api
    .editorLspResolve(s.opts.workspaceId, s.opts.path, item.resolve_data)
    .then((r) => ({
      ...item,
      detail: r?.detail ?? item.detail,
      documentation: r?.documentation ?? item.documentation,
      additional_edits: r?.additional_edits?.length ? r.additional_edits : item.additional_edits,
    }))
    .catch(() => item);
  resolvedItems.set(item, p);
  return p;
}
const resolvedItems = new WeakMap<LspCompletionItem, Promise<LspCompletionItem>>();

async function infoFor(s: LspSession, item: LspCompletionItem): Promise<Node | null> {
  return docNode(item.documentation || !item.resolve_data ? item : await resolved(s, item));
}

function applyItem(s: LspSession, view: EditorView, completion: LspCompletion, from: number, to: number) {
  const { item } = completion;
  const doc = view.state.doc;
  const start = item.replace_from ? Math.min(fromLsp(doc, item.replace_from), from) : from;
  const end = item.replace_to ? Math.max(to, fromLsp(doc, item.replace_to)) : to;
  if (item.is_snippet) snippet(item.insert_text)(view, completion, start, end);
  else
    view.dispatch({
      ...insertCompletionText(view.state, item.insert_text, start, end),
      annotations: pickedCompletion.of(completion),
    });
  // Auto-imports and similar edits, usually only known after a resolve.
  // They sit before the completion, so their positions still hold.
  void (async () => {
    const full = item.additional_edits?.length ? item : await resolved(s, item);
    const edits = full.additional_edits ?? [];
    if (!edits.length || s.view !== view) return;
    const d = view.state.doc;
    const changes = edits
      .map((e) => ({ from: fromLsp(d, e.range.start), to: fromLsp(d, e.range.end), insert: e.new_text }))
      .filter((c) => c.to <= start);
    if (changes.length) view.dispatch({ changes, userEvent: "input.complete" });
  })();
}

async function definitionAt(s: LspSession, view: EditorView, pos: number): Promise<boolean> {
  if (!s.available) return false;
  await s.flush();
  let locs;
  try {
    locs = await api.editorLspDefinition(s.opts.workspaceId, s.opts.path, s.synced, toLsp(view.state.doc, pos));
  } catch {
    return false;
  }
  const loc = locs[0];
  if (!loc || s.view !== view) return false;
  if (loc.path === s.opts.path) {
    const at = fromLsp(view.state.doc, loc);
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    view.focus();
  } else {
    s.opts.openAt(loc.path, { line: loc.line, character: loc.character });
  }
  return true;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function lspExtension(opts: LspOptions): Extension {
  const s = new LspSession(opts);
  const plugin = ViewPlugin.define((view) => {
    s.view = view;
    void s.flush();
    return {
      update(u: ViewUpdate) {
        if (u.docChanged) s.changed();
      },
      destroy() {
        s.destroy();
      },
    };
  });
  const hover = hoverTooltip(
    async (view, pos) => {
      if (!s.available) return null;
      await s.flush();
      let h;
      try {
        h = await api.editorLspHover(opts.workspaceId, opts.path, s.synced, toLsp(view.state.doc, pos));
      } catch {
        return null;
      }
      if (!h || s.view !== view) return null;
      const doc = view.state.doc;
      const start = h.range ? fromLsp(doc, h.range.start) : pos;
      const end = h.range ? fromLsp(doc, h.range.end) : pos;
      return {
        pos: start,
        end,
        above: true,
        create: () => {
          const dom = document.createElement("div");
          dom.className = "cm-lsp-doc cm-lsp-hover";
          dom.appendChild(renderMarkdown(h.contents));
          return { dom };
        },
      };
    },
    { hoverTime: 350 },
  );
  return [
    plugin,
    EditorState.languageData.of(() => [{ autocomplete: completionSource(s) }]),
    hover,
    lintGutter(),
    keymap.of([{ key: "F12", run: (view) => (void definitionAt(s, view, view.state.selection.main.head), true) }]),
    // Cmd/Ctrl+click goes to the definition (as in VS Code); Alt+click adds
    // a cursor instead.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (e.button !== 0 || !(isMac ? e.metaKey : e.ctrlKey) || !s.available) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        e.preventDefault();
        void definitionAt(s, view, pos);
        return true;
      },
    }),
  ];
}
