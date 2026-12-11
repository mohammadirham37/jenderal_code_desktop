/** Open Settings at the JenderalCode Cloud section (e.g. from a chat error
 *  saying the plan ran out). */
import { api } from "@/lib/ipc";
import { useApp } from "@/stores/app";
import { useProviders } from "@/stores/providers";

export function openCloudSettings() {
  useApp.getState().setView("settings");
  setTimeout(() => document.getElementById("cloud")?.scrollIntoView({ block: "start" }), 50);
}

/** The router logged this device out because the same free-tier account was
 *  prompting from another device at the same time (spec §1, device rule). */
export const isDeviceConflict = (error: string | null | undefined) => !!error && /device_conflict/.test(error);

export const DEVICE_CONFLICT_TEXT =
  "This JenderalCode Cloud account was in use on another device at the same time, so this device was signed out. " +
  "Don't use one free account on more than one device.";

/** The router already revoked the token: asking for the account makes the
 *  backend forget it locally, then the model list drops the provider. */
export async function forgetRevokedCloudToken() {
  await api.cloudAccount().catch(() => null);
  await useProviders.getState().load();
}

/** Built-in JenderalCode Cloud provider id (Rust `cloud::CLOUD_PROVIDER_ID`). */
export const CLOUD_PROVIDER_ID = "jenderalcode-cloud";
export const CLOUD_DEFAULT_MODEL = "irham-model-flash";

/** Google sign-in through the browser. On success the provider is reloaded
 *  and, when the open chat has no model yet, it switches to the Cloud model
 *  so the user can start chatting right away. */
export async function signInToCloud() {
  const account = await api.cloudSignIn();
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
