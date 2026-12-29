/** Agent Studio: create and edit agent profiles (prompt, tools, policy,
 *  default model). The tool list comes from the backend's catalog
 *  (`agent_tool_catalog`), so new tools show up here without a UI change. */
import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  ChevronDown,
  Copy,
  Info,
  Cpu,
  Lock,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  Zap,
} from "lucide-react";
import { useChat } from "@/stores/chat";
import { useApp } from "@/stores/app";
import { useProviders } from "@/stores/providers";
import { Badge, Button, EmptyState, Field, Modal, inputClass } from "@/components/ui";
import { api, type AgentProfile, type AgentToolInfo, type PolicyMode } from "@/lib/ipc";
import { confirmAction } from "@/lib/confirm";
import { t, tn } from "@/lib/i18n";
import { BUILTIN_PURPOSE } from "@/lib/agentProfiles";

const GUIDE_KEY = "jcode:agent-studio-guide";

const POLICY_HINT: Record<PolicyMode, string> = {
  safe: "Ask before every file write, deletion, and command (recommended).",
  balanced: "File edits inside the workspace apply immediately; commands and deletions still ask.",
  yolo: "Always allow: no prompts at all (including git push, sensitive files and files outside the project). Catastrophic commands, system folders and secret files outside the project remain blocked.",
};

const MODE_INFO: Record<AgentProfile["mode"], { label: string; hint: string; tone: "accent" | "blue" | "amber" | "neutral" }> = {
  build: { label: "Build", hint: "Implements changes: every tool the profile allows.", tone: "accent" },
  plan: { label: "Plan", hint: "Read-only: write tools and commands are blocked whatever the list says.", tone: "blue" },
  review: { label: "Review", hint: "Read-only inspection: write tools and commands are blocked.", tone: "amber" },
  custom: { label: "Custom", hint: "Exactly the tools you pick below.", tone: "neutral" },
};

/** Pseudo-entry for MCP servers' tools (allowlist value `mcp`). */
const MCP_TOOL: AgentToolInfo = {
  name: "mcp",
  group: "Other",
  description: "Tools from connected MCP servers (Settings → MCP).",
  read_only: false,
};

const GROUP_ORDER = ["Files", "Search", "Shell", "Git", "Web", "Code intelligence", "Planning", "Agents", "Other"];

const emptyProfile = (): AgentProfile => ({
  id: crypto.randomUUID(),
  name: "",
  mode: "custom",
  system_prompt: "",
  allowed_tools: null,
  policy_mode: "safe",
  provider_id: null,
  model_id: null,
  built_in: false,
  created_at: 0,
});

export function AgentStudio() {
  const profiles = useChat((s) => s.profiles);
  const { loadProfiles, saveAgentProfile, deleteAgentProfile } = useChat.getState();
  const [editing, setEditing] = useState<AgentProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<AgentToolInfo[]>([]);
  const [query, setQuery] = useState("");
  const [guideOpen, setGuideOpen] = useState(() => localStorage.getItem(GUIDE_KEY) !== "closed");
  const toggleGuide = () =>
    setGuideOpen((o) => {
      localStorage.setItem(GUIDE_KEY, o ? "closed" : "open");
      return !o;
    });

  useEffect(() => {
    void loadProfiles();
    void api
      .agentToolCatalog()
      .then((tools) => setCatalog([...tools, MCP_TOOL]))
      .catch(() => setCatalog([MCP_TOOL]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toolNames = useMemo(() => catalog.map((t) => t.name), [catalog]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? profiles.filter((p) => `${p.name} ${p.mode} ${p.system_prompt}`.toLowerCase().includes(q)) : profiles;
  }, [profiles, query]);

  const save = async () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      setError(t("Name is required."));
      return;
    }
    if (editing.allowed_tools && editing.allowed_tools.length === 0) {
      setError(t("Pick at least one tool, or allow all of them."));
      return;
    }
    await saveAgentProfile({ ...editing, name: editing.name.trim() });
    setEditing(null);
    setError(null);
  };

  const duplicate = (p: AgentProfile) => {
    setEditing({ ...p, id: crypto.randomUUID(), name: t("{name} copy", { name: p.name }), built_in: false, mode: p.mode, created_at: 0 });
    setError(null);
  };

  const useInChat = async (p: AgentProfile) => {
    useApp.getState().setView("workspace");
    await useChat.getState().setAgent(p.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-neutral-200 px-4 dark:border-neutral-800">
        <h1 className="flex items-center gap-2.5 font-display text-[21px] font-semibold tracking-tight">
          <Bot size={16} className="text-accent-500" /> Agent Studio
        </h1>
        <span className="font-mono text-[12px] text-neutral-500">
          {tn(profiles.length, "{n} profile", "{n} profiles")} · {tn(Math.max(0, catalog.length - 1), "{n} tool", "{n} tools")}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div className="relative hidden sm:block">
            <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-neutral-500" />
            <input
              className={`${inputClass} h-7 w-52 pl-7`}
              placeholder={t("Search profiles…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditing(emptyProfile());
              setError(null);
            }}
          >
            <Plus size={12} /> {t("New profile")}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <StudioGuide open={guideOpen} onToggle={toggleGuide} />
        {profiles.length === 0 && <EmptyState icon={<Bot size={30} />} title={t("No agent profiles")} />}
        <div className="stagger grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p, i) => (
            <ProfileCard
              key={p.id}
              profile={p}
              index={i}
              catalog={catalog}
              onEdit={() => {
                setEditing({ ...p });
                setError(null);
              }}
              onDuplicate={() => duplicate(p)}
              onUse={() => void useInChat(p)}
              onDelete={async () => {
                if (await confirmAction(t("Delete profile {name}?", { name: p.name }))) await deleteAgentProfile(p.id);
              }}
            />
          ))}
        </div>
      </div>

      <Modal
        open={editing !== null}
        title={editing?.built_in ? t("Edit {name}", { name: editing.name }) : editing?.created_at ? t("Edit profile") : t("New agent profile")}
        onClose={() => setEditing(null)}
        wide
      >
        {editing && (
          <ProfileEditor
            profile={editing}
            catalog={catalog}
            toolNames={toolNames}
            onChange={setEditing}
            error={error}
            onCancel={() => setEditing(null)}
            onSave={() => void save()}
          />
        )}
      </Modal>
    </div>
  );
}

/** Collapsible explanation of profiles, modes and policies (open until the
 *  user hides it; remembered in localStorage). */
function StudioGuide({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <div className="mb-4 rounded-md border border-neutral-200 dark:border-neutral-800">
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[14px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-900"
        aria-expanded={open}
      >
        <Info size={13} className="text-accent-600 dark:text-accent-400" />
        {t("How Agent Studio works")}
        <ChevronDown size={12} className={`ml-auto text-neutral-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="grid gap-4 border-t border-neutral-200 px-4 py-3 text-[13.5px] leading-relaxed text-neutral-600 md:grid-cols-3 dark:border-neutral-800 dark:text-neutral-300">
          <div>
            <div className="eyebrow mb-1">{t("What a profile is")}</div>
            <p>
              {t(
                "A profile is a persona for the built-in chat: its instructions, its mode, the tools it may use, its permission policy and, if you want, its own model.",
              )}
            </p>
            <p className="mt-1.5">
              {t(
                "Pick one with the agent button next to the model in the chat (new chats start with Build), or click Use in chat here. You can switch at any time; the next message uses the new profile.",
              )}
            </p>
          </div>
          <div>
            <div className="eyebrow mb-1">{t("Modes")}</div>
            <ul className="space-y-1">
              <li>
                <b>Build</b>: {t("can edit files and run commands.")}
              </li>
              <li>
                <b>Plan</b>: {t("read-only; file changes and commands are blocked.")}
              </li>
              <li>
                <b>Review</b>: {t("read-only; file changes are blocked, commands such as tests may run.")}
              </li>
              <li>
                <b>Custom</b>: {t("exactly the tools you pick.")}
              </li>
            </ul>
          </div>
          <div>
            <div className="eyebrow mb-1">{t("Permission policy")}</div>
            <ul className="space-y-1">
              <li>
                <b>safe</b>: {t("asks before every file change, deletion and command.")}
              </li>
              <li>
                <b>balanced</b>: {t("edits inside the project apply at once; commands and deletions still ask.")}
              </li>
              <li>
                <b>yolo</b>: {t("never asks; dangerous commands stay blocked.")}
              </li>
            </ul>
            <p className="mt-1.5 text-neutral-500">
              {t(
                "Built-in profiles can be edited; Duplicate makes your own copy to adapt. Profiles apply to the built-in chat only, not to Claude Code, Codex or other agent tabs.",
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileCard({
  profile: p,
  index,
  catalog,
  onEdit,
  onDuplicate,
  onUse,
  onDelete,
}: {
  profile: AgentProfile;
  index: number;
  catalog: AgentToolInfo[];
  onEdit: () => void;
  onDuplicate: () => void;
  onUse: () => void;
  onDelete: () => void;
}) {
  const mode = MODE_INFO[p.mode];
  const tools = p.allowed_tools;
  const groups = useMemo(() => {
    const names = new Set(tools ?? catalog.map((t) => t.name));
    const out = new Map<string, number>();
    for (const t of catalog) if (names.has(t.name)) out.set(t.group, (out.get(t.group) ?? 0) + 1);
    return [...out.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
  }, [tools, catalog]);

  return (
    <div
      className="flex flex-col rounded-md border border-neutral-200 p-4 transition-colors hover:border-neutral-300 dark:border-neutral-800 dark:hover:border-neutral-700"
      style={{ ["--i" as string]: index }}
    >
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{p.name}</span>
        <Badge tone={mode.tone}>{p.mode}</Badge>
        {p.built_in && (
          <Badge tone="neutral">
            <Lock size={8} /> {t("built-in")}
          </Badge>
        )}
      </div>
      {p.built_in && BUILTIN_PURPOSE[p.id] && (
        <p className="mb-1.5 text-[13.5px] leading-relaxed text-neutral-800 dark:text-neutral-200">{t(BUILTIN_PURPOSE[p.id])}</p>
      )}
      <p
        className={`mb-3 text-[13px] leading-relaxed text-neutral-500 ${p.built_in && BUILTIN_PURPOSE[p.id] ? "line-clamp-2" : "line-clamp-3"}`}
        title={p.system_prompt}
      >
        {p.system_prompt || <span className="italic">{t("No system prompt")}</span>}
      </p>

      <div className="mb-3 space-y-1.5 text-[12px] text-neutral-500">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`flex items-center gap-1 ${p.policy_mode === "yolo" ? "text-amber-500" : ""}`}>
            {p.policy_mode === "yolo" ? <Zap size={10} /> : <ShieldCheck size={10} />} {p.policy_mode}
          </span>
          <span className="flex items-center gap-1">
            <Cpu size={10} /> {p.model_id ?? t("session's model")}
          </span>
          <span className="flex items-center gap-1">
            <Wrench size={10} /> {tools ? tn(tools.length, "{n} tool", "{n} tools") : t("all tools")}
          </span>
        </div>
        {groups.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {groups.map(([g, n]) => (
              <span
                key={g}
                className="rounded-[3px] border border-neutral-200 px-1.5 py-px font-mono text-[11px] dark:border-neutral-800"
              >
                {t(g)} {n}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-wrap gap-1.5">
        <Button size="sm" variant="primary" onClick={onUse} title={t("Use this profile in the open chat")}>
          <MessageSquarePlus size={11} /> {t("Use in chat")}
        </Button>
        <Button size="sm" onClick={onEdit}>
          <Pencil size={11} /> {t("Edit")}
        </Button>
        <Button size="sm" onClick={onDuplicate} title={t("Duplicate as a new profile")}>
          <Copy size={11} />
        </Button>
        {!p.built_in && (
          <Button variant="danger" size="sm" onClick={onDelete} title={t("Delete profile")}>
            <Trash2 size={11} />
          </Button>
        )}
      </div>
    </div>
  );
}

function ProfileEditor({
  profile: editing,
  catalog,
  toolNames,
  onChange,
  error,
  onCancel,
  onSave,
}: {
  profile: AgentProfile;
  catalog: AgentToolInfo[];
  toolNames: string[];
  onChange: (p: AgentProfile) => void;
  error: string | null;
  onCancel: () => void;
  onSave: () => void;
}) {
  const providers = useProviders();
  const all = !editing.allowed_tools;
  const selected = new Set(editing.allowed_tools ?? toolNames);
  const readOnlyMode = editing.mode === "plan" || editing.mode === "review";

  const grouped = useMemo(() => {
    const m = new Map<string, AgentToolInfo[]>();
    for (const t of catalog) m.set(t.group, [...(m.get(t.group) ?? []), t]);
    return [...m.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
  }, [catalog]);

  const setTools = (names: Set<string>) => {
    const list = toolNames.filter((n) => names.has(n));
    onChange({ ...editing, allowed_tools: list.length === toolNames.length ? null : list });
  };
  const toggle = (name: string) => {
    const next = new Set(selected);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setTools(next);
  };

  const modelValue = editing.provider_id && editing.model_id ? `${editing.provider_id}\u0000${editing.model_id}` : "";
  const enabled = providers.providers.filter((p) => p.enabled);

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("Name")}>
          <input
            className={inputClass}
            value={editing.name}
            autoFocus
            onChange={(e) => onChange({ ...editing, name: e.target.value })}
          />
        </Field>
        <Field label={t("Mode")} hint={t(MODE_INFO[editing.mode].hint)}>
          <select
            className={inputClass}
            value={editing.mode}
            disabled={editing.built_in}
            onChange={(e) => onChange({ ...editing, mode: e.target.value as AgentProfile["mode"] })}
          >
            <option value="build">{t("Build: implement features")}</option>
            <option value="plan">{t("Plan: read-only planning")}</option>
            <option value="review">{t("Review: read-only inspection")}</option>
            <option value="custom">{t("Custom")}</option>
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("Permission policy")} hint={t(POLICY_HINT[editing.policy_mode])}>
          <select
            className={inputClass}
            value={editing.policy_mode}
            onChange={(e) => onChange({ ...editing, policy_mode: e.target.value as PolicyMode })}
          >
            <option value="safe">{t("Safe: ask for everything")}</option>
            <option value="balanced">{t("Balanced: auto-apply file edits")}</option>
            <option value="yolo">{t("Full access: never ask")}</option>
          </select>
        </Field>
        <Field label={t("Default model")} hint={t("Picking this profile in chat switches the chat to this model.")}>
          <select
            className={inputClass}
            value={modelValue}
            onChange={(e) => {
              const [provider, model] = e.target.value ? e.target.value.split("\u0000") : [null, null];
              onChange({ ...editing, provider_id: provider, model_id: model });
            }}
          >
            <option value="">{t("Keep the chat's model")}</option>
            {enabled.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {providers.modelsOf(p.id).map((m) => (
                  <option key={m.id} value={`${p.id}\u0000${m.name}`}>
                    {m.display_name}
                  </option>
                ))}
              </optgroup>
            ))}
            {modelValue && !enabled.some((p) => p.id === editing.provider_id) && (
              <option value={modelValue}>{t("{model} (provider disabled)", { model: editing.model_id ?? "" })}</option>
            )}
          </select>
        </Field>
      </div>
      <Field
        label={t("System prompt")}
        hint={t("Appended with project context (file tree, git status, project instructions). {n} characters.", { n: editing.system_prompt.length })}
      >
        <textarea
          className={`${inputClass} h-40 resize-y font-mono`}
          value={editing.system_prompt}
          onChange={(e) => onChange({ ...editing, system_prompt: e.target.value })}
        />
      </Field>

      <div className="mb-3">
        <div className="mb-1.5 flex items-center gap-2">
          <span className="text-[13px] font-medium">{t("Tools")}</span>
          <span className="font-mono text-[12px] text-neutral-500">
            {all ? t("all") : `${selected.size}/${toolNames.length}`}
          </span>
          <div className="ml-auto flex gap-1">
            <Button size="sm" onClick={() => onChange({ ...editing, allowed_tools: null })} disabled={all}>
              {t("Allow all")}
            </Button>
            <Button
              size="sm"
              onClick={() => setTools(new Set(catalog.filter((t) => t.read_only).map((t) => t.name)))}
              title={t("Only tools that never change anything")}
            >
              {t("Read-only")}
            </Button>
          </div>
        </div>
        {readOnlyMode && (
          <p className="mb-2 text-[12px] text-sky-500">
            {t("{mode} mode blocks write tools and commands even if they are ticked here.", { mode: t(MODE_INFO[editing.mode].label) })}
          </p>
        )}
        <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
          {grouped.map(([group, tools]) => {
            const on = tools.filter((t) => selected.has(t.name)).length;
            return (
              <div key={group}>
                <button
                  className="eyebrow mb-1 flex w-full items-center gap-2 text-left hover:text-neutral-800 dark:hover:text-neutral-200"
                  title={t("Toggle the whole group")}
                  onClick={() => {
                    const next = new Set(selected);
                    for (const t of tools) {
                      if (on === tools.length) next.delete(t.name);
                      else next.add(t.name);
                    }
                    setTools(next);
                  }}
                >
                  {t(group)}
                  <span className="font-mono normal-case tracking-normal">
                    {on}/{tools.length}
                  </span>
                </button>
                <div className="grid gap-1 sm:grid-cols-2">
                  {tools.map((tool) => {
                    const checked = selected.has(tool.name);
                    const blocked = readOnlyMode && !tool.read_only;
                    return (
                      <label
                        key={tool.name}
                        className={`flex cursor-pointer items-start gap-2 rounded-[4px] border px-2 py-1.5 ${
                          checked
                            ? "border-accent-500/50 bg-accent-500/5"
                            : "border-neutral-200 dark:border-neutral-800"
                        } ${blocked ? "opacity-50" : ""}`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-[var(--color-accent-500)]"
                          checked={checked}
                          onChange={() => toggle(tool.name)}
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 font-mono text-[12.5px]">
                            {tool.name}
                            {tool.read_only && <span className="text-[11px] text-neutral-500">{t("read-only")}</span>}
                          </span>
                          <span className="block text-[12px] leading-snug text-neutral-500">{tool.name === MCP_TOOL.name ? t(tool.description) : tool.description}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {error && <div className="mb-2 text-[13px] text-red-500">{error}</div>}
      <div className="mt-2 flex justify-end gap-2">
        <Button onClick={onCancel}>{t("Cancel")}</Button>
        <Button variant="primary" onClick={onSave}>
          {t("Save profile")}
        </Button>
      </div>
    </>
  );
}
