/** Open Settings at the JenderalCode Cloud section (e.g. from a chat error
 *  saying the plan ran out). */
import { useApp } from "@/stores/app";

export function openCloudSettings() {
  useApp.getState().setView("settings");
  setTimeout(() => document.getElementById("cloud")?.scrollIntoView({ block: "start" }), 50);
}
