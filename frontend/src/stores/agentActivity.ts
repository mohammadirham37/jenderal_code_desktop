/** Which AI agents are working, per project, for the project list and the
 *  centre tab strip.
 *
 *  - Built-in agent: a session is working from its first non-idle
 *    `chat://status` until `idle` (events arrive for every session, also of
 *    projects not shown).
 *  - Agent-CLI tabs (Claude Code, Codex, …): there is no status channel, so
 *    a tab counts as working while its output keeps flowing (spinners and
 *    streamed text redraw several times a second) for longer than a single
 *    redraw burst, and as finished after `QUIET_MS` without output. Output
 *    right after the user typed is the echo of their keys and is ignored.
 *
 *  Work that finishes in a project that is not shown, or in a tab that is
 *  not the active one, is marked "done" until the user looks at it. */
import { create } from "zustand";
import { api, events, type RemoteAgentActivity } from "@/lib/ipc";
import { useApp } from "./app";
import { CHAT_TAB, useCenterTabs, type CenterTab } from "./centerTabs";
import { useChat } from "./chat";
import { t } from "@/lib/i18n";

/** Without output for this long, a working agent tab counts as finished. */
const QUIET_MS = 3000;
/** Output must keep coming for this long before a tab counts as working, so
 *  one redraw (a resize, a focus change) does not. */
const SUSTAIN_MS = 700;
/** …and arrive in at least this many chunks (a spinner sends many). */
const SUSTAIN_CHUNKS = 5;
/** Output this soon after a key press is its echo. */
const ECHO_MS = 400;

interface AgentActivityState {
  /** Agent-CLI tabs whose output is flowing. */
  busyTabs: Record<string, true>;
  /** Built-in agent sessions with a running turn → their workspace id. */
  busySessions: Record<string, string>;
  /** Projects where an agent finished while another project was shown. */
  doneProjects: Record<string, true>;
  /** Agent tabs that finished while not the active tab. */
  doneTabs: Record<string, true>;
}

export const useAgentActivity = create<AgentActivityState>(() => ({
  busyTabs: {},
  busySessions: {},
  doneProjects: {},
  doneTabs: {},
}));

const set = useAgentActivity.setState;
const get = useAgentActivity.getState;

/** Where an agent tab lives: its workspace id, or null when unknown. */
function findTab(id: string): { tab: CenterTab; workspaceId: string | null } | null {
  const s = useCenterTabs.getState();
  const own = s.tabs.find((t) => t.id === id);
  if (own) return { tab: own, workspaceId: useApp.getState().workspace?.id ?? null };
  for (const [ws, p] of Object.entries(s.parked)) {
    const tab = p.tabs.find((t) => t.id === id);
    if (tab) return { tab, workspaceId: ws };
  }
  return null;
}

/** Mark finished work as unseen unless the user is looking at it. */
function finished(workspaceId: string | null, tabId?: string) {
  const current = useApp.getState().workspace?.id ?? null;
  if (workspaceId && workspaceId !== current) {
    set((s) => ({ doneProjects: { ...s.doneProjects, [workspaceId]: true } }));
  }
  if (tabId && (workspaceId !== current || useCenterTabs.getState().activeId !== tabId)) {
    set((s) => ({ doneTabs: { ...s.doneTabs, [tabId]: true } }));
  }
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

// ---- agent-CLI tabs -------------------------------------------------------

const firstOutput = new Map<string, number>();
const chunks = new Map<string, number>();
const lastOutput = new Map<string, number>();
const lastInput = new Map<string, number>();

/** Called by the xterm registry for every key the user sends to a terminal. */
export function noteTerminalInput(id: string) {
  lastInput.set(id, Date.now());
}

function tabStopped(id: string) {
  firstOutput.delete(id);
  lastOutput.delete(id);
  chunks.delete(id);
  if (!get().busyTabs[id]) return;
  set((s) => ({ busyTabs: without(s.busyTabs, id) }));
  finished(findTab(id)?.workspaceId ?? null, id);
}

void events.terminalData((e) => {
  const id = e.terminal_id;
  const now = Date.now();
  if (now - (lastInput.get(id) ?? 0) < ECHO_MS) return;
  const found = findTab(id);
  if (!found || !found.tab.agentId || found.tab.install) return;
  const last = lastOutput.get(id) ?? 0;
  // Gaps of a second or more start a new run: separate redraws do not add up.
  if (now - last > 1000) {
    firstOutput.set(id, now);
    chunks.set(id, 0);
  }
  chunks.set(id, (chunks.get(id) ?? 0) + 1);
  lastOutput.set(id, now);
  const sustained = now - (firstOutput.get(id) ?? now) >= SUSTAIN_MS && (chunks.get(id) ?? 0) >= SUSTAIN_CHUNKS;
  if (!get().busyTabs[id] && sustained) {
    set((s) => ({ busyTabs: { ...s.busyTabs, [id]: true }, doneTabs: without(s.doneTabs, id) }));
  }
});

void events.terminalExit((e) => tabStopped(e.terminal_id));

setInterval(() => {
  const now = Date.now();
  for (const id of Object.keys(get().busyTabs)) {
    if (now - (lastOutput.get(id) ?? 0) > QUIET_MS || !findTab(id)) tabStopped(id);
  }
}, 1000);

// ---- built-in agent sessions ----------------------------------------------

/** Session → workspace, from the loaded session lists (all sessions are
 *  fetched once for a session the lists do not have, e.g. one a phone
 *  started in another project). */
const sessionWorkspace = new Map<string, string>();

async function workspaceOf(sessionId: string): Promise<string | null> {
  for (const s of useChat.getState().sessions) sessionWorkspace.set(s.id, s.workspace_id);
  if (!sessionWorkspace.has(sessionId)) {
    const all = await api.listSessions().catch(() => []);
    for (const s of all) sessionWorkspace.set(s.id, s.workspace_id);
  }
  return sessionWorkspace.get(sessionId) ?? null;
}

/** Latest status per session, so a lookup that resolves after the turn
 *  already ended does not mark it working again. */
const lastStatus = new Map<string, string>();

void events.chatStatus(async (e) => {
  const id = e.session_id;
  lastStatus.set(id, e.status);
  if (e.status === "idle") {
    const ws = get().busySessions[id];
    if (ws === undefined) return;
    set((s) => ({ busySessions: without(s.busySessions, id) }));
    finished(ws);
    return;
  }
  if (get().busySessions[id] !== undefined) return;
  const ws = await workspaceOf(id);
  if (ws && lastStatus.get(id) !== "idle") set((s) => ({ busySessions: { ...s.busySessions, [id]: ws } }));
});

// ---- seen -----------------------------------------------------------------

// Showing a project, or activating a tab, marks its finished work as seen.
useApp.subscribe((s, prev) => {
  const ws = s.workspace?.id;
  if (ws && ws !== prev.workspace?.id && get().doneProjects[ws]) {
    set((st) => ({ doneProjects: without(st.doneProjects, ws) }));
  }
});
useCenterTabs.subscribe((s, prev) => {
  if (s.activeId !== prev.activeId && s.activeId !== CHAT_TAB && get().doneTabs[s.activeId]) {
    set((st) => ({ doneTabs: without(st.doneTabs, s.activeId) }));
  }
});

// ---- per project ----------------------------------------------------------

export interface ProjectActivity {
  /** Labels of the agents working in the project ("Claude Code", "Chat: …"). */
  working: string[];
  done: boolean;
}

/** What is working in `workspaceId` (pass the stores' current state). */
export function projectActivity(
  workspaceId: string,
  activity: AgentActivityState,
  currentWorkspaceId: string | null,
  tabs: CenterTab[],
  parked: Record<string, { tabs: CenterTab[] }>,
  sessionTitle: (id: string) => string | undefined,
): ProjectActivity {
  const own = workspaceId === currentWorkspaceId ? tabs : (parked[workspaceId]?.tabs ?? []);
  const working = own.filter((t) => activity.busyTabs[t.id]).map((t) => t.title);
  for (const [sid, ws] of Object.entries(activity.busySessions)) {
    if (ws === workspaceId) working.push(t("Chat: {title}", { title: sessionTitle(sid) ?? t("agent") }));
  }
  return { working, done: !!activity.doneProjects[workspaceId] };
}

// ---- to the phone ---------------------------------------------------------

/** What is working, flat, for the remote-control phone (Rust
 *  `remote::AgentActivity`; the relay never sees it, §6.3 `activity`). */
function remoteActivity(): RemoteAgentActivity[] {
  const a = get();
  const ct = useCenterTabs.getState();
  const current = useApp.getState().workspace?.id ?? null;
  const out: RemoteAgentActivity[] = [];
  const tabsOf: [string | null, CenterTab[]][] = [
    [current, ct.tabs],
    ...Object.entries(ct.parked).map(([ws, p]) => [ws, p.tabs] as [string, CenterTab[]]),
  ];
  for (const [ws, tabs] of tabsOf) {
    if (!ws) continue;
    for (const t of tabs) {
      if (a.busyTabs[t.id]) out.push({ workspace_id: ws, kind: "agent", id: t.id, title: t.title });
    }
  }
  const sessions = useChat.getState().sessions;
  for (const [sid, ws] of Object.entries(a.busySessions)) {
    const title = sessions.find((x) => x.id === sid)?.title || "Chat";
    out.push({ workspace_id: ws, kind: "chat", id: sid, title });
  }
  return out;
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushed = "";
function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const items = remoteActivity();
    const key = JSON.stringify(items);
    if (key === lastPushed) return;
    lastPushed = key;
    void api.remoteSetActivity(items).catch(() => {
      lastPushed = "";
    });
  }, 300);
}
useAgentActivity.subscribe((s, prev) => {
  if (s.busyTabs !== prev.busyTabs || s.busySessions !== prev.busySessions) schedulePush();
});
