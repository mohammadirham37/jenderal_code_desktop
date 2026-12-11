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
