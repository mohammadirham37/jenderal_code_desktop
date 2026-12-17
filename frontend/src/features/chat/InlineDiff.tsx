/** Compact inline diff under a file-changing tool run (fs_write, fs_edit,
 *  fs_multi_edit, apply_patch): added lines tinted green with `+`, removed
 *  lines red with `−`, old/new line numbers in the gutter. Long diffs show
 *  their first changed lines until expanded. */
import { memo, useMemo, useState } from "react";
import { ChevronDown, Maximize2 } from "lucide-react";
import type { ToolRunRecord } from "@/lib/ipc";
import { parseUnifiedDiff, type DiffFile, type DiffLine } from "@/lib/format";
import { t } from "@/lib/i18n";

/** Changed lines shown before "Show all". */
const COLLAPSED_CHANGES = 14;

type Row =
  | { t: "file"; file: DiffFile }
  | { t: "sep"; text: string }
  | { t: "line"; line: DiffLine };

/** The run's stored diff, or for older `fs_edit`/`fs_multi_edit` runs
 *  without one, a diff built from the arguments (no line numbers). */
export function runDiffFiles(run: ToolRunRecord): DiffFile[] {
  if (run.status !== "success") return [];
  if (run.diff) return parseUnifiedDiff(run.diff);
  const path = typeof run.args?.path === "string" ? run.args.path : "";
  const edits =
    run.tool_name === "fs_edit"
      ? [run.args]
      : run.tool_name === "fs_multi_edit" && Array.isArray(run.args?.edits)
        ? (run.args.edits as Record<string, unknown>[])
        : [];
  const file: DiffFile = { path, hunks: [], additions: 0, deletions: 0 };
  for (const e of edits) {
    if (typeof e?.old_string !== "string" || typeof e?.new_string !== "string") continue;
    const lines: DiffLine[] = [];
    for (const text of splitLines(e.old_string)) lines.push({ kind: "del", text });
    for (const text of splitLines(e.new_string)) lines.push({ kind: "add", text });
    file.deletions += lines.filter((l) => l.kind === "del").length;
    file.additions += lines.filter((l) => l.kind === "add").length;
    file.hunks.push({ header: "", lines });
  }
  return file.hunks.length ? [file] : [];
}

function splitLines(s: string): string[] {
  if (!s) return [];
  const lines = s.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Text after the second `@@` (git's function context), if any. */
function hunkContext(header: string): string {
  const m = /^@@[^@]*@@\s?(.*)$/.exec(header);
  return m ? m[1] : "";
}

function toRows(files: DiffFile[]): Row[] {
  const rows: Row[] = [];
  for (const file of files) {
    rows.push({ t: "file", file });
    file.hunks.forEach((h, i) => {
      if (i > 0) rows.push({ t: "sep", text: hunkContext(h.header) });
      for (const line of h.lines) rows.push({ t: "line", line });
    });
  }
  return rows;
}

export const InlineDiff = memo(
  function InlineDiff({
    run,
    onOpenDiff,
  }: {
    run: ToolRunRecord;
    onOpenDiff?: (key: string, title: string, diff: string) => void;
  }) {
    const files = useMemo(() => runDiffFiles(run), [run]);
    const rows = useMemo(() => toRows(files), [files]);
    const [all, setAll] = useState(false);
    const layout = useMemo(() => {
      // Collapsed: everything up to (and including) the Nth changed line.
      let cut = rows.length;
      let changed = 0;
      let lineCount = 0;
      let maxNo = 0;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.t !== "line") continue;
        lineCount++;
        maxNo = Math.max(maxNo, r.line.oldNo ?? 0, r.line.newNo ?? 0);
        if (cut === rows.length && (r.line.kind === "add" || r.line.kind === "del") && ++changed >= COLLAPSED_CHANGES) {
          cut = i + 1;
        }
      }
      const hidden = rows.slice(cut).some((r) => r.t === "line");
      return { cut, hidden, lineCount, maxNo };
    }, [rows]);
    if (!files.length) return null;

    const { cut, hidden, lineCount, maxNo } = layout;
    const shown = all || !hidden ? rows : rows.slice(0, cut);
    const numbered = maxNo > 0;
    const gutter = numbered ? `${String(maxNo).length + 1}ch` : "0";

    // One section per file: its header stays put, its lines scroll
    // sideways.
    const sections: { file: DiffFile; rows: Row[] }[] = [];
    for (const r of shown) {
      if (r.t === "file") sections.push({ file: r.file, rows: [] });
      else sections[sections.length - 1]?.rows.push(r);
    }

    return (
      <div className="border-t border-neutral-200 dark:border-neutral-800">
        <div className={all ? "max-h-[480px] overflow-y-auto" : ""}>
          {sections.map((s, si) => (
            <div key={si}>
              <div className="flex items-center gap-2 bg-neutral-50 px-2.5 py-1 font-mono text-[12px] dark:bg-neutral-925">
                <span className="min-w-0 truncate text-neutral-700 dark:text-neutral-300">{s.file.path || t("(file)")}</span>
                {s.file.binary && <span className="text-neutral-500">{t("binary")}</span>}
                <span className="shrink-0 text-emerald-700 dark:text-emerald-400">+{s.file.additions}</span>
                <span className="shrink-0 text-red-700 dark:text-red-400">−{s.file.deletions}</span>
                {si === 0 && run.diff && onOpenDiff && (
                  <button
                    title={t("Open in diff view")}
                    className="ml-auto shrink-0 rounded-[3px] p-0.5 text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                    onClick={() => onOpenDiff(`run:${run.id}`, files.length === 1 ? s.file.path : t("Patch"), run.diff!)}
                  >
                    <Maximize2 size={11} />
                  </button>
                )}
              </div>
              {s.rows.length > 0 && (
                <div className="overflow-x-auto font-mono text-[12.5px] leading-[1.5]">
                  <div className="w-max min-w-full">
                    {s.rows.map((r, i) =>
                      r.t === "sep" ? (
                        <div key={i} className="flex bg-neutral-100/70 text-neutral-400 dark:bg-neutral-850/60 dark:text-neutral-500">
                          {numbered && (
                            <span
                              className="shrink-0 select-none pr-1 text-right"
                              style={{ width: `calc(${gutter} * 2 + 1rem)` }}
                            >
                              ⋯
                            </span>
                          )}
                          <span className="px-1.5">{r.text || (numbered ? "" : "⋯")}</span>
                        </div>
                      ) : r.t === "line" ? (
                        <Line key={i} line={r.line} numbered={numbered} gutter={gutter} />
                      ) : null,
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        {hidden && (
          <button
            onClick={() => setAll(!all)}
            className="flex w-full items-center gap-1 border-t border-neutral-200 px-2.5 py-1 text-left text-[12px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:border-neutral-800 dark:hover:bg-neutral-800/50 dark:hover:text-neutral-200"
          >
            <ChevronDown size={11} className={all ? "rotate-180" : ""} />
            {all ? t("Show less") : t("Show all ({n} lines)", { n: lineCount })}
          </button>
        )}
      </div>
    );
  },
  // `onOpenDiff` is left out: callers pass a fresh arrow around a stable
  // store action.
  (a, b) =>
    a.run.id === b.run.id &&
    a.run.status === b.run.status &&
    a.run.diff === b.run.diff &&
    a.run.args === b.run.args,
);

function Line({ line, numbered, gutter }: { line: DiffLine; numbered: boolean; gutter: string }) {
  if (line.kind === "meta") {
    return <div className="px-2.5 italic text-neutral-400 dark:text-neutral-500">{line.text.replace(/^\\\s?/, "")}</div>;
  }
  const add = line.kind === "add";
  const del = line.kind === "del";
  return (
    <div className={`flex ${add ? "bg-emerald-500/[0.11]" : del ? "bg-red-500/[0.11]" : ""}`}>
      {numbered && (
        <>
          <span
            className={`shrink-0 select-none pr-1 text-right ${del ? "text-red-700/70 dark:text-red-400/70" : "text-neutral-400 dark:text-neutral-600"}`}
            style={{ width: gutter }}
          >
            {line.oldNo ?? ""}
          </span>
          <span
            className={`shrink-0 select-none pr-1 text-right ${add ? "text-emerald-700/70 dark:text-emerald-400/70" : "text-neutral-400 dark:text-neutral-600"}`}
            style={{ width: gutter }}
          >
            {line.newNo ?? ""}
          </span>
        </>
      )}
      <span
        className={`w-4 shrink-0 select-none text-center ${
          add ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : del ? "bg-red-500/15 text-red-700 dark:text-red-400" : ""
        }`}
      >
        {add ? "+" : del ? "−" : ""}
      </span>
      <span
        className={`whitespace-pre pl-1.5 pr-3 ${
          add
            ? "text-emerald-900 dark:text-emerald-200"
            : del
              ? "text-red-900 dark:text-red-200"
              : "text-neutral-700 dark:text-neutral-400"
        }`}
      >
        {line.text || " "}
      </span>
    </div>
  );
}
