/** File explorer tree with lazy directory loading: create, rename and delete
 *  inline (no `window.prompt`: the webview has no prompt dialog), a context
 *  menu, and items that can be dragged onto the chat composer or a terminal. */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  File as FileIcon,
  FileJson,
  FileCode,
  FileText,
  Folder as FolderIcon,
  RefreshCw,
  FilePlus,
  Eye,
  EyeOff,
  FolderPlus,
  MessageSquarePlus,
  Pencil,
  Trash2,
} from "lucide-react";
import { api, events, type FileEntry } from "@/lib/ipc";
import { useEditor } from "@/stores/editor";
import { useApp } from "@/stores/app";
import { languageOf } from "@/lib/format";
import { IconButton } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { ADD_TO_CHAT_EVENT, beginPathDrag } from "@/lib/pathDrag";
import { t } from "@/lib/i18n";

function iconFor(name: string, isDir: boolean) {
  if (isDir) return <FolderIcon size={13} className="text-accent-600 dark:text-accent-400" />;
  const lang = languageOf(name);
  if (["json"].includes(lang)) return <FileJson size={13} className="text-amber-400" />;
  if (["typescript", "tsx", "javascript", "jsx", "rust", "python"].includes(lang))
    return <FileCode size={13} className="text-sky-400" />;
  if (["markdown", "text"].includes(lang)) return <FileText size={13} className="text-neutral-400" />;
  return <FileIcon size={13} className="text-neutral-400" />;
}

const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** An inline name field: a new file/folder inside `dir`, or a rename of `path`. */
type Draft = { mode: "file" | "folder"; dir: string } | { mode: "rename"; path: string; isDir: boolean };

export function FileExplorer() {
  const root = useApp((s) => s.workspace?.root_path ?? "");
  const showHidden = useApp((s) => s.settings.show_hidden_files);
  const expandedDirs = useEditor((s) => s.expandedDirs);
  const toggleDir = useEditor((s) => s.toggleDir);
  const openFile = useEditor((s) => s.openFile);
  const [tree, setTree] = useState<Record<string, FileEntry[]>>({});
  const [selected, setSelected] = useState<{ path: string; isDir: boolean } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path: string; isDir: boolean; x: number; y: number } | null>(null);

  const loadDir = useCallback(
    async (path: string) => {
      const entries = await api.fsList(path || undefined, showHidden);
      setTree((t) => ({ ...t, [path]: entries }));
    },
    [showHidden],
  );

  const reloadAll = useCallback(() => {
    for (const d of ["", ...Array.from(useEditor.getState().expandedDirs)]) void loadDir(d).catch(() => {});
  }, [loadDir]);

  useEffect(() => {
    if (!root) return;
    setTree({});
    // Reload the root and every expanded folder (e.g. after toggling
    // hidden files), so open folders don't render empty.
    reloadAll();
  }, [root, reloadAll]);

  // Refresh affected directories on fs change events.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unlisten = events.fsChanged(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(reloadAll, 150);
    });
    return () => {
      void unlisten.then((f) => f());
      if (timer) clearTimeout(timer);
    };
  }, [reloadAll]);

  /** Make sure `dir` is expanded and listed. */
  const expand = async (dir: string) => {
    if (dir && !useEditor.getState().expandedDirs.has(dir)) toggleDir(dir);
    await loadDir(dir).catch(() => {});
  };

  /** Folder new items go into: the selected folder, or the selected file's. */
  const targetDir = (from = selected) => (from ? (from.isDir ? from.path : parentOf(from.path)) : "");

  const startCreate = (mode: "file" | "folder", dir = targetDir()) => {
    setError(null);
    setMenu(null);
    void expand(dir);
    setDraft({ mode, dir });
  };

  const commitDraft = async (value: string) => {
    const d = draft;
    setDraft(null);
    const name = value.trim().replace(/^\/+|\/+$/g, "");
    if (!d || !name) return;
    if (name.split("/").some((part) => part === ".." || part === ".")) {
      setError(t("Names cannot contain . or .. segments"));
      return;
    }
    try {
      if (d.mode === "rename") {
        if (name === nameOf(d.path)) return;
        const to = join(parentOf(d.path), name);
        await api.fsRename(d.path, to);
        setSelected({ path: to, isDir: d.isDir });
        await loadDir(parentOf(d.path));
      } else {
        const path = join(d.dir, name);
        await api.fsCreate(path, d.mode === "folder");
        await loadDir(d.dir);
        // Nested names ("a/b.ts") create folders on the way.
        if (name.includes("/")) await loadDir(parentOf(path)).catch(() => {});
        setSelected({ path, isDir: d.mode === "folder" });
        if (d.mode === "file") void openFile(path);
        else await expand(path);
      }
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  const deleteItem = async (item = selected) => {
    setMenu(null);
    if (!item) return;
    const question = item.isDir
      ? t("Delete the folder {path}? This cannot be undone.", { path: item.path })
      : t("Delete the file {path}? This cannot be undone.", { path: item.path });
    if (!(await confirmAction(question))) return;
    try {
      await api.fsDelete(item.path);
      setSelected(null);
      await loadDir(parentOf(item.path));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  const copy = (text: string) => {
    setMenu(null);
    void navigator.clipboard.writeText(text).catch(() => {});
  };

  const absolute = (rel: string) => {
    const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
    return `${root.replace(/[\\/]+$/, "")}${sep}${sep === "\\" ? rel.replace(/\//g, "\\") : rel}`;
  };

  const draftInput = (depth: number, isDir: boolean, initial = "") => (
    <div className="flex items-center gap-1 px-1 py-[2px]" style={{ paddingLeft: depth * 12 + (isDir ? 16 : 18) }}>
      {iconFor(initial || (isDir ? "folder" : "file"), isDir)}
      <NameInput initial={initial} onDone={(v) => void commitDraft(v)} onCancel={() => setDraft(null)} />
    </div>
  );

  const rowClass = (path: string) =>
    `group flex w-full items-center gap-1 rounded px-1 py-[3px] text-left text-xs hover:bg-neutral-200/70 dark:hover:bg-neutral-800/70 ${
      selected?.path === path ? "bg-accent-500/10" : ""
    }`;

  const onContextMenu = (e: React.MouseEvent, path: string, isDir: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setSelected({ path, isDir });
    setMenu({ path, isDir, x: e.clientX, y: e.clientY });
  };

  const renderDir = (path: string, depth: number): React.ReactNode => {
    const entries = tree[path];
    const creating =
      draft && draft.mode !== "rename" && draft.dir === path ? draftInput(depth, draft.mode === "folder") : null;
    if (!entries) return creating;
    return (
      <>
        {creating}
        {entries.map((e) => {
          const key = e.path;
          if (draft?.mode === "rename" && draft.path === key) {
            return (
              <div key={key}>
                {draftInput(depth, e.is_dir, e.name)}
                {e.is_dir && expandedDirs.has(key) && renderDir(key, depth + 1)}
              </div>
            );
          }
          if (e.is_dir) {
            const expanded = expandedDirs.has(key);
            return (
              <div key={key}>
                <button
                  className={rowClass(key)}
                  style={{ paddingLeft: depth * 12 + 4 }}
                  title={key}
                  onPointerDown={(ev) => beginPathDrag(ev, { path: key, isDir: true })}
                  onContextMenu={(ev) => onContextMenu(ev, key, true)}
                  onClick={() => {
                    setSelected({ path: key, isDir: true });
                    toggleDir(key);
                    if (!expanded && !tree[key]) void loadDir(key);
                  }}
                >
                  {expanded ? (
                    <ChevronDown size={12} className="shrink-0 text-neutral-500" />
                  ) : (
                    <ChevronRight size={12} className="shrink-0 text-neutral-500" />
                  )}
                  {iconFor(e.name, true)}
                  <span className={`truncate ${e.name.startsWith(".") ? "opacity-60" : ""}`}>{e.name}</span>
                </button>
                {expanded && renderDir(key, depth + 1)}
              </div>
            );
          }
          return (
            <button
              key={key}
              className={rowClass(key)}
              style={{ paddingLeft: depth * 12 + 18 }}
              title={key}
              onPointerDown={(ev) => beginPathDrag(ev, { path: key, isDir: false })}
              onContextMenu={(ev) => onContextMenu(ev, key, false)}
              onClick={() => {
                setSelected({ path: key, isDir: false });
                void openFile(key);
              }}
            >
              {iconFor(e.name, false)}
              <span className={`truncate ${e.name.startsWith(".") ? "opacity-60" : ""}`}>{e.name}</span>
            </button>
          );
        })}
      </>
    );
  };

  const menuItem = (icon: React.ReactNode, label: string, run: () => void, danger = false) => (
    <button
      onClick={run}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs ${
        danger
          ? "text-red-600 hover:bg-red-500/10 dark:text-red-400"
          : "hover:bg-neutral-100 dark:hover:bg-neutral-800"
      }`}
    >
      {icon} {label}
    </button>
  );

  return (
    <div
      className="flex h-full flex-col"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (draft || !selected || (e.target as HTMLElement).tagName === "INPUT") return;
        if (e.key === "F2" || (e.key === "Enter" && navigator.platform.startsWith("Mac"))) {
          e.preventDefault();
          setDraft({ mode: "rename", path: selected.path, isDir: selected.isDir });
        } else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) {
          e.preventDefault();
          void deleteItem();
        }
      }}
    >
      <div className="flex items-center justify-between border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{t("Explorer")}</span>
        <div className="flex items-center gap-0.5">
          <IconButton
            title={showHidden ? t("Hide hidden files") : t("Show hidden files")}
            aria-pressed={showHidden}
            onClick={() => void useApp.getState().updateSettings({ show_hidden_files: !showHidden })}
            className={`h-6 w-6 ${showHidden ? "text-accent-600 dark:text-accent-400" : ""}`}
          >
            {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
          </IconButton>
          <IconButton title={t("New file")} onClick={() => startCreate("file")} className="h-6 w-6">
            <FilePlus size={12} />
          </IconButton>
          <IconButton title={t("New folder")} onClick={() => startCreate("folder")} className="h-6 w-6">
            <FolderPlus size={12} />
          </IconButton>
          <IconButton
            title={t("Rename selected (F2)")}
            disabled={!selected}
            onClick={() => selected && setDraft({ mode: "rename", path: selected.path, isDir: selected.isDir })}
            className="h-6 w-6"
          >
            <Pencil size={12} />
          </IconButton>
          <IconButton title={t("Delete selected")} disabled={!selected} onClick={() => void deleteItem()} className="h-6 w-6">
            <Trash2 size={12} />
          </IconButton>
          <IconButton title={t("Refresh")} onClick={reloadAll} className="h-6 w-6">
            <RefreshCw size={12} />
          </IconButton>
        </div>
      </div>
      {error && (
        <button
          onClick={() => setError(null)}
          title={t("Dismiss")}
          className="border-b border-red-500/20 bg-red-500/10 px-2 py-1 text-left text-[11px] text-red-600 dark:text-red-400"
        >
          {error}
        </button>
      )}
      <div
        className="flex-1 overflow-y-auto p-1"
        onClick={(e) => e.target === e.currentTarget && setSelected(null)}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setSelected(null);
          setMenu({ path: "", isDir: true, x: e.clientX, y: e.clientY });
        }}
      >
        {root ? renderDir("", 0) : null}
      </div>
      {menu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="animate-rise fixed z-50 w-48 overflow-hidden rounded-[6px] border border-neutral-200 bg-white py-1 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
            style={{
              left: Math.min(menu.x, window.innerWidth - 200),
              top: Math.min(menu.y, window.innerHeight - (menu.path ? 250 : 80)),
            }}
          >
            {menuItem(<FilePlus size={12} />, t("New file"), () =>
              startCreate("file", menu.isDir ? menu.path : parentOf(menu.path)),
            )}
            {menuItem(<FolderPlus size={12} />, t("New folder"), () =>
              startCreate("folder", menu.isDir ? menu.path : parentOf(menu.path)),
            )}
            {menu.path && (
              <>
                <div className="my-1 border-t border-neutral-200 dark:border-neutral-800" />
                {menuItem(<MessageSquarePlus size={12} />, t("Add to chat"), () => {
                  setMenu(null);
                  window.dispatchEvent(
                    new CustomEvent(ADD_TO_CHAT_EVENT, { detail: { path: menu.path, isDir: menu.isDir } }),
                  );
                })}
                {menuItem(<Copy size={12} />, t("Copy path"), () => copy(absolute(menu.path)))}
                {menuItem(<Copy size={12} />, t("Copy relative path"), () => copy(menu.path))}
                <div className="my-1 border-t border-neutral-200 dark:border-neutral-800" />
                {menuItem(<Pencil size={12} />, t("Rename"), () => {
                  setMenu(null);
                  setDraft({ mode: "rename", path: menu.path, isDir: menu.isDir });
                })}
                {menuItem(<Trash2 size={12} />, t("Delete"), () => void deleteItem(menu), true)}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Focused name field: Enter commits, Escape cancels, blur commits. */
function NameInput({
  initial,
  onDone,
  onCancel,
}: {
  initial: string;
  onDone: (value: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // Select the name without its extension, like other editors.
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onDone(ref.current?.value ?? "");
    else onCancel();
  };
  return (
    <input
      ref={ref}
      defaultValue={initial}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
      className="min-w-0 flex-1 rounded-[3px] border border-accent-500 bg-white px-1 py-[1px] font-mono text-xs outline-none dark:bg-neutral-900"
    />
  );
}
