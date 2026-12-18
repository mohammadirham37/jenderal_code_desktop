/** Editor tabs: files and diff views. Each project has its own: switching
 *  projects parks the open tabs (unsaved edits included), the expanded
 *  folders and language overrides, and brings back the other project's. */
import { create } from "zustand";
import { api, type LspPos } from "@/lib/ipc";
import { previewKind } from "@/lib/preview";
import { onWorkspaceRemoved, useApp } from "./app";

export interface FileTab {
  kind: "file";
  path: string;
  content: string;
  original: string;
  dirty: boolean;
}

export interface DiffTab {
  kind: "diff";
  /** Stable tab id. */
  key: string;
  title: string;
  /** Unified diff text. */
  diff: string;
}

/** Read-only preview of a document, PDF or image (see `lib/preview.ts`). */
export interface PreviewTab {
  kind: "preview";
  key: string;
  title: string;
  path: string;
  /** Bumped by Reload so the preview reads the file again. */
  rev: number;
}

export type Tab = FileTab | DiffTab | PreviewTab;

interface EditorState {
  tabs: Tab[];
  activeKey: string | null;
  expandedDirs: Set<string>;
  /** Manual per-file language overrides for syntax highlighting. */
  langOverrides: Record<string, string>;
  /** Bumped by every openFile/openDiff, so layouts can reveal the editor
   *  even when the opened tab was already active. */
  revealTick: number;
  /** Where to put the cursor once the file's editor is shown (go to
   *  definition); taken by the editor. */
  pendingReveal: ({ path: string } & LspPos) | null;

  openFile: (path: string) => Promise<void>;
  /** Open a file with the cursor at an LSP position. */
  openFileAt: (path: string, pos: LspPos) => Promise<void>;
  openDiff: (key: string, title: string, diff: string) => Promise<void>;
  reloadPreview: (key: string) => void;
  closeTab: (key: string) => void;
  setActive: (key: string) => void;
  update: (path: string, content: string) => void;
  save: (path: string) => Promise<void>;
  saveActive: () => Promise<void>;
  toggleDir: (path: string) => void;
  refreshFile: (path: string) => Promise<void>;
  setLanguage: (path: string, lang: string) => void;
  activeTab: () => Tab | null;
}

const fileKey = (path: string) => `file:${path}`;

export const useEditor = create<EditorState>((set, get) => ({
  tabs: [],
  activeKey: null,
  expandedDirs: new Set<string>(),
  langOverrides: {},
  revealTick: 0,
  pendingReveal: null,

  openFileAt: async (path, pos) => {
    set({ pendingReveal: { path, ...pos } });
    await get().openFile(path);
  },

  openFile: async (path) => {
    if (previewKind(path)) {
      const key = `preview:${path}`;
      set((s) => ({
        revealTick: s.revealTick + 1,
        activeKey: key,
        tabs: s.tabs.some((t) => t.kind === "preview" && t.key === key)
          ? s.tabs
          : [...s.tabs, { kind: "preview", key, path, title: path.split("/").pop() || path, rev: 0 }],
      }));
      return;
    }
    const key = fileKey(path);
    const existing = get().tabs.find((t) => t.kind === "file" && fileKey(t.path) === key);
    if (existing) {
      set((s) => ({ activeKey: key, revealTick: s.revealTick + 1 }));
      return;
    }
    const ws = currentWorkspace();
    const res = await api.fsRead(path);
    // The project changed while reading: the file belongs to the old one.
    if (currentWorkspace() !== ws) return;
    if (get().tabs.some((t) => t.kind === "file" && t.path === path)) {
      set((s) => ({ activeKey: key, revealTick: s.revealTick + 1 }));
      return;
    }
    set((s) => ({
      revealTick: s.revealTick + 1,
      tabs: [
        ...s.tabs,
        { kind: "file", path, content: res.content, original: res.content, dirty: false },
      ],
      activeKey: key,
    }));
  },

  openDiff: async (key, title, diff) => {
    const existing = get().tabs.find((t) => t.kind === "diff" && t.key === key);
    if (existing) {
      set((s) => ({
        tabs: s.tabs.map((t) => (t.kind === "diff" && t.key === key ? { ...t, diff } : t)),
        activeKey: key,
        revealTick: s.revealTick + 1,
      }));
      return;
    }
    set((s) => ({ tabs: [...s.tabs, { kind: "diff", key, title, diff }], activeKey: key, revealTick: s.revealTick + 1 }));
  },

  reloadPreview: (key) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.kind === "preview" && t.key === key ? { ...t, rev: t.rev + 1 } : t)),
    }));
  },

  closeTab: (key) => {
    const ws = currentWorkspace();
    if (ws && key.startsWith("file:")) void api.editorLspClose(ws, key.slice(5)).catch(() => {});
    set((s) => {
      const tabs = s.tabs.filter((t) => (t.kind === "file" ? fileKey(t.path) : t.key) !== key);
      const activeKey = s.activeKey === key ? null : s.activeKey;
      return { tabs, activeKey: activeKey ?? (tabs.length ? keyOf(tabs[tabs.length - 1]) : null) };
    });
  },

  setActive: (key) => set({ activeKey: key }),

  update: (path, content) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.kind === "file" && t.path === path ? { ...t, content, dirty: content !== t.original } : t,
      ),
    }));
  },

  save: async (path) => {
    if (useApp.getState().settings.editor_format_on_save) await formatBeforeSave(path);
    const tab = get().tabs.find((t) => t.kind === "file" && t.path === path);
    if (!tab || tab.kind !== "file") return;
    const ws = currentWorkspace();
    await api.fsWrite(path, tab.content);
    if (currentWorkspace() !== ws) {
      const p = parked[ws ?? ""];
      if (p) p.tabs = p.tabs.map((t) => (t.kind === "file" && t.path === path ? { ...t, original: tab.content, dirty: t.content !== tab.content } : t));
      return;
    }
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.kind === "file" && t.path === path ? { ...t, original: t.content, dirty: false } : t,
      ),
    }));
  },

  saveActive: async () => {
    const key = get().activeKey;
    if (!key) return;
    const tab = get().tabs.find((t) => keyOf(t) === key);
    if (tab && tab.kind === "file") await get().save(tab.path);
  },

  toggleDir: (path) => {
    set((s) => {
      const next = new Set(s.expandedDirs);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return { expandedDirs: next };
    });
  },

  refreshFile: async (path) => {
    const tab = get().tabs.find((t) => t.kind === "file" && t.path === path);
    if (!tab || tab.kind !== "file") return;
    if (tab.dirty) return; // do not clobber unsaved user edits
    try {
      const ws = currentWorkspace();
      const res = await api.fsRead(path);
      if (currentWorkspace() !== ws) return;
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.kind === "file" && t.path === path
            ? { ...t, content: res.content, original: res.content, dirty: false }
            : t,
        ),
      }));
    } catch {
      // File may have been deleted; leave the tab as-is.
    }
  },

  setLanguage: (path, lang) => {
    set((s) => ({ langOverrides: { ...s.langOverrides, [path]: lang } }));
  },

  activeTab: () => {
    const key = get().activeKey;
    return get().tabs.find((t) => keyOf(t) === key) ?? null;
  },
}));

function keyOf(t: Tab): string {
  return t.kind === "file" ? fileKey(t.path) : t.key;
}

/** Formatters of the mounted editors by path: they format the live view
 *  (keeping the cursor) and give up after `deadline` (ms timestamp). */
export const editorFormatters = new Map<string, (deadline: number) => Promise<void>>();

const FORMAT_ON_SAVE_WAIT = 4000;

/** Format-on-save: through the open editor when there is one, else on the
 *  stored text. Failures and slow formatters never block the save. */
async function formatBeforeSave(path: string) {
  const deadline = Date.now() + FORMAT_ON_SAVE_WAIT;
  const timeout = new Promise<void>((r) => setTimeout(r, FORMAT_ON_SAVE_WAIT + 200));
  const viewFormat = editorFormatters.get(path);
  const work = (async () => {
    if (viewFormat) return viewFormat(deadline);
    const ws = currentWorkspace();
    const tab = useEditor.getState().tabs.find((t) => t.kind === "file" && t.path === path);
    if (!ws || !tab || tab.kind !== "file") return;
    const res = await api.editorFormat(ws, path, tab.content, 2, true);
    const now = useEditor.getState().tabs.find((t) => t.kind === "file" && t.path === path);
    if (Date.now() <= deadline && now?.kind === "file" && now.content === tab.content && res.text !== tab.content) {
      useEditor.getState().update(path, res.text);
    }
  })().catch(() => {});
  await Promise.race([work, timeout]);
}

function currentWorkspace(): string | null {
  return useApp.getState().workspace?.id ?? null;
}

interface ParkedEditor {
  tabs: Tab[];
  activeKey: string | null;
  expandedDirs: Set<string>;
  langOverrides: Record<string, string>;
}

/** Editor state of the projects that are not shown, by workspace id. */
const parked: Record<string, ParkedEditor> = {};

useApp.subscribe((s, prev) => {
  const from = prev.workspace?.id ?? null;
  const to = s.workspace?.id ?? null;
  if (from === to) return;
  const cur = useEditor.getState();
  if (from) {
    parked[from] = {
      tabs: cur.tabs,
      activeKey: cur.activeKey,
      expandedDirs: cur.expandedDirs,
      langOverrides: cur.langOverrides,
    };
  }
  const next = to ? parked[to] : undefined;
  if (to) delete parked[to];
  useEditor.setState({
    tabs: next?.tabs ?? [],
    activeKey: next?.activeKey ?? null,
    expandedDirs: next?.expandedDirs ?? new Set<string>(),
    langOverrides: next?.langOverrides ?? {},
    pendingReveal: null,
  });
});

onWorkspaceRemoved((id) => {
  delete parked[id];
});
