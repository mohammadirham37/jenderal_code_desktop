/** "Ask JenderalCode AI for help" after an agent CLI failed to install:
 *  opens a new chat (on the Cloud model when signed in) with the install
 *  command, the OS and the end of the install tab's output, and sends it. */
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

export async function askInstallHelp(agent: AgentCli, tab: CenterTab): Promise<void> {
  const ws = useApp.getState().workspace?.id;
  if (!ws) throw new Error("no open project");
  const { tailXterm } = await import("@/features/terminal/xtermRegistry");
  const prompt = installHelpPrompt(agent, tab.command ?? agent.install_command ?? "", tab.exitCode, tailXterm(tab.id));
  const signedIn = !!useCloud.getState().account;
  const chat = useChat.getState();
  const sessionId = signedIn
    ? await chat.newSession(ws, undefined, CLOUD_PROVIDER_ID, CLOUD_DEFAULT_MODEL)
    : await chat.newSession(ws);
  useCenterTabs.getState().setActive(CHAT_TAB);
  // Without a Cloud sign-in the chat shows its sign-in gate instead.
  if (signedIn) await useChat.getState().sendTo(sessionId, prompt, []);
}
