/** JenderalCode Cloud AI at the top of Provider Center: sign in with Google to
 *  chat with jenderal-model-flash, no API key needed (docs/CLOUD_API.md). The
 *  provider itself is managed by the backend, so it has no Edit/Delete. */
import { useCallback, useEffect, useState } from "react";
import { Cloud, LogOut, Settings2 } from "lucide-react";
import { api, type CloudAccount } from "@/lib/ipc";
import { CLOUD_DEFAULT_MODEL, openCloudSettings, signInToCloud } from "@/lib/cloud";
import { useProviders } from "@/stores/providers";
import { useCloud } from "@/stores/cloud";
import { Badge, Button, Spinner } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { GoogleMark } from "@/components/GoogleMark";
import { t } from "@/lib/i18n";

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

  return (
    <div className="ticks mb-3 rounded-md border border-accent-500/40 p-4">
      <div className="flex items-start gap-2">
        <Cloud size={15} className="mt-0.5 shrink-0 text-accent-600 dark:text-accent-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            JenderalCode Cloud AI
            <Badge tone={account ? "green" : "neutral"}>{account ? t("signed in") : t("signed out")}</Badge>
          </div>
          <div className="mt-0.5 font-mono text-[12px] text-neutral-500">{CLOUD_DEFAULT_MODEL}</div>
        </div>
      </div>

      {loading ? (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-neutral-500">
          <Spinner /> {t("Loading…")}
        </div>
      ) : account ? (
        <>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] text-neutral-500">
            <span className="truncate">{account.user.email}</span>
            <span>
              <span className="font-mono text-[14px] font-semibold tabular-nums text-neutral-800 dark:text-neutral-100">
                {account.requests_left}
              </span>{" "}
              {t("requests left")}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Button size="sm" onClick={openCloudSettings}>
              <Settings2 size={11} /> {t("Plans & usage")}
            </Button>
            <Button size="sm" onClick={() => void signOut()}>
              <LogOut size={11} /> {t("Sign out")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[12px] text-neutral-500">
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
                <span className="text-[12px] text-neutral-500">{t("Finish signing in in your browser…")}</span>
                <Button size="sm" onClick={() => void api.cloudCancelSignIn()}>
                  {t("Cancel")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {error && <p className="mt-2 text-[12px] text-red-500">{error}</p>}
    </div>
  );
}
