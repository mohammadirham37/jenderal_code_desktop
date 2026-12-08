/** Shows a registry-owned xterm; refits when the host resizes or becomes
 *  visible, and focuses it when it becomes the active tab. */
import { useEffect, useRef } from "react";
import { useApp } from "@/stores/app";
import { useCenterTabs } from "@/stores/centerTabs";
import { shellQuote, usePathDrop } from "@/lib/pathDrag";
import { attachXterm, fitXterm, focusXterm, pasteXterm } from "./xtermRegistry";

export function XtermView({ terminalId, active }: { terminalId: string; active: boolean }) {
  const fontSize = useApp((s) => s.settings.terminal_font_size);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    attachXterm(terminalId, host, fontSize);
    const ro = new ResizeObserver(() => fitXterm(terminalId));
    ro.observe(host);
    return () => ro.disconnect();
  }, [terminalId, fontSize]);

  // A path dragged from the explorer is typed in: relative for agent CLIs
  // (they run in the project root), absolute for shells, which may cd away.
  usePathDrop(hostRef, ({ path, isDir }) => {
    const agent = useCenterTabs.getState().tabs.some((t) => t.id === terminalId && t.command);
    const root = useApp.getState().workspace?.root_path ?? "";
    const windows = root.includes("\\") && !root.includes("/");
    let text = agent || !root ? path : `${root.replace(/[\\/]+$/, "")}/${path}`;
    if (windows && !agent) text = text.replace(/\//g, "\\");
    if (isDir) text += windows && !agent ? "\\" : "/";
    const typed = windows ? (/\s/.test(text) ? `"${text}"` : text) : shellQuote(text);
    pasteXterm(terminalId, `${typed} `);
    focusXterm(terminalId);
  });

  useEffect(() => {
    if (!active) return;
    fitXterm(terminalId);
    focusXterm(terminalId);
  }, [active, terminalId]);

  return (
    <div
      ref={hostRef}
      data-path-drop=""
      className="terminal-host absolute inset-0"
      style={{ display: active ? "block" : "none" }}
    />
  );
}
