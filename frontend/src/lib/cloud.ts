/** Open Settings at the JenderalCode Cloud AI section (e.g. from a chat error
 *  saying the plan ran out). */
import { api, type CloudPass } from "@/lib/ipc";
import { useApp } from "@/stores/app";
import { useProviders } from "@/stores/providers";
import { useCloud } from "@/stores/cloud";
import { t } from "@/lib/i18n";

export function openCloudSettings() {
  useApp.getState().setView("settings");
  setTimeout(() => document.getElementById("cloud")?.scrollIntoView({ block: "start" }), 50);
}

/** The router logged this device out because the same free-tier account was
 *  prompting from another device at the same time (spec §1, device rule). */
export const isDeviceConflict = (error: string | null | undefined) => !!error && /device_conflict/.test(error);

/** English text; render it as `t(DEVICE_CONFLICT_TEXT)` (key in `locales/id/app.ts`). */
export const DEVICE_CONFLICT_TEXT =
  "This JenderalCode Cloud AI account was in use on another device at the same time, so this device was signed out. " +
  "Don't use one free account on more than one device.";

/** The router already revoked the token: asking for the account makes the
 *  backend forget it locally, then the model list drops the provider. */
export async function forgetRevokedCloudToken() {
  await useCloud.getState().refresh();
  await useProviders.getState().load();
}

/** Built-in JenderalCode Cloud AI provider id (Rust `cloud::CLOUD_PROVIDER_ID`). */
export const CLOUD_PROVIDER_ID = "jenderalcode-cloud";
export const CLOUD_DEFAULT_MODEL = "jenderal-model-flash";
/** Router origin, mirrors `cloud::CLOUD_URL` (OpenAI-compatible API under `/v1`). */
export const CLOUD_BASE_URL = "https://chat.jenderalpanel.com";

/** Google sign-in through the browser. On success the provider is reloaded
 *  and, when the open chat has no model yet, it switches to the Cloud model
 *  so the user can start chatting right away. */
export async function signInToCloud() {
  const account = await api.cloudSignIn();
  useCloud.getState().set(account);
  await useProviders.getState().load();
  const { useChat } = await import("@/stores/chat");
  const chat = useChat.getState();
  const session = chat.sessions.find((s) => s.id === chat.activeSessionId);
  const enabled = new Set(useProviders.getState().providers.filter((p) => p.enabled).map((p) => p.id));
  if (session && (!session.provider_id || !enabled.has(session.provider_id))) {
    await chat.setModel(CLOUD_PROVIDER_ID, CLOUD_DEFAULT_MODEL).catch(() => {});
  }
  return account;
}

// ---- Passes (docs/CLOUD_API.md: rolling 5-hour windows) ----

export const isFreePass = (p: CloudPass) => p.free || p.plan_code === "free" || p.plan_code === "free-daily";

export const passLeft = (p: CloudPass) => (p.exhausted ? 0 : Math.max(0, p.requests_total - p.requests_used));

export const passTitle = (p: CloudPass) => (isFreePass(p) ? t("Free") : p.plan_name);

/** Passes worth showing: with requests left, or waiting for their window to reset. */
export const shownPasses = (passes: CloudPass[]) =>
  passes.filter((p) => !p.exhausted && (passLeft(p) > 0 || !!p.window_resets_at));

/** The paid plan still in force, if any: the router sells one at a time
 *  (windowed passes refill until they end; others until used up). */
export const activePaidPass = (passes: CloudPass[]) =>
  passes.find((p) => !isFreePass(p) && (p.window_hours > 0 || passLeft(p) > 0)) ?? null;

/** "14:30", or "Sat 14:30" when not today. */
export function clockTime(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** "87/100 per 5 h · resets 14:30 · until 11 Jan", without what does not apply. */
export function passDetail(p: CloudPass) {
  return [passCount(p), passTiming(p)].filter(Boolean).join(" · ");
}

/** Requests left of the total, per window when the pass has one. */
export function passCount(p: CloudPass) {
  const count = `${passLeft(p)}/${p.requests_total}`;
  return p.window_hours > 0 ? t("{count} per {h} h", { count, h: p.window_hours }) : count;
}

/** When the window resets and until when the pass runs ("" if neither). */
export function passTiming(p: CloudPass) {
  const parts: string[] = [];
  if (p.window_hours > 0 && p.window_resets_at) parts.push(t("resets {time}", { time: clockTime(p.window_resets_at) }));
  if (!isFreePass(p)) parts.push(t("until {date}", { date: day(p.expires_at) }));
  return parts.join(" · ");
}

/** Earliest time a used-up window gives requests back, if any. */
export function nextReset(passes: CloudPass[]) {
  const t = passes
    .filter((p) => !p.exhausted && p.window_resets_at && passLeft(p) === 0)
    .map((p) => p.window_resets_at as string)
    .sort()[0];
  return t ?? null;
}
