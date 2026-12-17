/** JenderalCode Cloud AI at the top of Provider Center: sign in with Google to
 *  chat with jenderal-model-flash, no API key needed (docs/CLOUD_API.md). The
 *  provider itself is managed by the backend, so it has no Edit/Delete. */
import { useCallback, useEffect, useState } from "react";
import { Cloud, Code2, KeyRound, Languages, Layers, LogOut, RefreshCw, Settings2, Wrench, Zap } from "lucide-react";
import { api, type CloudAccount } from "@/lib/ipc";
import {
  CLOUD_DEFAULT_MODEL,
  activePaidPass,
  clockTime,
  openCloudSettings,
  passTitle,
  shownPasses,
  signInToCloud,
} from "@/lib/cloud";
import { useProviders } from "@/stores/providers";
import { useCloud } from "@/stores/cloud";
import { Badge, Button, Spinner } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { GoogleMark } from "@/components/GoogleMark";
import { t } from "@/lib/i18n";

/** What the model and the provider offer. Keep these true to the app and
 *  the router (docs/CLOUD_API.md); the underlying model is not named. */
const STRENGTHS: { icon: typeof Zap; title: string; text: string }[] = [
  { icon: Zap, title: "Fast", text: "A flash model: quick replies that keep up with day-to-day coding." },
  {
    icon: Wrench,
    title: "Made for agent work",
    text: "Works with JenderalCode's tools: reads and edits files, searches the project and runs commands and tests.",
  },
  { icon: Code2, title: "Strong at code", text: "Writes, explains, reviews and debugs code in the common programming languages." },
  { icon: Languages, title: "Indonesian and English", text: "Understands and answers in Bahasa Indonesia as well as English." },
  { icon: KeyRound, title: "No API key", text: "Sign in with Google and start chatting: no key, card or provider setup." },
  {
    icon: Layers,
    title: "Across the app",
    text: "Chat with every agent persona, AI commit messages in Git, Enhance prompt, and from your phone via Remote control.",
  },
];

export function CloudProviderCard() {
  const [account, setAccount] = useState<CloudAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const acc = await api.cloudAccount();
      setAccount(acc);
      useCloud.getState().set(acc);
      setError(null);
    } catch (e) {
      if (String(e).startsWith("unauthorized")) setAccount(null);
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
      const acc = await signInToCloud();
      setAccount(acc);
      useCloud.getState().set(acc);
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
    void useProviders.getState().load();
  };

  const passes = account ? shownPasses(account.passes) : [];
  const perWindow = passes.reduce((n, p) => n + (p.window_hours > 0 ? p.requests_total : 0), 0);
  const windowHours = passes.find((p) => p.window_hours > 0)?.window_hours ?? 5;
  const resets = passes
    .map((p) => p.window_resets_at)
    .filter((x): x is string => !!x)
    .sort()[0];
  const paid = account ? activePaidPass(account.passes) : null;
  const pct = perWindow > 0 && account ? Math.min(100, (account.requests_left / perWindow) * 100) : 0;

  return (
    <div className="ticks mb-4 rounded-md border border-accent-500/40">
      <div className="flex flex-wrap items-start gap-3 border-b border-neutral-200 p-4 dark:border-neutral-800">
        <Cloud size={18} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[16px] font-semibold">
            JenderalCode Cloud AI
            <Badge tone={account ? "green" : "neutral"}>{account ? t("signed in") : t("signed out")}</Badge>
          </div>
          <p className="mt-1 max-w-3xl text-[13.5px] leading-relaxed text-neutral-600 dark:text-neutral-300">
            {t(
              "JenderalCode's own AI service, built into the app. Your Google account is all you need: requests go through JenderalCode's server, and every account gets a free allowance that refills every 5 hours.",
            )}
          </p>
        </div>
      </div>

      <div className="grid gap-0 lg:grid-cols-[minmax(260px,1fr)_2fr]">
        {/* account / sign-in */}
        <div className="border-b border-neutral-200 p-4 lg:border-b-0 lg:border-r dark:border-neutral-800">
          <div className="eyebrow mb-2">{t("Your account")}</div>
          {loading ? (
            <div className="flex items-center gap-2 text-[13px] text-neutral-500">
              <Spinner /> {t("Loading…")}
            </div>
          ) : account ? (
            <>
              <div className="truncate text-[13.5px] text-neutral-600 dark:text-neutral-300">{account.user.email}</div>
              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="font-mono text-[28px] font-semibold tabular-nums leading-none text-neutral-900 dark:text-neutral-50">
                  {account.requests_left}
                </span>
                <span className="text-[13px] text-neutral-500">
                  {perWindow > 0 ? t("of {n} requests left", { n: perWindow }) : t("requests left")}
                </span>
              </div>
              {perWindow > 0 && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                  <div className="h-full rounded-full bg-accent-500" style={{ width: `${pct}%` }} />
                </div>
              )}
              <div className="mt-2 space-y-0.5 text-[12.5px] text-neutral-500">
                <div>{t("Every {h} hours", { h: windowHours })}{resets ? ` · ${t("refills at {time}", { time: clockTime(resets) })}` : ""}</div>
                <div>
                  {passes.map((p) => `${passTitle(p)} ${p.requests_total}`).join(" + ") || t("Free")}
                  {paid ? "" : ` · ${t("no paid plan")}`}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" onClick={openCloudSettings}>
                  <Settings2 size={11} /> {t("Plans & usage")}
                </Button>
                <Button size="sm" onClick={() => void signOut()}>
                  <LogOut size={11} /> {t("Sign out")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-[13.5px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                {t(
                  "Chat with JenderalCode's own model without an API key: sign in with your Google account and get free requests every 5 hours.",
                )}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" onClick={() => void signIn()} disabled={signingIn}>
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
            </>
          )}
          {error && <p className="mt-2 text-[13px] text-red-500">{error}</p>}
        </div>

        {/* model */}
        <div className="p-4">
          <div className="eyebrow mb-2">{t("Model")}</div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">{CLOUD_DEFAULT_MODEL}</span>
            <span className="text-[13px] text-neutral-500">{t("picked automatically when it is the only model")}</span>
          </div>
          <div className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
            {STRENGTHS.map(({ icon: Icon, title, text }) => (
              <div key={title} className="flex gap-2.5">
                <Icon size={14} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
                <div>
                  <div className="text-[13.5px] font-medium">{t(title)}</div>
                  <div className="text-[13px] leading-relaxed text-neutral-500">{t(text)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* allowance */}
      <div className="grid gap-3 border-t border-neutral-200 p-4 text-[13px] leading-relaxed text-neutral-600 sm:grid-cols-3 dark:border-neutral-800 dark:text-neutral-300">
        <div className="flex gap-2.5">
          <RefreshCw size={14} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
          <div>
            <div className="font-medium text-neutral-800 dark:text-neutral-100">{t("Free every 5 hours")}</div>
            {t("100 requests per 5-hour window (200 for Unsoed accounts). The window starts with your first request; when it ends, the count is full again.")}
          </div>
        </div>
        <div className="flex gap-2.5">
          <Zap size={14} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
          <div>
            <div className="font-medium text-neutral-800 dark:text-neutral-100">{t("Need more?")}</div>
            {t("The monthly plan (Rp25.000, 30 days) adds 400 requests per 5 hours on top of the free ones. Buy it with QRIS in Plans & usage.")}
          </div>
        </div>
        <div className="flex gap-2.5">
          <Layers size={14} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
          <div>
            <div className="font-medium text-neutral-800 dark:text-neutral-100">{t("Keep an eye on it")}</div>
            {t("The CLOUD badge at the top shows the requests left. Failed requests are not counted. Agent tabs such as Claude Code or Codex do not use this allowance.")}
          </div>
        </div>
      </div>
    </div>
  );
}
