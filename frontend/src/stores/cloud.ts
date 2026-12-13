/** JenderalCode Cloud AI account as last fetched (requests left, passes, email),
 *  shared by the chat chip, Provider Center and Settings. */
import { create } from "zustand";
import { api, type CloudAccount } from "@/lib/ipc";

interface CloudState {
  account: CloudAccount | null;
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  set: (account: CloudAccount | null) => void;
}

let inflight: Promise<void> | null = null;
let resetTimer: ReturnType<typeof setTimeout> | null = null;

/** Refresh again right after the earliest 5-hour window refills, so the
 *  badge and chip show the new count without a click. */
function scheduleResetRefresh(account: CloudAccount | null) {
  if (resetTimer) clearTimeout(resetTimer);
  resetTimer = null;
  const next = (account?.passes ?? [])
    .map((p) => (p.window_resets_at ? Date.parse(p.window_resets_at) : NaN))
    .filter((t) => Number.isFinite(t) && t > Date.now())
    .sort((a, b) => a - b)[0];
  if (next === undefined) return;
  // setTimeout caps at ~24.8 days; windows are hours long, so cap at 6 h
  const delay = Math.min(next - Date.now() + 3000, 6 * 3600_000);
  resetTimer = setTimeout(() => void useCloud.getState().refresh(), delay);
}

export const useCloud = create<CloudState>((set) => ({
  account: null,
  loaded: false,
  error: null,
  refresh: () => {
    inflight ??= api
      .cloudAccount()
      .then((account) => {
        set({ account, loaded: true, error: null });
        scheduleResetRefresh(account);
      })
      .catch((e) => {
        if (String(e).startsWith("unauthorized")) set({ account: null, loaded: true, error: null });
        else set({ loaded: true, error: String(e) });
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  },
  set: (account) => {
    set({ account, loaded: true, error: null });
    scheduleResetRefresh(account);
  },
}));

// Coming back to the app (after sleep or another window) may cross a reset.
let lastFocusRefresh = 0;
function refreshOnReturn() {
  if (document.visibilityState !== "visible" || !useCloud.getState().account) return;
  if (Date.now() - lastFocusRefresh < 30_000) return;
  lastFocusRefresh = Date.now();
  void useCloud.getState().refresh();
}
window.addEventListener("focus", refreshOnReturn);
document.addEventListener("visibilitychange", refreshOnReturn);
