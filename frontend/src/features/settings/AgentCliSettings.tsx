/** Edit the agent CLIs shown in the chat column's "+" menu. Text fields save
 *  on blur; toggles, removals and additions save immediately. */
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { AgentCli } from "@/lib/ipc";
import { useApp } from "@/stores/app";
import { Button, IconButton, Toggle, inputClass } from "@/components/ui";
import { t } from "@/lib/i18n";

export function AgentCliSettings() {
  const agents = useApp((s) => s.settings.agent_clis);
  const [draft, setDraft] = useState<AgentCli[]>(agents);
  useEffect(() => setDraft(agents), [agents]);

  const save = (next: AgentCli[]) =>
    void useApp.getState().updateSettings({ agent_clis: next });
  const edit = (i: number, p: Partial<AgentCli>) =>
    setDraft((d) => d.map((a, j) => (j === i ? { ...a, ...p } : a)));

  return (
    <div className="space-y-1.5">
      {draft.map((a, i) => (
        <div key={a.id} className="space-y-1">
          <div className="flex items-center gap-2">
            <Toggle
              checked={a.enabled}
              onChange={(enabled) =>
                save(draft.map((x, j) => (j === i ? { ...x, enabled } : x)))
              }
            />
            <div className="w-36 shrink-0">
              <input
                className={inputClass}
                value={a.name}
                placeholder={t("Name")}
                onChange={(e) => edit(i, { name: e.target.value })}
                onBlur={() => save(draft)}
              />
            </div>
            <div className="min-w-0 flex-1">
              <input
                className={`${inputClass} font-mono`}
                value={a.command}
                placeholder="command --flags"
                onChange={(e) => edit(i, { command: e.target.value })}
                onBlur={() => save(draft)}
              />
            </div>
            <div className="w-52 shrink-0">
              <input
                className={`${inputClass} font-mono`}
                value={a.bypass_args ?? ""}
                placeholder={t("bypass flags (optional)")}
                title={t("Appended when you open the agent with bypass permissions")}
                onChange={(e) => edit(i, { bypass_args: e.target.value })}
                onBlur={() => save(draft)}
              />
            </div>
            <div className="w-36 shrink-0">
              <input
                className={`${inputClass} font-mono`}
                value={a.resume_args ?? ""}
                placeholder={t("resume args")}
                title={t("Used when a tab is restored after the app restarts, to continue the last conversation (e.g. --continue)")}
                onChange={(e) => edit(i, { resume_args: e.target.value })}
                onBlur={() => save(draft)}
              />
            </div>
            <IconButton
              title={t("Remove")}
              onClick={() => save(draft.filter((_, j) => j !== i))}
            >
              <Trash2 size={12} />
            </IconButton>
          </div>
          <div className="flex items-center gap-2 pl-[3.25rem] pr-8">
            <span className="eyebrow w-14 shrink-0">{t("install")}</span>
            <input
              className={`${inputClass} font-mono`}
              value={a.install_command ?? ""}
              placeholder={t("install command (optional), offered in the + menu when the agent is not found")}
              title={t("Runs in a terminal tab after you confirm it, when the agent's program is not found")}
              onChange={(e) => edit(i, { install_command: e.target.value })}
              onBlur={() => save(draft)}
            />
          </div>
        </div>
      ))}
      <Button
        size="sm"
        onClick={() =>
          save([
            ...draft,
            {
              id: `custom-${Date.now().toString(36)}`,
              name: t("New agent"),
              command: "",
              enabled: true,
              bypass_args: null,
              resume_args: null,
              install_command: null,
            },
          ])
        }
      >
        <Plus size={12} /> {t("Add agent")}
      </Button>
    </div>
  );
}
