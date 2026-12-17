/** JenderalCode Cloud AI: Google sign-in, requests left, plans and QRIS
 *  payment (docs/CLOUD_API.md). Everything goes through the backend's
 *  `cloud_*` commands; the QR is rendered locally from the order's QRIS. */
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, LogOut, QrCode, RefreshCw, X } from "lucide-react";
import { api, type CloudAccount, type CloudOrder, type CloudPlan, type CloudUsage } from "@/lib/ipc";
import { CloudUsagePanel } from "./CloudUsage";
import { CloudApiKeys } from "./CloudApiKeys";
import { useProviders } from "@/stores/providers";
import { useCloud } from "@/stores/cloud";
import { Button, Spinner } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { GoogleMark } from "@/components/GoogleMark";
import { t } from "@/lib/i18n";
import { activePaidPass, isFreePass, nextReset, clockTime, passDetail, passLeft, passTitle, shownPasses, signInToCloud } from "@/lib/cloud";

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
  const [usage, setUsage] = useState<CloudUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<CloudOrder | null>(null);
  const [buying, setBuying] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const acc = await api.cloudAccount();
      setAccount(acc);
      useCloud.getState().set(acc);
      if (acc) {
        const [p, o, u] = await Promise.all([
          api.cloudPlans(),
          api.cloudOrders().catch(() => []),
          api.cloudUsage().catch(() => null),
        ]);
        setPlans(p);
        setOrders(o);
        setUsage(u);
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
      // Adds (or re-enables) the provider and picks its model for an open
      // chat that has none.
      const acc = await signInToCloud();
      setAccount(acc);
      useCloud.getState().set(acc);
      await refresh();
    } catch (e) {
      if (String(e) !== "cancelled") setError(String(e));
    } finally {
      setSigningIn(false);
    }
  };

  const signOut = async () => {
    if (!(await confirmAction(t("Sign out of JenderalCode Cloud AI on this computer? Paired phones are unpaired and signed out of the JenderalCode mobile app.")))) return;
    await api.cloudSignOut().catch(() => {});
    setAccount(null);
    useCloud.getState().set(null);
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
      <div className="flex items-center gap-2 text-[13px] text-neutral-500">
        <Spinner /> {t("Loading…")}
      </div>
    );
  }

  if (!account) {
    return (
      <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
        <p className="mb-3 text-[14px] text-neutral-600 dark:text-neutral-400">
          {t("Use JenderalCode's own model without your own API key: sign in with your Google account, get free requests every 5 hours, buy a plan with QRIS when you need more, and pick")}{" "}
          <span className="font-mono">JenderalCode Cloud AI</span> {t("in the model menu.")}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="primary" onClick={() => void signIn()} disabled={signingIn}>
            {signingIn ? <Spinner /> : <GoogleMark />} {t("Sign in with Google")}
          </Button>
          {signingIn && (
            <>
              <span className="text-[13px] text-neutral-500">{t("Finish signing in in your browser…")}</span>
              <Button size="sm" onClick={() => void api.cloudCancelSignIn()}>
                {t("Cancel")}
              </Button>
            </>
          )}
        </div>
        {error && <p className="mt-2 text-[13px] text-red-500">{error}</p>}
      </div>
    );
  }

  const active = shownPasses(account.passes);
  const paid = active.filter((p) => !isFreePass(p));
  const reset = nextReset(account.passes);
  const free = account.passes.find((p) => isFreePass(p) && p.window_hours > 0);
  const current = activePaidPass(account.passes);
  const currentEnds = current
    ? new Date(current.expires_at).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {/* Wide windows: account, plans and orders on the left, the month's usage on the right. */}
      <div className="min-w-0 space-y-4">
        <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="eyebrow mb-1">{t("Signed in")}</div>
              <div className="truncate text-[14px] font-medium">{account.user.email}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="sm" title={t("Refresh")} onClick={() => void refresh()}>
                <RefreshCw size={12} />
              </Button>
              <Button size="sm" onClick={() => void signOut()}>
                <LogOut size={12} /> {t("Sign out")}
              </Button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div>
              <div className="eyebrow mb-1">{t("Requests left")}</div>
              <div className="font-mono text-[24px] font-semibold tabular-nums">{account.requests_left}</div>
            </div>
            <div>
              <div className="eyebrow mb-1">{paid.length ? t("Plan valid until") : t("Plan|cloud")}</div>
              <div className="text-[14px]">
                {paid.length
                  ? when(account.expires_at)
                  : free
                    ? t("Free · {n} requests every {hours} hours", { n: free.requests_total, hours: free.window_hours })
                    : t("No active plan")}
                {account.requests_left === 0 && reset && (
                  <div className="text-[13px] text-neutral-500">{t("Requests come back at {time}", { time: clockTime(reset) })}</div>
                )}
              </div>
            </div>
          </div>
          {active.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {active.map((p) => (
                <div key={p.id} className="text-[13px]">
                  <div className="mb-0.5 flex justify-between text-neutral-500">
                    <span>{passTitle(p)}</span>
                    <span className="font-mono tabular-nums">{passDetail(p)}</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                    <div
                      className="h-full bg-accent-500"
                      style={{ width: `${(100 * passLeft(p)) / p.requests_total}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="eyebrow mb-2">{t("Plans")}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {plans.map((p) => (
              <div key={p.code} className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[14px] font-semibold">{p.name}</span>
                  <span className="font-mono text-[14px] font-semibold">{rupiah(p.price_idr)}</span>
                </div>
                <p className="mt-1 text-[13px] text-neutral-500">
                  {p.description || t("{n} requests · {hours} h", { n: p.requests, hours: p.duration_hours })}
                </p>
                <p className="mt-0.5 font-mono text-[12px] text-neutral-500">{p.models.join(", ")}</p>
                <Button
                  variant="primary"
                  size="sm"
                  className="mt-2.5 w-full"
                  disabled={buying !== null || current !== null}
                  onClick={() => void buy(p)}
                >
                  {current ? (
                    current.plan_code === p.code ? t("Active") : t("Plan active")
                  ) : (
                    <>
                      {buying === p.code ? <Spinner /> : <QrCode size={12} />} {t("Buy with QRIS")}
                    </>
                  )}
                </Button>
              </div>
            ))}
            {plans.length === 0 && <p className="text-[13px] text-neutral-500">{t("No plans are on sale right now.")}</p>}
          </div>
          {current && (
            <p className="mt-2 text-[12px] text-neutral-500">
              {t("{plan} is active until {date}. You can buy a plan again after it ends.", { plan: current.plan_name, date: currentEnds ?? "" })}
            </p>
          )}
        </div>

        {error && <p className="text-[13px] text-red-500">{error}</p>}

        {orders.length > 0 && (
          <div>
            <div className="eyebrow mb-2">{t("Orders")}</div>
            <div className="divide-y divide-neutral-200 rounded-md border border-neutral-200 text-[13px] dark:divide-neutral-800 dark:border-neutral-800">
              {orders.slice(0, 8).map((o) => (
                <div key={o.id} className="flex items-center gap-3 px-3 py-1.5">
                  <span className="font-mono text-neutral-500">{o.id}</span>
                  <span className="flex-1">{when(o.created_at)}</span>
                  <span className="font-mono">{rupiah(o.amount_idr)}</span>
                  {o.status === "pending" && (
                    <Button
                      size="sm"
                      title={t("Show this order's QR code again")}
                      onClick={() =>
                        void api
                          .cloudOrder(o.id)
                          .then(setOrder)
                          .catch((e) => setError(String(e)))
                      }
                    >
                      {t("Pay")}
                    </Button>
                  )}
                  <OrderStatus status={o.status} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        {usage && <CloudUsagePanel usage={usage} />}
        <CloudApiKeys models={[...new Set(account.passes.flatMap((p) => p.models))]} />
      </div>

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
  return <span className={`w-16 text-right font-mono uppercase ${cls[status]}`}>{t(status)}</span>;
}

/** QR, amount, countdown; polls the order until it is paid, failed or expired. */
function PaymentDialog({ initial, onClose }: { initial: CloudOrder; onClose: () => void }) {
  const [order, setOrder] = useState(initial);
  const [now, setNow] = useState(Date.now());
  const qr = useRef(initial.qr_svg);
  if (order.qr_svg) qr.current = order.qr_svg;

  useEffect(() => {
    if (order.status !== "pending") return;
    const tick = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    const poll = setInterval(() => {
      void api
        .cloudOrder(order.id)
        .then(setOrder)
        .catch(() => {});
    }, 3000);
    return () => {
      clearInterval(tick);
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
          <h3 className="text-[15px] font-semibold">{t("Pay with QRIS")}</h3>
          <button title={t("Close")} onClick={onClose} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800">
            <X size={14} />
          </button>
        </div>

        {order.status === "paid" ? (
          <div className="flex flex-col items-center py-6 text-center">
            <CheckCircle2 size={36} className="mb-2 text-accent-500" />
            <div className="text-[15px] font-semibold">{t("Payment received")}</div>
            <p className="mt-1 text-[13px] text-neutral-500">
              {t("Your plan is active. Pick")} <span className="font-mono">JenderalCode Cloud AI</span> {t("in the model menu.")}
            </p>
            <Button variant="primary" className="mt-4" onClick={onClose}>
              {t("Done")}
            </Button>
          </div>
        ) : order.status === "pending" ? (
          <>
            <div className="mx-auto w-fit rounded-md bg-white p-2">
              {qr.current ? (
                <img src={`data:image/svg+xml;utf8,${encodeURIComponent(qr.current)}`} alt="QRIS" className="h-60 w-60" />
              ) : (
                <div className="flex h-60 w-60 items-center justify-center text-[13px] text-neutral-500">
                  {t("No QR code: use the payment page.")}
                </div>
              )}
            </div>
            <div className="mt-3 text-center">
              <div className="font-mono text-[22px] font-semibold">{rupiah(order.amount_idr)}</div>
              <p className="mt-1 text-[13px] text-neutral-500">
                {t("Scan with any banking or e-wallet app (GoPay, OVO, DANA, ShopeePay…).")}
              </p>
              <p className="mt-2 flex items-center justify-center gap-1.5 text-[13px] text-neutral-500">
                <Spinner /> {t("Waiting for payment")}{mmss && ` · ${mmss}`}
              </p>
            </div>
            {order.payment_url && (
              <Button size="sm" className="mt-3 w-full" onClick={() => void api.cloudOpenPayment(order.id)}>
                <ExternalLink size={12} /> {t("Open payment page")}
              </Button>
            )}
            <p className="mt-2 text-center font-mono text-[12px] text-neutral-500">{order.id}</p>
            <p className="mt-1 text-center text-[12px] text-neutral-500">
              {t("Closed it by mistake? Use Pay next to this order under Orders, or Buy again: you get this same QR.")}
            </p>
          </>
        ) : (
          <div className="py-6 text-center">
            <div className="text-[15px] font-semibold">
              {order.status === "expired" ? t("The QR code expired") : t("The payment failed")}
            </div>
            <p className="mt-1 text-[13px] text-neutral-500">{t("Nothing was charged. Close this and buy again.")}</p>
            <Button className="mt-4" onClick={onClose}>
              {t("Close")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
