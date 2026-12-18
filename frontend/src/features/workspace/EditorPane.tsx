/** Center pane: editor tabs (CodeMirror) + diff tabs. */
import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { sql } from "@codemirror/lang-sql";
import { php } from "@codemirror/lang-php";
import { xml } from "@codemirror/lang-xml";
import { StreamLanguage } from "@codemirror/language";
import { yaml as yamlMode } from "@codemirror/legacy-modes/mode/yaml";
import { toml as tomlMode } from "@codemirror/legacy-modes/mode/toml";
import { shell as shellMode } from "@codemirror/legacy-modes/mode/shell";
import { dockerFile as dockerMode } from "@codemirror/legacy-modes/mode/dockerfile";
import { ruby as rubyMode } from "@codemirror/legacy-modes/mode/ruby";
import { dart as dartMode, kotlin as kotlinMode, csharp as csharpMode, scala as scalaMode } from "@codemirror/legacy-modes/mode/clike";
import { swift as swiftMode } from "@codemirror/legacy-modes/mode/swift";
import { lua as luaMode } from "@codemirror/legacy-modes/mode/lua";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { ChevronDown, X, Circle, AlignLeft, Loader2, ShieldAlert } from "lucide-react";
import { useEditor, type Tab } from "@/stores/editor";
import { useApp } from "@/stores/app";
import { useLspTrust } from "@/stores/lspTrust";
import { languageOf } from "@/lib/format";
import { DiffView } from "@/features/diff/DiffView";
import { DocumentPreview } from "./DocumentPreview";
import { Button, EmptyState } from "@/components/ui";
import { snippetExtension } from "./snippets";
import { lspExtension } from "./lspExtension";
import { editorBridge, formatView } from "./editorBridge";
import { t } from "@/lib/i18n";

function keyOf(t: Tab): string {
  return t.kind === "file" ? `file:${t.path}` : t.key;
}

/** Languages the editor can highlight. Keys mirror `languageOf()` plus the
 *  manual picker below. */
const LANGUAGES: string[] = [
  "typescript", "tsx", "javascript", "jsx", "rust", "python", "json",
  "markdown", "html", "css", "scss", "xml", "go", "java", "cpp", "c",
  "sql", "php", "ruby", "yaml", "toml", "bash", "dockerfile", "dart", "kotlin",
  "swift", "csharp", "scala", "lua", "text",
];

function langExtension(lang: string): import("@codemirror/state").Extension[] {
  switch (lang) {
    case "typescript":
    case "tsx":
    case "javascript":
    case "jsx":
      return [
        javascript({
          typescript: lang === "typescript" || lang === "tsx",
          jsx: lang === "jsx" || lang === "tsx",
        }),
      ];
    case "rust":
      return [rust()];
    case "python":
      return [python()];
    case "json":
      return [json()];
    case "markdown":
      return [markdown()];
    case "html":
      return [html()];
    case "css":
    case "scss":
      return [css()];
    case "xml":
      return [xml()];
    case "go":
      return [go()];
    case "java":
      return [java()];
    case "cpp":
    case "c":
      return [cpp()];
    case "sql":
      return [sql()];
    case "php":
      return [php()];
    case "ruby":
      return [StreamLanguage.define(rubyMode)];
    case "yaml":
      return [StreamLanguage.define(yamlMode)];
    case "toml":
      return [StreamLanguage.define(tomlMode)];
    case "bash":
      return [StreamLanguage.define(shellMode)];
    case "dockerfile":
      return [StreamLanguage.define(dockerMode)];
    case "dart":
      return [StreamLanguage.define(dartMode)];
    case "kotlin":
      return [StreamLanguage.define(kotlinMode)];
    case "swift":
      return [StreamLanguage.define(swiftMode)];
    case "csharp":
      return [StreamLanguage.define(csharpMode)];
    case "scala":
      return [StreamLanguage.define(scalaMode)];
    case "lua":
      return [StreamLanguage.define(luaMode)];
    default:
      return [];
  }
}

/** Tauri errors arrive as plain strings; keep the first line. */
function cleanError(e: string): string {
  return e.replace(/^Error:\s*/, "").split("\n")[0];
}

export function EditorPane() {
  const { tabs, activeKey, setActive, closeTab, update, langOverrides, setLanguage, reloadPreview } = useEditor();
  const workspaceId = useApp((s) => s.workspace?.id ?? "");
  const fontSize = useApp((s) => s.settings.editor_font_size);
  const theme = useApp((s) => s.settings.theme);
  const wordWrap = useApp((s) => s.settings.editor_word_wrap);
  const editorLsp = useApp((s) => s.settings.editor_lsp);
  // Restart the language features when the trusted projects change.
  const trustedKey = useApp((s) => s.settings.lsp_trusted_projects.join("\n"));
  const trustNeeded = useLspTrust((s) => !!s.needed[workspaceId] && !s.dismissed[workspaceId]);
  const [trusting, setTrusting] = useState(false);
  const openFileAt = useEditor((s) => s.openFileAt);
  const [langMenu, setLangMenu] = useState(false);
  const active = useMemo(() => tabs.find((t) => keyOf(t) === activeKey) ?? null, [tabs, activeKey]);
  const activeLang =
    active?.kind === "file" ? (langOverrides[active.path] ?? languageOf(active.path)) : null;
  const activePath = active?.kind === "file" ? active.path : null;
  const viewRef = useRef<EditorView | null>(null);
  const [formatting, setFormatting] = useState(false);
  const [formatNote, setFormatNote] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    if (!formatNote) return;
    const t = setTimeout(() => setFormatNote(null), formatNote.error ? 5000 : 2000);
    return () => clearTimeout(t);
  }, [formatNote]);

  // Per-file extensions: language-server features and the format/reveal
  // bridge. Kept apart from the others so a font or wrap change does not
  // restart them.
  const fileExtensions = useMemo(() => {
    if (!activePath || !workspaceId) return [];
    const bridge = editorBridge({
      workspaceId,
      path: activePath,
      onFormatError: (text) => setFormatNote({ text: cleanError(text), error: true }),
    });
    if (!editorLsp) return [bridge];
    return [bridge, lspExtension({ workspaceId, path: activePath, openAt: (p, pos) => void openFileAt(p, pos) })];
  }, [workspaceId, activePath, editorLsp, openFileAt, trustedKey]);

  const trustProject = async () => {
    setTrusting(true);
    try {
      await useLspTrust.getState().trust(workspaceId);
    } catch (e) {
      setFormatNote({ text: cleanError(String(e)), error: true });
    } finally {
      setTrusting(false);
    }
  };

  const runFormat = async () => {
    const view = viewRef.current;
    if (!view || !activePath || formatting) return;
    setFormatting(true);
    try {
      const by = await formatView(view, workspaceId, activePath);
      if (by) setFormatNote({ text: t("Formatted ({by})", { by }), error: false });
    } catch (e) {
      setFormatNote({ text: cleanError(String(e)), error: true });
    } finally {
      setFormatting(false);
      view.focus();
    }
  };

  // Height-constrained editor: the scroller MUST opt into overflow explicitly
  // (CodeMirror 6 default styles don't scroll a fixed-height editor).
  const viewTheme = useMemo(
    () =>
      EditorView.theme({
        "&": { fontSize: `${fontSize}px`, height: "100%" },
        ".cm-scroller": {
          fontFamily: "var(--font-mono)",
          height: "100%",
          overflow: "auto",
        },
      }),
    [fontSize],
  );

  const extensions = useMemo(
    () => [
      ...(activeLang ? [...langExtension(activeLang), snippetExtension(activeLang)] : []),
      viewTheme,
      ...(wordWrap ? [EditorView.lineWrapping] : []),
      ...fileExtensions,
    ],
    [activeLang, viewTheme, wordWrap, fileExtensions],
  );

  const closeLabel = t("Close");

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Tab bar + language picker */}
      <div className="flex h-9 shrink-0 items-stretch border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
          {tabs.map((t) => {
            const isActive = keyOf(t) === activeKey;
            const title = t.kind === "file" ? t.path.split("/").pop()! : t.title;
            return (
              <div
                key={keyOf(t)}
                onClick={() => setActive(keyOf(t))}
                className={`group flex cursor-pointer items-center gap-1.5 border-r border-neutral-200 px-3 text-xs dark:border-neutral-800 ${
                  isActive
                    ? "border-b-2 border-b-accent-500 bg-neutral-100 dark:bg-neutral-900"
                    : "hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40"
                }`}
              >
                {t.kind === "file" && t.dirty && <Circle size={7} className="fill-amber-400 text-amber-400" />}
                <span className={isActive ? "font-medium" : "text-neutral-500"}>{title}</span>
                {t.kind === "diff" && (
                  <span className="rounded bg-accent-500/15 px-1 text-[11px] font-semibold text-accent-500">
                    DIFF
                  </span>
                )}
                <button
                  className="ml-1 rounded p-0.5 text-neutral-500 opacity-0 hover:bg-neutral-300/70 group-hover:opacity-100 dark:hover:bg-neutral-700"
                  title={closeLabel}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(keyOf(t));
                  }}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
        {active?.kind === "file" && (
          <div className="relative flex shrink-0 items-center gap-0.5 border-l border-neutral-200 pl-1 pr-2 dark:border-neutral-800">
            {formatNote && (
              <span
                title={formatNote.text}
                className={`max-w-56 truncate px-1 font-mono text-[12px] ${
                  formatNote.error ? "text-red-500" : "text-neutral-500"
                }`}
              >
                {formatNote.text}
              </span>
            )}
            <button
              title={t("Format document (Shift+Alt+F)")}
              onClick={() => void runFormat()}
              disabled={formatting}
              className="flex items-center rounded p-1 text-neutral-500 hover:bg-neutral-100 disabled:opacity-60 dark:hover:bg-neutral-800"
            >
              {formatting ? <Loader2 size={13} className="animate-spin" /> : <AlignLeft size={13} />}
            </button>
            <button
              title={t("Editor language (detected from the file extension; change it if needed)")}
              onClick={() => setLangMenu(!langMenu)}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[12px] font-medium uppercase tracking-wide text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              {activeLang}
              <ChevronDown size={10} />
            </button>
            {langMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setLangMenu(false)} />
                <div className="absolute right-1 top-8 z-40 max-h-72 w-40 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
                  {LANGUAGES.map((l) => (
                    <button
                      key={l}
                      onClick={() => {
                        if (active.kind === "file") setLanguage(active.path, l);
                        setLangMenu(false);
                      }}
                      className={`flex w-full px-3 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
                        l === activeLang ? "text-accent-600 dark:text-accent-400" : ""
                      }`}
                    >
                      {l === "text" ? t("Plain Text") : l}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Code intelligence runs the project's own tooling: ask once per
          project, without blocking the editor. */}
      {trustNeeded && active?.kind === "file" && (
        <div className="flex shrink-0 items-center gap-2 border-b border-neutral-200 bg-amber-50/60 px-3 py-1.5 text-[13px] dark:border-neutral-800 dark:bg-amber-500/5">
          <ShieldAlert size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 flex-1 text-neutral-700 dark:text-neutral-300">
            {t(
              "Code intelligence and formatting run this project's own tooling (build scripts, npm packages, formatter config). Trust the project only if you trust its code.",
            )}
          </span>
          <Button size="sm" variant="primary" disabled={trusting} onClick={() => void trustProject()}>
            {trusting && <Loader2 size={11} className="animate-spin" />}
            {t("Trust project")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => useLspTrust.getState().dismiss(workspaceId)}>
            {t("Not now")}
          </Button>
        </div>
      )}

      {/* Content — absolutely positioned so the editor box has a guaranteed
          definite height (percentage-height chains proved fragile) and the
          scroller can actually scroll. */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!active && (
          <EmptyState
            title={t("No file open")}
            hint={t("Select a file in the explorer, or ask the agent to read one.")}
          />
        )}
        {active?.kind === "file" && (
          <div className="absolute inset-0 overflow-hidden">
            <CodeMirror
              key={`${workspaceId}:${active.path}`}
              value={active.content}
              height="100%"
              className="h-full w-full"
              theme={theme === "dark" ? oneDark : "light"}
              extensions={extensions}
              basicSetup={{
                foldGutter: true,
                highlightActiveLine: true,
                autocompletion: true,
                bracketMatching: true,
                closeBrackets: true,
              }}
              onChange={(value) => update(active.path, value)}
              onCreateEditor={(view) => {
                viewRef.current = view;
              }}
            />
          </div>
        )}
        {active?.kind === "diff" && (
          <div className="absolute inset-0">
            <DiffView diff={active.diff} title={active.title} />
          </div>
        )}
        {active?.kind === "preview" && (
          <div className="absolute inset-0">
            <DocumentPreview
              key={`${workspaceId}:${active.path}`}
              path={active.path}
              rev={active.rev}
              onReload={() => reloadPreview(active.key)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
