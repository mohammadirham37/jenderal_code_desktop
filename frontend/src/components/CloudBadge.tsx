/** Title-bar badge: whether JenderalCode Cloud AI is signed in (email in the
 *  tooltip, requests left on the badge). Signed out it leads to the
 *  Google sign-in in Provider Center; signed in to the plans in Settings. */
import { useEffect } from "react";
import { Cloud, CloudOff } from "lucide-react";
import { useApp } from "@/stores/app";
import { useCloud } from "@/stores/cloud";
import { openCloudSettings } from "@/lib/cloud";
import { t } from "@/lib/i18n";

export function CloudBadge() {
  const { account, loaded, refresh } = useCloud();

  useEffect(() => {
    if (!loaded) void refresh();
    // Refresh now and then so the count stays roughly current.
    const t = setInterval(() => void useCloud.getState().refresh(), 5 * 60_000);
    return () => clearInterval(t);
  }, [loaded, refresh]);

  if (!loaded) return null;
  const base =
    "flex items-center gap-1.5 rounded-[5px] border px-2 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors";
  if (!account) {
    return (
      <button
        title={t("JenderalCode Cloud AI: not signed in. Sign in with Google to chat with {model}.", { model: "jenderal-model-flash" })}
        onClick={() => useApp.getState().setView("providers")}
        className={`${base} border-neutral-300 text-neutral-500 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800`}
      >
        <CloudOff size={12} /> {t("Cloud · sign in")}
      </button>
    );
  }
  const low = account.requests_left <= 10;
  return (
    <button
      title={t("JenderalCode Cloud AI: signed in as {email} · {n} requests left", { email: account.user.email, n: account.requests_left })}
      onClick={openCloudSettings}
      className={`${base} ${
        low
          ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-accent-500/60 bg-accent-500/10 text-accent-700 hover:bg-accent-500/20 dark:text-accent-300"
      }`}
    >
      <Cloud size={12} /> Cloud · {account.requests_left}
    </button>
  );
}
