/** This month's JenderalCode Cloud AI usage: totals, requests per day (bar
 *  chart with hover details and a table view) and requests per model.
 *  Data from `cloud_usage` (GET /api/desktop/usage, days in WIB, no cost). */
import { useState } from "react";
import type { CloudUsage, CloudUsageDay } from "@/lib/ipc";
import { t, tn } from "@/lib/i18n";

const num = (n: number) => new Intl.NumberFormat(undefined).format(n);
const compact = (n: number) =>
  new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
const dayLabel = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, opts);

export function CloudUsagePanel({ usage }: { usage: CloudUsage }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { days, totals, models } = usage;
  const max = Math.max(1, ...days.map((d) => d.requests));
  const activeDays = days.filter((d) => d.requests > 0).length;
  const month = new Date(`${usage.from}T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const shown: CloudUsageDay | null = hover !== null ? days[hover] : null;

  return (
    <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div className="eyebrow">{t("Usage · {month}", { month })}</div>
        <button
          className="text-[11px] text-neutral-500 underline-offset-2 hover:text-neutral-700 hover:underline dark:hover:text-neutral-300"
          onClick={() => setTable((v) => !v)}
        >
          {table ? t("Show chart") : t("Show table")}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("Requests")} value={num(totals.requests)} />
        <Stat label={t("Tokens in")} value={compact(totals.tokens_in)} title={num(totals.tokens_in)} />
        <Stat label={t("Tokens out")} value={compact(totals.tokens_out)} title={num(totals.tokens_out)} />
        <Stat label={t("Active days")} value={`${activeDays} / ${days.length}`} />
      </div>

      {totals.requests === 0 ? (
        <p className="mt-4 text-[12px] text-neutral-500">{t("No requests yet this month.")}</p>
      ) : table ? (
        <div className="mt-4 max-h-64 overflow-auto rounded border border-neutral-200 dark:border-neutral-800">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-neutral-50 text-left text-neutral-500 dark:bg-neutral-900">
              <tr>
                <th className="px-2 py-1 font-medium">{t("Day")}</th>
                <th className="px-2 py-1 text-right font-medium">{t("Requests")}</th>
                <th className="px-2 py-1 text-right font-medium">{t("Failed")}</th>
                <th className="px-2 py-1 text-right font-medium">{t("Tokens in")}</th>
                <th className="px-2 py-1 text-right font-medium">{t("Tokens out")}</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {[...days].reverse().map((d) => (
                <tr key={d.date} className="border-t border-neutral-100 dark:border-neutral-800/60">
                  <td className="px-2 py-1 font-sans">{dayLabel(d.date, { weekday: "short", day: "numeric", month: "short" })}</td>
                  <td className="px-2 py-1 text-right">{num(d.requests)}</td>
                  <td className="px-2 py-1 text-right">{d.errors ? num(d.errors) : "—"}</td>
                  <td className="px-2 py-1 text-right">{num(d.tokens_in)}</td>
                  <td className="px-2 py-1 text-right">{num(d.tokens_out)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="mt-4">
          {/* Detail line doubles as the tooltip: fixed height, no layout shift. */}
          <div className="mb-1.5 h-4 text-[11px] text-neutral-500">
            {shown ? (
              <>
                <span className="text-neutral-700 dark:text-neutral-300">
                  {dayLabel(shown.date, { weekday: "long", day: "numeric", month: "short" })}
                </span>
                {" · "}
                <span className="font-mono tabular-nums">
                  {t("{n} requests", { n: num(shown.requests) })}
                  {shown.errors > 0 && ` ${t("({n} failed)", { n: num(shown.errors) })}`} ·{" "}
                  {t("{n} in", { n: compact(shown.tokens_in) })} · {t("{n} out", { n: compact(shown.tokens_out) })}
                </span>
              </>
            ) : (
              <>{t("Requests per day · busiest {n} · hover a day for details", { n: num(max) })}</>
            )}
          </div>
          <div className="relative h-28 border-b border-neutral-300 dark:border-neutral-700" onMouseLeave={() => setHover(null)}>
            {/* recessive half-max gridline */}
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-neutral-200 dark:border-neutral-800" />
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {days.map((d, i) => {
                const h = d.requests ? Math.max(3, (100 * d.requests) / max) : 0;
                const on = hover === i;
                return (
                  <div
                    key={d.date}
                    className="flex h-full min-w-0 flex-1 cursor-default items-end"
                    onMouseEnter={() => setHover(i)}
                    aria-label={tn(d.requests, "{date}: {n} request", "{date}: {n} requests", { date: d.date })}
                  >
                    <div
                      className={`w-full rounded-t-[3px] ${on ? "bg-accent-700 dark:bg-accent-300" : "bg-accent-500 dark:bg-accent-400"}`}
                      style={{ height: `${h}%` }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-neutral-500">
            <span>{dayLabel(usage.from, { day: "numeric", month: "short" })}</span>
            <span>{dayLabel(usage.to, { day: "numeric", month: "short" })} {t("(today)")}</span>
          </div>
        </div>
      )}

      {models.length > 0 && (
        <div className="mt-4">
          <div className="eyebrow mb-1.5">{t("By model")}</div>
          <div className="space-y-1">
            {models.map((m) => (
              <div key={m.model} className="flex items-center gap-3 text-[12px]">
                <span className="min-w-0 flex-1 truncate font-mono">{m.model || "—"}</span>
                <span className="font-mono tabular-nums text-neutral-500">
                  {t("{n} tokens", { n: compact(m.tokens_in + m.tokens_out) })}
                </span>
                <span className="w-24 text-right font-mono tabular-nums">{t("{n} req", { n: num(m.requests) })}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="mt-3 text-[11px] text-neutral-500">{t("Days follow WIB (UTC+7).")}</p>
    </div>
  );
}

function Stat({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div title={title}>
      <div className="eyebrow mb-1">{label}</div>
      <div className="font-mono text-[16px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}
