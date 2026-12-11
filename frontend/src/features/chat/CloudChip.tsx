/** JenderalCode Cloud in the composer toolbar (shown when the session uses the
 *  Cloud provider): requests left at a glance; the popover shows the signed-in
 *  email, each active pass with its usage and expiry, and links to plans. */
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Cloud } from "lucide-react";
import { useChat } from "@/stores/chat";
import { useCloud } from "@/stores/cloud";
import { CLOUD_PROVIDER_ID, openCloudSettings, signInToCloud } from "@/lib/cloud";

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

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

  if (!onCloud) return null;

  const active = (account?.passes ?? []).filter((p) => !p.exhausted && p.requests_used < p.requests_total);
  const low = account && account.requests_left <= 10;
  const label = !loaded ? "…" : account ? `${account.requests_left} left` : "signed out";

  return (
    <div className="relative">
      <button
        className={`flex items-center gap-1 rounded-md px-1.5 py-1 font-mono text-[11px] tabular-nums hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
          !account || low ? "text-amber-500" : "text-neutral-500"
        }`}
        title="JenderalCode Cloud: requests left"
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
          <div className="absolute bottom-full right-0 z-40 mb-1 w-72 rounded-md border border-neutral-200 bg-white p-3 text-[12px] shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
            <div className="eyebrow mb-1">JenderalCode Cloud</div>
            {account ? (
              <>
                <div className="truncate font-medium">{account.user.email}</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="font-mono text-[20px] font-semibold tabular-nums">{account.requests_left}</span>
                  <span className="text-neutral-500">requests left</span>
                </div>
                {active.length > 0 ? (
                  <div className="mt-2 space-y-2">
                    {active.map((p) => (
                      <div key={p.id}>
                        <div className="mb-0.5 flex justify-between gap-2 text-[11px] text-neutral-500">
                          <span className="truncate">
                            {p.plan_code === "free-daily" ? "Free today" : p.plan_name}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {p.requests_total - p.requests_used}/{p.requests_total} · {when(p.expires_at)}
                          </span>
                        </div>
                        <div className="h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                          <div
                            className="h-full bg-accent-500"
                            style={{ width: `${(100 * (p.requests_total - p.requests_used)) / p.requests_total}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-neutral-500">No requests left today. Buy a plan or wait for tomorrow's free requests.</p>
                )}
                <button
                  className="mt-3 w-full rounded border border-neutral-200 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  onClick={() => {
                    setOpen(false);
                    openCloudSettings();
                  }}
                >
                  Plans & usage
                </button>
              </>
            ) : (
              <>
                <p className="text-neutral-500">
                  {error ? `Could not reach JenderalCode Cloud: ${error}` : "Not signed in. Sign in with Google to use this model."}
                </p>
                {!error && (
                  <button
                    className="mt-2 w-full rounded border border-neutral-200 py-1 font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    onClick={() => {
                      setOpen(false);
                      void signInToCloud().then((a) => useCloud.getState().set(a)).catch(() => {});
                    }}
                  >
                    Sign in with Google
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
