/** Read-only previews of documents, spreadsheets, slides, PDFs and images,
 *  rendered in the webview from the file's bytes (`fs_read_bytes`). Nothing
 *  is fetched from the network (the CSP forbids it anyway), macros never run,
 *  and links inside documents do not navigate. Each renderer is loaded only
 *  when a file of its kind is opened. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { api } from "@/lib/ipc";
import { imageMime, previewKind, type PreviewKind } from "@/lib/preview";
import { t } from "@/lib/i18n";

const MAX_SHEET_ROWS = 2000;
const MAX_SHEET_COLS = 100;
const MAX_PDF_PAGES = 300;

const KIND_LABEL: Record<PreviewKind, string> = {
  docx: "Word document",
  sheet: "Spreadsheet",
  pptx: "Presentation",
  pdf: "PDF",
  image: "Image",
};

export function DocumentPreview({ path, rev, onReload }: { path: string; rev: number; onReload: () => void }) {
  const kind = previewKind(path);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setBytes(null);
    setError(null);
    api
      .fsReadBytes(path)
      .then((b) => alive && setBytes(b))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [path, rev]);

  // Links inside documents never navigate (the webview's navigation lock
  // would refuse them too).
  const blockLinks = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("a")) e.preventDefault();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-neutral-200 px-3 text-[12px] text-neutral-500 dark:border-neutral-800">
        <span className="eyebrow">{kind ? t(KIND_LABEL[kind]) : ""}</span>
        <span className="truncate font-mono">{path}</span>
        <span className="ml-auto shrink-0">{t("Read-only preview")}</span>
        <button
          className="rounded p-1 hover:bg-neutral-200 dark:hover:bg-neutral-800"
          title={t("Reload")}
          onClick={onReload}
        >
          <RotateCw size={12} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto bg-neutral-100 dark:bg-neutral-925" onClickCapture={blockLinks}>
        {error ? (
          <Message text={t("Could not open this file: {error}", { error })} error />
        ) : !bytes ? (
          <Loading />
        ) : kind === "image" ? (
          <ImageView bytes={bytes} path={path} />
        ) : kind === "sheet" ? (
          <SheetView bytes={bytes} />
        ) : kind ? (
          <RenderedView kind={kind} bytes={bytes} />
        ) : null}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-[13px] text-neutral-500">
      <Loader2 size={14} className="animate-spin" /> {t("Loading preview…")}
    </div>
  );
}

function Message({ text, error }: { text: string; error?: boolean }) {
  return (
    <div className={`p-6 text-[13px] ${error ? "text-red-500" : "text-neutral-500"}`}>{text}</div>
  );
}

function ImageView({ bytes, path }: { bytes: ArrayBuffer; path: string }) {
  // SVG goes through <img>, where its scripts never run.
  const url = useMemo(() => URL.createObjectURL(new Blob([bytes], { type: imageMime(path) })), [bytes, path]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="dot-grid flex min-h-full items-center justify-center p-6">
      <img src={url} alt={path} className="max-h-full max-w-full object-contain shadow-sm" />
    </div>
  );
}

type Sheet = { name: string; rows: string[][]; truncatedRows: boolean; truncatedCols: boolean };

function SheetView({ bytes }: { bytes: ArrayBuffer }) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let alive = true;
    import("xlsx")
      .then((XLSX) => {
        const wb = XLSX.read(new Uint8Array(bytes), { type: "array", cellFormula: false, cellHTML: false });
        const out: Sheet[] = wb.SheetNames.map((name) => {
          const all = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: true });
          const width = all.reduce((m, r) => Math.max(m, r.length), 0);
          return {
            name,
            rows: all.slice(0, MAX_SHEET_ROWS).map((r) => r.slice(0, MAX_SHEET_COLS).map((c) => String(c ?? ""))),
            truncatedRows: all.length > MAX_SHEET_ROWS,
            truncatedCols: width > MAX_SHEET_COLS,
          };
        });
        if (alive) setSheets(out);
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [bytes]);

  if (error) return <Message text={t("Could not open this file: {error}", { error })} error />;
  if (!sheets) return <Loading />;
  if (!sheets.length) return <Message text={t("This file has no sheets.")} />;
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  const cols = sheet.rows.reduce((m, r) => Math.max(m, r.length), 0);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-neutral-900">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="border-collapse font-mono text-[12px] text-neutral-800 dark:text-neutral-200">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="sticky left-0 z-20 min-w-10 border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-850" />
              {Array.from({ length: cols }, (_, i) => (
                <th
                  key={i}
                  className="min-w-20 border border-neutral-200 bg-neutral-100 px-2 py-0.5 font-normal text-neutral-500 dark:border-neutral-800 dark:bg-neutral-850"
                >
                  {colName(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <td className="sticky left-0 border border-neutral-200 bg-neutral-100 px-2 text-right text-neutral-500 dark:border-neutral-800 dark:bg-neutral-850">
                  {r + 1}
                </td>
                {Array.from({ length: cols }, (_, c) => (
                  <td
                    key={c}
                    className="max-w-80 truncate whitespace-pre border border-neutral-200 px-2 py-0.5 dark:border-neutral-800"
                    title={row[c] || undefined}
                  >
                    {row[c] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {(sheet.truncatedRows || sheet.truncatedCols) && (
          <Message
            text={t("Showing the first {rows} rows and {cols} columns.", {
              rows: String(MAX_SHEET_ROWS),
              cols: String(MAX_SHEET_COLS),
            })}
          />
        )}
      </div>
      {sheets.length > 1 && (
        <div className="flex shrink-0 gap-0.5 overflow-x-auto border-t border-neutral-200 px-2 py-1 dark:border-neutral-800">
          {sheets.map((s, i) => (
            <button
              key={i}
              onClick={() => setActive(i)}
              className={`whitespace-nowrap rounded px-2.5 py-1 text-[12px] ${
                i === active
                  ? "bg-accent-500/15 font-medium text-accent-600 dark:text-accent-400"
                  : "text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** docx / pptx / pdf: the renderer draws into a DOM node it owns. */
function RenderedView({ kind, bytes }: { kind: PreviewKind; bytes: ArrayBuffer }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ busy: boolean; error?: string; note?: string }>({ busy: true });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ctl = { cancelled: false, cleanup: [] as (() => void)[] };
    el.replaceChildren();
    setState({ busy: true });
    const render =
      kind === "docx" ? renderDocx : kind === "pptx" ? renderPptx : renderPdf;
    render(el, bytes, ctl)
      .then((note) => !ctl.cancelled && setState({ busy: false, note: note ?? undefined }))
      .catch((e) => !ctl.cancelled && setState({ busy: false, error: String(e) }));
    return () => {
      ctl.cancelled = true;
      ctl.cleanup.forEach((f) => f());
      el.replaceChildren();
    };
  }, [kind, bytes]);

  return (
    <>
      {state.busy && <Loading />}
      {state.error && <Message text={t("Could not open this file: {error}", { error: state.error })} error />}
      <div ref={host} className={`jc-preview jc-preview-${kind} ${state.error ? "hidden" : ""}`} />
      {state.note && <Message text={state.note} />}
    </>
  );
}

type Ctl = { cancelled: boolean; cleanup: (() => void)[] };

const SYMBOL_BULLETS: Record<string, string> = {
  "\uF0B7": "•",
  "\uF0A7": "▪",
  "\uF0D8": "➢",
  "\uF0FC": "✓",
  "\uF076": "❖",
};

async function renderDocx(el: HTMLElement, bytes: ArrayBuffer, ctl: Ctl): Promise<string | null> {
  const { renderAsync } = await import("docx-preview");
  if (ctl.cancelled) return null;
  await renderAsync(bytes, el, undefined, {
    inWrapper: true,
    breakPages: true,
    ignoreLastRenderedPageBreak: true,
    renderAltChunks: false, // embedded HTML would need an iframe
    renderComments: false,
    useBase64URL: false,
    experimental: false,
  });
  // Word bullets are private-use characters of the Symbol/Wingdings fonts,
  // which other systems lack (they showed as boxes): use Unicode bullets.
  for (const style of el.querySelectorAll("style")) {
    const text = style.textContent ?? "";
    const fixed = text.replace(/[\uF0A7\uF0B7\uF0D8\uF0FC\uF076]/g, (c) => SYMBOL_BULLETS[c] ?? "•");
    if (fixed !== text) style.textContent = fixed;
  }
  return null;
}

async function renderPptx(el: HTMLElement, bytes: ArrayBuffer, ctl: Ctl): Promise<string | null> {
  const { init } = await import("pptx-preview");
  if (ctl.cancelled) return null;
  const width = Math.max(320, Math.min(1280, (el.parentElement?.clientWidth ?? 960) - 48));
  const previewer = init(el, { width, height: Math.round((width * 9) / 16), mode: "list" });
  ctl.cleanup.push(() => {
    try {
      previewer.destroy();
    } catch {
      /* already gone */
    }
  });
  // Slide text reaches the DOM through innerHTML, but pptx-preview takes it
  // from the XML still entity-escaped (a "<" in a slide arrives as "&lt;"),
  // so text from the file cannot become markup.
  await previewer.preview(bytes);
  if (!ctl.cancelled && previewer.slideCount === 0) throw new Error(t("No slides could be read from this file."));
  return null;
}

async function renderPdf(el: HTMLElement, bytes: ArrayBuffer, ctl: Ctl): Promise<string | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = (await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")).default;
  if (ctl.cancelled) return null;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  // pdf.js may transfer (detach) the buffer it gets, so give it a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), useWasm: false, enableXfa: false });
  ctl.cleanup.push(() => void task.destroy());
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
  const avail = Math.max(320, (el.parentElement?.clientWidth ?? 900) - 48);
  const dpr = window.devicePixelRatio || 1;
  for (let i = 1; i <= pages; i++) {
    if (ctl.cancelled) return null;
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(avail, 1100) / base.width;
    const viewport = page.getViewport({ scale: scale * dpr });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
    el.appendChild(canvas);
    await page.render({ canvas, viewport }).promise;
    page.cleanup();
  }
  return doc.numPages > pages
    ? t("Showing the first {n} of {total} pages.", { n: String(pages), total: String(doc.numPages) })
    : null;
}
