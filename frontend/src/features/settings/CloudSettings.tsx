/** JenderalCode Cloud: Google sign-in, requests left, plans and QRIS
 *  payment (docs/CLOUD_API.md). Everything goes through the backend's
 *  `cloud_*` commands; the QR is rendered locally from the order's QRIS. */
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, LogOut, QrCode, RefreshCw, X } from "lucide-react";
import { api, type CloudAccount, type CloudOrder, type CloudPlan } from "@/lib/ipc";
import { useProviders } from "@/stores/providers";
import { Button, Spinner } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";

const rupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "—";

const isSignedOut = (e: unknown) => String(e).startsWith("unauthorized");

export function CloudSettings() {
  const [account, setAccount] = useState<CloudAccount | null>(null);
  const [plans, setPlans] = useState<CloudPlan[]>([]);
  const [orders, setOrders] = useState<CloudOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<CloudOrder | null>(null);
  const [buying, setBuying] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const acc = await api.cloudAccount();
      setAccount(acc);
      if (acc) {
        const [p, o] = await Promise.all([api.cloudPlans(), api.cloudOrders().catch(() => [])]);
        setPlans(p);
        setOrders(o);
      }
      setError(null);
    } catch (e) {
      if (isSignedOut(e)) setAccount(null);
      else setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      setAccount(await api.cloudSignIn());
      // The provider was added or re-enabled: show it in the model pickers.
      void useProviders.getState().load();
      await refresh();
    } catch (e) {
      if (String(e) !== "cancelled") setError(String(e));
    } finally {
      setSigningIn(false);
    }
  };

  const signOut = async () => {
    if (!(await confirmAction("Sign out of JenderalCode Cloud on this computer?"))) return;
    await api.cloudSignOut().catch(() => {});
    setAccount(null);
    setOrders([]);
    void useProviders.getState().load();
  };

  const buy = async (plan: CloudPlan) => {
    setBuying(plan.code);
    setError(null);
    try {
      setOrder(await api.cloudCreateOrder(plan.code));
    } catch (e) {
      setError(String(e));
    } finally {
      setBuying(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-[12px] text-neutral-500">
        <Spinner /> Loading…
      </div>
    );
  }

  if (!account) {
    return (
      <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
        <p className="mb-3 text-[13px] text-neutral-600 dark:text-neutral-400">
          Use JenderalCode's own model without your own API key: sign in with your Google account, get free requests
          every day, buy a plan with QRIS when you need more, and pick{" "}
          <span className="font-mono">JenderalCode Cloud</span> in the model menu.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="primary" onClick={() => void signIn()} disabled={signingIn}>
            {signingIn ? <Spinner /> : <GoogleMark />} Sign in with Google
          </Button>
          {signingIn && (
            <>
              <span className="text-[12px] text-neutral-500">Finish signing in in your browser…</span>
              <Button size="sm" onClick={() => void api.cloudCancelSignIn()}>
                Cancel
              </Button>
            </>
          )}
        </div>
        {error && <p className="mt-2 text-[12px] text-red-500">{error}</p>}
      </div>
    );
  }

  const active = account.passes.filter((p) => !p.exhausted && p.requests_used < p.requests_total);

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="eyebrow mb-1">Signed in</div>
            <div className="truncate text-[13px] font-medium">{account.user.email}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" title="Refresh" onClick={() => void refresh()}>
              <RefreshCw size={12} />
            </Button>
            <Button size="sm" onClick={() => void signOut()}>
              <LogOut size={12} /> Sign out
            </Button>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <div className="eyebrow mb-1">Requests left</div>
            <div className="font-mono text-[22px] font-semibold tabular-nums">{account.requests_left}</div>
          </div>
          <div>
            <div className="eyebrow mb-1">Valid until</div>
            <div className="text-[13px]">{active.length ? when(account.expires_at) : "No active plan"}</div>
          </div>
        </div>
        {active.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {active.map((p) => (
              <div key={p.id} className="text-[12px]">
                <div className="mb-0.5 flex justify-between text-neutral-500">
                  <span>{p.plan_code === "free-daily" ? "Free today · resets at midnight" : p.plan_name}</span>
                  <span className="font-mono tabular-nums">
                    {p.requests_total - p.requests_used} / {p.requests_total} · until {when(p.expires_at)}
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
        )}
      </div>

      <div>
        <div className="eyebrow mb-2">Plans</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {plans.map((p) => (
            <div key={p.code} className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-semibold">{p.name}</span>
                <span className="font-mono text-[13px] font-semibold">{rupiah(p.price_idr)}</span>
              </div>
              <p className="mt-1 text-[12px] text-neutral-500">
                {p.description || `${p.requests} requests · ${p.duration_hours} h`}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-neutral-500">{p.models.join(", ")}</p>
              <Button
                variant="primary"
                size="sm"
                className="mt-2.5 w-full"
                disabled={buying !== null}
                onClick={() => void buy(p)}
              >
                {buying === p.code ? <Spinner /> : <QrCode size={12} />} Buy with QRIS
              </Button>
            </div>
          ))}
          {plans.length === 0 && <p className="text-[12px] text-neutral-500">No plans are on sale right now.</p>}
        </div>
        {active.length > 0 && (
          <p className="mt-2 text-[11px] text-neutral-500">
            Buying again adds to your plan: requests are taken from the plan that ends first.
          </p>
        )}
      </div>

      {error && <p className="text-[12px] text-red-500">{error}</p>}

      {orders.length > 0 && (
        <div>
          <div className="eyebrow mb-2">Orders</div>
          <div className="divide-y divide-neutral-200 rounded-md border border-neutral-200 text-[12px] dark:divide-neutral-800 dark:border-neutral-800">
            {orders.slice(0, 8).map((o) => (
              <div key={o.id} className="flex items-center gap-3 px-3 py-1.5">
                <span className="font-mono text-neutral-500">{o.id}</span>
                <span className="flex-1">{when(o.created_at)}</span>
                <span className="font-mono">{rupiah(o.amount_idr)}</span>
                <OrderStatus status={o.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {order && (
        <PaymentDialog
          initial={order}
          onClose={() => {
            setOrder(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function OrderStatus({ status }: { status: CloudOrder["status"] }) {
  const cls: Record<CloudOrder["status"], string> = {
    paid: "text-accent-600 dark:text-accent-400",
    pending: "text-amber-600 dark:text-amber-400",
    failed: "text-red-500",
    expired: "text-neutral-500",
  };
  return <span className={`w-16 text-right font-mono uppercase ${cls[status]}`}>{status}</span>;
}

/** QR, amount, countdown; polls the order until it is paid, failed or expired. */
function PaymentDialog({ initial, onClose }: { initial: CloudOrder; onClose: () => void }) {
  const [order, setOrder] = useState(initial);
  const [now, setNow] = useState(Date.now());
  const qr = useRef(initial.qr_svg);
  if (order.qr_svg) qr.current = order.qr_svg;

  useEffect(() => {
    if (order.status !== "pending") return;
    const t = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    const poll = setInterval(() => {
      void api
        .cloudOrder(order.id)
        .then(setOrder)
        .catch(() => {});
    }, 3000);
    return () => {
      clearInterval(t);
      clearInterval(poll);
    };
  }, [order.id, order.status]);

  const left = order.expires_at ? Math.max(0, new Date(order.expires_at).getTime() - now) : null;
  const mmss = left === null ? "" : `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="animate-rise w-full max-w-sm rounded-md border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">Pay with QRIS</h3>
          <button title="Close" onClick={onClose} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800">
            <X size={14} />
          </button>
        </div>

        {order.status === "paid" ? (
          <div className="flex flex-col items-center py-6 text-center">
            <CheckCircle2 size={36} className="mb-2 text-accent-500" />
            <div className="text-[14px] font-semibold">Payment received</div>
            <p className="mt-1 text-[12px] text-neutral-500">
              Your plan is active. Pick <span className="font-mono">JenderalCode Cloud</span> in the model menu.
            </p>
            <Button variant="primary" className="mt-4" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : order.status === "pending" ? (
          <>
            <div className="mx-auto w-fit rounded-md bg-white p-2">
              {qr.current ? (
                <img src={`data:image/svg+xml;utf8,${encodeURIComponent(qr.current)}`} alt="QRIS" className="h-60 w-60" />
              ) : (
                <div className="flex h-60 w-60 items-center justify-center text-[12px] text-neutral-500">
                  No QR code: use the payment page.
                </div>
              )}
            </div>
            <div className="mt-3 text-center">
              <div className="font-mono text-[20px] font-semibold">{rupiah(order.amount_idr)}</div>
              <p className="mt-1 text-[12px] text-neutral-500">
                Scan with any banking or e-wallet app (GoPay, OVO, DANA, ShopeePay…).
              </p>
              <p className="mt-2 flex items-center justify-center gap-1.5 text-[12px] text-neutral-500">
                <Spinner /> Waiting for payment{mmss && ` · ${mmss}`}
              </p>
            </div>
            {order.payment_url && (
              <Button size="sm" className="mt-3 w-full" onClick={() => void api.cloudOpenPayment(order.id)}>
                <ExternalLink size={12} /> Open payment page
              </Button>
            )}
            <p className="mt-2 text-center font-mono text-[11px] text-neutral-500">{order.id}</p>
          </>
        ) : (
          <div className="py-6 text-center">
            <div className="text-[14px] font-semibold">
              {order.status === "expired" ? "The QR code expired" : "The payment failed"}
            </div>
            <p className="mt-1 text-[12px] text-neutral-500">Nothing was charged. Close this and buy again.</p>
            <Button className="mt-4" onClick={onClose}>
              Close
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
