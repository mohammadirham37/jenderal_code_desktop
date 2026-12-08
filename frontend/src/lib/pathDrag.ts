/** Dragging project paths (from the file explorer) onto the chat composer
 *  or a terminal. Pointer-based rather than HTML5 drag and drop: with
 *  Tauri's native file drop enabled, WebView2 (Windows) never delivers
 *  HTML5 drag events, and the explorer must work the same everywhere.
 *
 *  Targets carry `data-path-drop` and listen for `PATH_DROP_EVENT`
 *  (`usePathDrop`); the hovered one gets the `path-drop-over` class. */
import { useEffect, type RefObject } from "react";

export interface DraggedPath {
  /** Relative to the project root, `/`-separated. */
  path: string;
  isDir: boolean;
}

export const PATH_DROP_EVENT = "jcode:path-drop";
/** Window event (detail: `DraggedPath`) for the explorer's "Add to chat". */
export const ADD_TO_CHAT_EVENT = "jcode:add-path-to-chat";
const THRESHOLD = 5;

function targetAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y);
  return (el?.closest("[data-path-drop]") as HTMLElement | null) ?? null;
}

/** Call from `onPointerDown` of a draggable item. A plain click (no
 *  movement past the threshold) is left alone; after a drag the click that
 *  follows the pointer-up is swallowed. */
export function beginPathDrag(e: React.PointerEvent, item: DraggedPath) {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let ghost: HTMLDivElement | null = null;
  let over: HTMLElement | null = null;

  const setOver = (next: HTMLElement | null) => {
    if (next === over) return;
    over?.classList.remove("path-drop-over");
    next?.classList.add("path-drop-over");
    over = next;
  };

  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < THRESHOLD) return;
      ghost = document.createElement("div");
      ghost.className = "path-drag-ghost";
      ghost.textContent = item.isDir ? `${item.path}/` : item.path;
      document.body.appendChild(ghost);
      document.body.classList.add("path-dragging");
    }
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
    setOver(targetAt(ev.clientX, ev.clientY));
  };

  const finish = (ev: PointerEvent | null) => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    if (!ghost) return;
    ghost.remove();
    document.body.classList.remove("path-dragging");
    const target = ev ? targetAt(ev.clientX, ev.clientY) : null;
    setOver(null);
    // The click that ends a drag must not open or toggle the item.
    const swallow = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    target?.dispatchEvent(new CustomEvent<DraggedPath>(PATH_DROP_EVENT, { detail: item }));
  };
  const up = (ev: PointerEvent) => finish(ev);
  const cancel = () => finish(null);
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(null);
  };

  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", key, true);
}

/** Receive paths dropped on `ref` (which must carry `data-path-drop`). */
export function usePathDrop(ref: RefObject<HTMLElement | null>, onDrop: (item: DraggedPath) => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (e: Event) => onDrop((e as CustomEvent<DraggedPath>).detail);
    el.addEventListener(PATH_DROP_EVENT, handler);
    return () => el.removeEventListener(PATH_DROP_EVENT, handler);
  });
}

/** Quote a path for a POSIX shell when it needs it. */
export function shellQuote(path: string): string {
  return /^[\w@%+=:,./~-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}
