/** JenderalCode Cloud AI in the composer toolbar (shown when the session uses the
 *  Cloud provider): requests left at a glance; the popover shows the signed-in
 *  email, each active pass with its usage and expiry, and links to plans. */
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Cloud } from "lucide-react";
import { useChat } from "@/stores/chat";
import { useCloud } from "@/stores/cloud";
import {
  CLOUD_PROVIDER_ID,
  clockTime,
  nextReset,
  openCloudSettings,
  passCount,
  passLeft,
  passTitle,
  passTiming,
  shownPasses,
  signInToCloud,
} from "@/lib/cloud";
import { t } from "@/lib/i18n";

export function CloudChip() {
  const { sessions, activeSessionId, status } = useChat(
    useShallow((s) => ({ sessions: s.sessions, activeSessionId: s.activeSessionId, status: s.status })),
  );
  const { account, loaded, error, refresh } = useCloud();
  const [open, setOpen] = useState(false);
  const session = sessions.find((s) => s.id === activeSessionId);
  const onCloud = session?.provider_id === CLOUD_PROVIDER_ID;

  // Load once, then again whenever a Cloud turn ends (requests were used).
  useEffect(() => {
    if (onCloud && status === "idle") void refresh();
  }, [onCloud, status, refresh]);

  // Each model request of a running turn reports usage (chat://usage): update
  // the count as it happens, at most every 2 s, with a trailing refresh.
  const requests = useChat((s) => s.usage?.requests ?? 0);
  const lastRefresh = useRef(0);
  useEffect(() => {
    if (!onCloud || requests === 0) return;
    const wait = Math.max(0, 2000 - (Date.now() - lastRefresh.current));
    const timer = setTimeout(() => {
      lastRefresh.current = Date.now();
      void useCloud.getState().refresh();
    }, wait);
    return () => clearTimeout(timer);
  }, [onCloud, requests]);

  if (!onCloud) return null;

  const active = shownPasses(account?.passes ?? []);
  const reset = nextReset(account?.passes ?? []);
  const low = account && account.requests_left <= 10;
  const label = !loaded
    ? "…"
    : !account
      ? t("signed out")
      : account.requests_left === 0 && reset
        ? t("0 left · back {time}", { time: clockTime(reset) })
        : t("{n} left", { n: account.requests_left });

  return (
    <div className="relative">
      <button
        className={`flex items-center gap-1 rounded-md px-1.5 py-1 font-mono text-[12px] tabular-nums hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
          !account || low ? "text-amber-500" : "text-neutral-500"
        }`}
        title={t("JenderalCode Cloud AI: requests left")}
        onClick={() => {
          setOpen((o) => !o);
          void refresh();
        }}
      >
        <Cloud size={12} className={account && !low ? "text-accent-600 dark:text-accent-400" : ""} />
        {label}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute bottom-full right-0 z-40 mb-1 w-72 rounded-md border border-neutral-200 bg-white p-3 text-[13px] shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
            <div className="eyebrow mb-1">JenderalCode Cloud AI</div>
            {account ? (
              <>
                <div className="truncate font-medium">{account.user.email}</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="font-mono text-[22px] font-semibold tabular-nums">{account.requests_left}</span>
                  <span className="text-neutral-500">{t("requests left")}</span>
                </div>
                {active.length > 0 ? (
                  <div className="mt-2 space-y-2">
                    {active.map((p) => (
                      <div key={p.id}>
                        <div className="mb-1 flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="min-w-0 truncate text-neutral-600 dark:text-neutral-300">
                            {passTitle(p)}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums text-neutral-500">{passCount(p)}</span>
                        </div>
                        <div className="h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                          <div
                            className="h-full bg-accent-500"
                            style={{ width: `${(100 * passLeft(p)) / p.requests_total}%` }}
                          />
                        </div>
                        {passTiming(p) && (
                          <div className="mt-1 font-mono text-[12px] tabular-nums text-neutral-500">{passTiming(p)}</div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-neutral-500">{t("No requests left. Buy a plan, or wait for the free requests to come back.")}</p>
                )}
                <button
                  className="mt-3 w-full rounded border border-neutral-200 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  onClick={() => {
                    setOpen(false);
                    openCloudSettings();
                  }}
                >
                  {t("Plans & usage")}
                </button>
              </>
            ) : (
              <>
                <p className="text-neutral-500">
                  {error ? t("Could not reach JenderalCode Cloud AI: {error}", { error }) : t("Not signed in. Sign in with Google to use this model.")}
                </p>
                {!error && (
                  <button
                    className="mt-2 w-full rounded border border-neutral-200 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    onClick={() => {
                      setOpen(false);
                      void signInToCloud().then((a) => useCloud.getState().set(a)).catch(() => {});
                    }}
                  >
                    {t("Sign in with Google")}
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
