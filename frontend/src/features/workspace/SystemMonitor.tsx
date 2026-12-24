/** CPU / RAM / GPU meters: Code layout's bottom-panel tab strip and the Chat
 *  layout's status bar. Polls
 *  `system_stats` every 2 s only while `active` and the window is visible;
 *  the popover adds what JenderalCode and the programs it started (shells,
 *  agent CLIs, language servers, dev servers) use. */
import { useEffect, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { api, type SystemStats } from "@/lib/ipc";
import { t } from "@/lib/i18n";

const POLL_MS = 2000;

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const mb = (bytes: number) => (bytes >= 1024 ** 3 ? gb(bytes) : `${Math.round(bytes / 1024 ** 2)} MB`);
const pct = (v: number) => `${Math.round(v)}%`;

export function SystemMonitor({ active }: { active: boolean }) {
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    const tick = () => {
      if (document.hidden) return;
      api
        .systemStats(open)
        .then((s) => alive && setStats(s))
        .catch(() => {});
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    const onVisible = () => !document.hidden && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!stats) return null;
  const memPct = stats.mem_total ? (stats.mem_used / stats.mem_total) * 100 : 0;

  return (
    <div ref={ref} className="relative flex items-stretch">
      <button
        onClick={() => setOpen(!open)}
        title={t("System load")}
        className="flex items-center gap-3 px-1 font-mono text-[12px] text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
      >
        <Meter label="CPU" value={stats.cpu_percent} text={pct(stats.cpu_percent)} />
        <Meter label="RAM" value={memPct} text={`${gb(stats.mem_used)}`} />
        {stats.gpu_percent != null && <Meter label="GPU" value={stats.gpu_percent} text={pct(stats.gpu_percent)} />}
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-1 w-80 rounded-[5px] border border-neutral-200 bg-white p-3 text-[13px] shadow-lg dark:border-neutral-800 dark:bg-neutral-900">
          <div className="eyebrow mb-2 flex items-center gap-1.5">
            <Activity size={11} /> {t("This computer")}
          </div>
          <Row label={t("CPU ({n} cores)", { n: String(stats.cpu_count) })} value={pct(stats.cpu_percent)} bar={stats.cpu_percent} />
          <Row label="RAM" value={`${gb(stats.mem_used)} / ${gb(stats.mem_total)}`} bar={memPct} />
          <Row
            label="GPU"
            value={stats.gpu_percent != null ? pct(stats.gpu_percent) : t("not available")}
            bar={stats.gpu_percent ?? undefined}
          />
          <div className="eyebrow mb-2 mt-3">{t("JenderalCode and the programs it started")}</div>
          {stats.app ? (
            <>
              <Row label={t("Total")} value={`${pct(stats.app.cpu_percent)} · ${mb(stats.app.mem_bytes)}`} />
              <div className="mt-1.5 space-y-0.5 font-mono text-[12px] text-neutral-600 dark:text-neutral-400">
                {stats.app.processes.map((p) => (
                  <div key={p.name} className="flex gap-2">
                    <span className="min-w-0 flex-1 truncate" title={p.name}>
                      {p.name}
                      {p.count > 1 && <span className="text-neutral-400"> ×{p.count}</span>}
                    </span>
                    <span className="w-12 text-right">{pct(p.cpu_percent)}</span>
                    <span className="w-16 text-right">{mb(p.mem_bytes)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="text-[12px] text-neutral-500">{t("Loading…")}</div>
          )}
        </div>
      )}
    </div>
  );
}

function level(v: number) {
  return v >= 90 ? "bg-red-500" : v >= 70 ? "bg-amber-500" : "bg-accent-500";
}

function Meter({ label, value, text }: { label: string; value: number; text: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-neutral-400">{label}</span>
      <span className="h-1.5 w-8 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
        <span className={`block h-full ${level(value)}`} style={{ width: `${Math.min(100, Math.max(2, value))}%` }} />
      </span>
      <span className="min-w-[3.5ch] text-neutral-600 dark:text-neutral-300">{text}</span>
    </span>
  );
}

function Row({ label, value, bar }: { label: string; value: string; bar?: number }) {
  return (
    <div className="mb-1.5">
      <div className="flex justify-between gap-2">
        <span className="text-neutral-600 dark:text-neutral-400">{label}</span>
        <span className="font-mono text-[12.5px]">{value}</span>
      </div>
      {bar != null && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div className={`h-full ${level(bar)}`} style={{ width: `${Math.min(100, bar)}%` }} />
        </div>
      )}
    </div>
  );
}
