/** Terminal and agent-CLI tabs in the Chat layout's centre column. Tabs
 *  belong to their project: switching projects parks them (their processes
 *  keep running and their output keeps arriving in the xterm registry) and
 *  switching back restores them. They end when closed, when their project
 *  is closed or removed, or when the app quits. The tab list is saved, so
 *  after a restart each project's tabs come back the first time it is
 *  shown, agent CLIs continuing their last conversation (`resume_args`).
 *  Terminals a paired phone opens join their project's tabs too (same PTY,
 *  shown at the phone's size until restarted here). */
import { create } from "zustand";
import { api, events, type AgentCli, type RemoteTerminalEvent } from "@/lib/ipc";
import { onWorkspaceRemoved, useApp } from "./app";
import { t } from "@/lib/i18n";

export const CHAT_TAB = "chat";

export interface CenterTab {
  id: string;
  title: string;
  /** Agent CLI command; absent for a plain shell. */
  command?: string;
  agentId?: string;
  /** Opened with the agent's bypass-permission flags. */
  bypass?: boolean;
  exited: boolean;
  error?: string;
  /** Opened from a paired phone; its size follows the phone. */
  remote?: boolean;
  /** Runs an agent's installer; not saved, and the agent list is checked
   *  again when it ends. */
  install?: boolean;
  /** Agent id an install tab installs. */
  installFor?: string;
  /** Exit status of the process (null: killed by a signal / unknown). */
  exitCode?: number | null;
}

interface ParkedTabs {
  tabs: CenterTab[];
  activeId: string;
}

interface CenterTabsState {
  /** Tabs of the open project. */
  tabs: CenterTab[];
  activeId: string;
  /** Tabs of the other projects, by workspace id. */
  parked: Record<string, ParkedTabs>;
  /** Installed state by agent id; `null` until detected. */
  installed: Record<string, boolean> | null;
  setActive: (id: string) => void;
  openTerminal: () => Promise<void>;
  openAgent: (agent: AgentCli, bypass?: boolean) => Promise<void>;
  /** Run the agent's `install_command` in a tab (after the user confirmed). */
  installAgent: (agent: AgentCli) => Promise<void>;
  restart: (id: string) => Promise<void>;
  close: (id: string) => Promise<void>;
  detectInstalled: () => Promise<void>;
  /** Park the open project's tabs and show `workspaceId`'s. */
  switchProject: (from: string | null, to: string | null) => void;
  /** Kill a project's tabs (open or parked). */
  killProject: (workspaceId: string) => void;
  /** Show a terminal a phone opened as a tab of its project. */
  adoptRemote: (e: RemoteTerminalEvent) => void;
}

// xterm.js stays out of the initial bundle until a tab is opened.
const registry = () => import("@/features/terminal/xtermRegistry");

const newTabId = () => `center-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function spawn(tab: CenterTab, command = tab.command) {
  const reg = await registry();
  reg.ensureXterm(tab.id, useApp.getState().settings.terminal_font_size);
  await api.terminalCreate(tab.id, 80, 24, command, tab.title, !!tab.bypass);
  reg.ptyCreated(tab.id);
}

let exitListening = false;

/** Saved tabs: what reopens after a restart. */
const STORAGE_KEY = "jcode:center-tabs";
type SavedTab = Pick<CenterTab, "id" | "title" | "command" | "agentId" | "bypass">;
type SavedProjects = Record<string, { tabs: SavedTab[]; activeId: string }>;

function loadSaved(): SavedProjects {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** Projects with saved tabs not shown yet in this run. */
const unrestored: SavedProjects = loadSaved();

/** Phone-opened tabs of projects neither open nor parked yet; they join the
 *  project's tabs when it is shown. */
const adopted: Record<string, CenterTab[]> = {};

const toSaved = (t: CenterTab): SavedTab => ({
  id: t.id,
  title: t.title,
  command: t.command,
  agentId: t.agentId,
  bypass: t.bypass,
});

/** The command that continues a restored agent tab's last conversation:
 *  `<command> <resume_args> <bypass flags>` from the current preset, or
 *  the tab's own command when the agent has no resume arguments. */
function resumeCommand(tab: CenterTab): string | undefined {
  if (!tab.agentId) return tab.command;
  const agent = useApp.getState().settings.agent_clis.find((a) => a.id === tab.agentId);
  const resume = agent?.resume_args?.trim();
  if (!agent || !resume) return tab.command;
  const flags = tab.bypass ? agent.bypass_args?.trim() : "";
  return [agent.command, resume, flags].filter(Boolean).join(" ");
}

export const useCenterTabs = create<CenterTabsState>((set, get) => {
  // Exit events also reach tabs of parked projects.
  const patch = (id: string, p: Partial<CenterTab>) =>
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)),
      parked: Object.fromEntries(
        Object.entries(s.parked).map(([ws, v]) => [
          ws,
          { ...v, tabs: v.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) },
        ]),
      ),
    }));

  const kill = (ids: string[]) => {
    for (const id of ids) void api.terminalKill(id).catch(() => {});
    if (ids.length) void registry().then((r) => ids.forEach(r.disposeXterm));
  };

  const listenExit = () => {
    if (!exitListening) {
      exitListening = true;
      void events.terminalExit((e) => {
        patch(e.terminal_id, { exited: true, exitCode: e.code });
        const s = get();
        const all = [...s.tabs, ...Object.values(s.parked).flatMap((p) => p.tabs)];
        if (all.some((t) => t.id === e.terminal_id && t.install)) {
          set({ installed: null });
          void get().detectInstalled();
        }
      });
    }
  };

  /** Start the processes of tabs restored from the saved list. */
  const respawn = (tabs: CenterTab[]) => {
    listenExit();
    for (const tab of tabs) {
      const command = resumeCommand(tab);
      void registry()
        .then((r) => {
          r.ensureXterm(tab.id, useApp.getState().settings.terminal_font_size);
          r.writeXterm(
            tab.id,
            `\x1b[90m[restored after restart${command !== tab.command ? ", continuing the last conversation" : ""}]\x1b[0m\r\n`,
          );
          return spawn(tab, command);
        })
        .catch((e) => patch(tab.id, { exited: true, error: String(e) }));
    }
  };

  const open = async (tab: CenterTab) => {
    listenExit();
    set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
    try {
      await spawn(tab);
    } catch (e) {
      patch(tab.id, { exited: true, error: String(e) });
    }
  };

  return {
    tabs: [],
    activeId: CHAT_TAB,
    parked: {},
    installed: null,

    setActive: (activeId) => set({ activeId }),

    openTerminal: () => {
      const n = get().tabs.filter((t) => !t.command).length + 1;
      return open({ id: newTabId(), title: `shell ${n}`, exited: false });
    },

    openAgent: (agent, bypass = false) => {
      const flags = bypass ? agent.bypass_args?.trim() : "";
      return open({
        id: newTabId(),
        title: agent.name,
        command: flags ? `${agent.command} ${flags}` : agent.command,
        agentId: agent.id,
        bypass: !!flags,
        exited: false,
      });
    },

    installAgent: (agent) => {
      const command = agent.install_command?.trim();
      if (!command) return Promise.resolve();
      return open({
        id: newTabId(),
        title: t("Install {name}", { name: agent.name }),
        command,
        install: true,
        installFor: agent.id,
        exited: false,
      });
    },

    restart: async (id) => {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab) return;
      // A restarted phone tab is a desktop tab: sized by the desktop.
      patch(id, { exited: false, error: undefined, remote: false, exitCode: undefined });
      const r = await registry();
      r.unfixXterm(id);
      r.writeXterm(id, "\r\n\x1b[90m[restarted]\x1b[0m\r\n");
      try {
        await spawn(tab);
      } catch (e) {
        patch(id, { exited: true, error: String(e) });
      }
    },

    close: async (id) => {
      await api.terminalKill(id).catch(() => {});
      (await registry()).disposeXterm(id);
      set((s) => {
        const idx = s.tabs.findIndex((t) => t.id === id);
        const tabs = s.tabs.filter((t) => t.id !== id);
        const activeId = s.activeId !== id ? s.activeId : idx > 0 ? tabs[idx - 1].id : CHAT_TAB;
        return { tabs, activeId };
      });
    },

    detectInstalled: async () => {
      const agents = useApp.getState().settings.agent_clis;
      let found: boolean[] = [];
      try {
        found = await api.detectAgentClis(agents.map((a) => a.command));
      } catch {
        // Unknown: every agent shows as not installed but stays clickable.
      }
      set({ installed: Object.fromEntries(agents.map((a, i) => [a.id, found[i] ?? false])) });
    },

    switchProject: (from, to) => {
      // First visit since a restart: bring back the saved tabs.
      const saved = to && !get().parked[to] ? unrestored[to] : undefined;
      if (to) delete unrestored[to];
      const restored: ParkedTabs | undefined = saved && {
        tabs: saved.tabs.map((t) => ({ ...t, exited: false })),
        activeId: saved.tabs.some((t) => t.id === saved.activeId) ? saved.activeId : CHAT_TAB,
      };
      set((s) => {
        const parked = { ...s.parked };
        if (from && s.tabs.length) parked[from] = { tabs: s.tabs, activeId: s.activeId };
        let next = restored ?? (to ? parked[to] : undefined) ?? { tabs: [], activeId: CHAT_TAB };
        if (to) delete parked[to];
        if (to && adopted[to]) {
          next = { ...next, tabs: [...next.tabs, ...adopted[to]] };
          delete adopted[to];
        }
        return { parked, tabs: next.tabs, activeId: next.activeId };
      });
      if (restored?.tabs.length) respawn(restored.tabs);
    },

    killProject: (workspaceId) => {
      if (unrestored[workspaceId]) {
        delete unrestored[workspaceId];
        persist();
      }
      if (adopted[workspaceId]) {
        kill(adopted[workspaceId].map((t) => t.id));
        delete adopted[workspaceId];
      }
      const ws = useApp.getState().workspace;
      const s = get();
      if (ws?.id === workspaceId) {
        kill(s.tabs.map((t) => t.id));
        set({ tabs: [], activeId: CHAT_TAB });
      }
      const parked = s.parked[workspaceId];
      if (parked) {
        kill(parked.tabs.map((t) => t.id));
        const rest = { ...s.parked };
        delete rest[workspaceId];
        set({ parked: rest });
      }
    },

    adoptRemote: (e) => {
      const s = get();
      const known = (tabs: CenterTab[]) => tabs.some((t) => t.id === e.terminal_id);
      if (known(s.tabs) || Object.values(s.parked).some((p) => known(p.tabs))) return;
      listenExit();
      const tab: CenterTab = {
        id: e.terminal_id,
        title: e.title,
        command: e.command ?? undefined,
        agentId: e.agent_id ?? undefined,
        bypass: e.bypass,
        exited: false,
        remote: true,
      };
      void registry()
        .then((r) => r.joinXterm(tab.id, useApp.getState().settings.terminal_font_size))
        .catch(() => {});
      // Added without switching to it: the user may be typing on the desktop.
      if (useApp.getState().workspace?.id === e.workspace_id) set({ tabs: [...s.tabs, tab] });
      else if (s.parked[e.workspace_id]) {
        const p = s.parked[e.workspace_id];
        set({ parked: { ...s.parked, [e.workspace_id]: { ...p, tabs: [...p.tabs, tab] } } });
      } else (adopted[e.workspace_id] ??= []).push(tab);
    },
  };
});

void events.remoteTerminal((e) => useCenterTabs.getState().adoptRemote(e));

// Tabs follow their project: switching parks them, closing the project
// (workspace → none) kills them. The detection cache follows the agent list.
useApp.subscribe((s, prev) => {
  const from = prev.workspace?.id ?? null;
  const to = s.workspace?.id ?? null;
  if (from !== to) {
    if (from && !to) useCenterTabs.getState().killProject(from);
    else useCenterTabs.getState().switchProject(from, to);
  } else if (s.settings.agent_clis !== prev.settings.agent_clis) {
    useCenterTabs.setState({ installed: null });
  }
});

onWorkspaceRemoved((id) => useCenterTabs.getState().killProject(id));

/** Save every project's tabs (shown, parked, and not yet restored). */
function persist() {
  const s = useCenterTabs.getState();
  const projects: SavedProjects = { ...unrestored };
  for (const [ws, p] of Object.entries(s.parked))
    projects[ws] = { tabs: p.tabs.filter((t) => !t.install).map(toSaved), activeId: p.activeId };
  const current = useApp.getState().workspace?.id;
  if (current) projects[current] = { tabs: s.tabs.filter((t) => !t.install).map(toSaved), activeId: s.activeId };
  for (const [ws, p] of Object.entries(projects)) if (!p.tabs.length) delete projects[ws];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
}

useCenterTabs.subscribe((s, prev) => {
  if (s.tabs !== prev.tabs || s.activeId !== prev.activeId || s.parked !== prev.parked) persist();
});
