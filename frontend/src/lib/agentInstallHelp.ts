/** "Ask JenderalCode AI for help" after an agent CLI failed to install:
 *  opens a new chat (on the Cloud model when signed in) with the install
 *  command, the OS and the end of the install tab's output, and sends it.
 *  Signed out, it waits for the Cloud sign-in and then sends. */
import type { AgentCli } from "@/lib/ipc";
import { CLOUD_DEFAULT_MODEL, CLOUD_PROVIDER_ID } from "@/lib/cloud";
import { useApp } from "@/stores/app";
import { useChat } from "@/stores/chat";
import { useCloud } from "@/stores/cloud";
import { CHAT_TAB, useCenterTabs, type CenterTab } from "@/stores/centerTabs";
import { t } from "@/lib/i18n";

const MAX_OUTPUT_CHARS = 6000;

function osName(): string {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "unknown";
}

export function installHelpPrompt(agent: AgentCli, command: string, exitCode: number | null | undefined, output: string): string {
  const program = agent.command.trim().split(/\s+/)[0] || agent.command;
  let tail = output.trim();
  if (tail.length > MAX_OUTPUT_CHARS) tail = `…${tail.slice(-MAX_OUTPUT_CHARS)}`;
  const status =
    exitCode === 0
      ? t("The installer finished, but `{program}` is still not found.", { program })
      : exitCode == null
        ? t("The installer stopped before it finished.")
        : t("The installer failed with exit code {code}.", { code: String(exitCode) });
  return [
    t("Help me install {name} on this computer ({os}).", { name: agent.name, os: osName() }),
    status,
    "",
    t("Install command:"),
    "```",
    command,
    "```",
    "",
    t("End of the installer output:"),
    "```",
    tail || t("(no output)"),
    "```",
    "",
    t(
      "Find out why it failed and fix it: run the commands needed (install missing tools such as Node.js if necessary), then check that `{program} --version` works. Explain briefly what you did.",
      { program },
    ),
  ].join("\n");
}

/** A request made while signed out; sent once the user signs in to Cloud
 *  (from the chat's sign-in gate) if the same project is still open. */
let pending: { workspaceId: string; prompt: string; at: number } | null = null;
const PENDING_FOR_MS = 15 * 60 * 1000;

useCloud.subscribe((s, prev) => {
  if (!s.account || prev.account || !pending) return;
  const p = pending;
  pending = null;
  if (Date.now() - p.at > PENDING_FOR_MS || useApp.getState().workspace?.id !== p.workspaceId) return;
  void send(p.workspaceId, p.prompt).catch(() => {});
});

async function send(workspaceId: string, prompt: string) {
  const sessionId = await useChat.getState().newSession(workspaceId, undefined, CLOUD_PROVIDER_ID, CLOUD_DEFAULT_MODEL);
  useCenterTabs.getState().setActive(CHAT_TAB);
  await useChat.getState().sendTo(sessionId, prompt, []);
}

export async function askInstallHelp(agent: AgentCli, tab: CenterTab): Promise<void> {
  const ws = useApp.getState().workspace?.id;
  if (!ws) throw new Error("no open project");
  const { tailXterm } = await import("@/features/terminal/xtermRegistry");
  const prompt = installHelpPrompt(agent, tab.command ?? agent.install_command ?? "", tab.exitCode, tailXterm(tab.id));
  if (useCloud.getState().account) {
    pending = null;
    await send(ws, prompt);
    return;
  }
  // Signed out: the chat shows its sign-in gate; the request goes out by
  // itself once the sign-in succeeds.
  pending = { workspaceId: ws, prompt, at: Date.now() };
  await useChat.getState().newSession(ws);
  useCenterTabs.getState().setActive(CHAT_TAB);
}
