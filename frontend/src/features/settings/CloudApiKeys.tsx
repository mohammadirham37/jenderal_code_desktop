/** API keys of the JenderalCode Cloud AI account for other AI agents
 *  (Claude Code, OpenCode, Kilo Code, …), with setup snippets. Keys are
 *  managed only here (the router's web page points members to the app); they
 *  share the account's request allowance. Backend: `cloud_*_api_key(s)`
 *  → `/api/desktop/keys` (docs/CLOUD_API.md). */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { api, type CloudApiKey, type CloudApiKeys as KeyList } from "@/lib/ipc";
import { Button, Spinner, inputClass } from "@/components/ui";
import { confirmAction } from "@/lib/confirm";
import { t } from "@/lib/i18n";
import { CLOUD_BASE_URL, CLOUD_DEFAULT_MODEL } from "@/lib/cloud";

const KEY_PLACEHOLDER = "YOUR_API_KEY";
const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

type Agent = { id: string; label: string; steps: string[]; code?: (key: string, model: string) => string };

function agents(): Agent[] {
  const v1 = `${CLOUD_BASE_URL}/v1`;
  return [
    {
      id: "claude",
      label: "Claude Code",
      steps: [
        t("Claude Code uses the Anthropic format, so the base URL has no /v1."),
        isWindows
          ? t("Run these lines in PowerShell, then start claude in the same window.")
          : t("Run these lines in your terminal, then start claude in the same terminal."),
        t("They apply to that terminal only, so your normal Claude Code sign-in stays as it is."),
      ],
      code: (k, m) =>
        isWindows
          ? [
              `$env:ANTHROPIC_BASE_URL="${CLOUD_BASE_URL}"`,
              `$env:ANTHROPIC_AUTH_TOKEN="${k}"`,
              `$env:ANTHROPIC_MODEL="${m}"`,
              `$env:ANTHROPIC_DEFAULT_OPUS_MODEL="${m}"`,
              `$env:ANTHROPIC_DEFAULT_SONNET_MODEL="${m}"`,
              `$env:ANTHROPIC_DEFAULT_HAIKU_MODEL="${m}"`,
              `$env:CLAUDE_CODE_SUBAGENT_MODEL="${m}"`,
              "claude",
            ].join("\n")
          : [
              `export ANTHROPIC_BASE_URL=${CLOUD_BASE_URL}`,
              `export ANTHROPIC_AUTH_TOKEN=${k}`,
              `export ANTHROPIC_MODEL=${m}`,
              `export ANTHROPIC_DEFAULT_OPUS_MODEL=${m}`,
              `export ANTHROPIC_DEFAULT_SONNET_MODEL=${m}`,
              `export ANTHROPIC_DEFAULT_HAIKU_MODEL=${m}`,
              `export CLAUDE_CODE_SUBAGENT_MODEL=${m}`,
              "claude",
            ].join("\n"),
    },
    {
      id: "opencode",
      label: "OpenCode",
      steps: [
        isWindows
          ? t("Put this in %USERPROFILE%\\.config\\opencode\\opencode.json (or opencode.json in a project folder).")
          : t("Put this in ~/.config/opencode/opencode.json (or opencode.json in a project folder)."),
        t("If the file already has content, merge the provider entry into it."),
        t("Start opencode; the JenderalCode Cloud AI model is selected (switch with /models)."),
      ],
      code: (k, m) =>
        JSON.stringify(
          {
            $schema: "https://opencode.ai/config.json",
            model: `jenderalcode/${m}`,
            provider: {
              jenderalcode: {
                npm: "@ai-sdk/openai-compatible",
                name: "JenderalCode Cloud AI",
                options: { baseURL: v1, apiKey: k },
                models: { [m]: { name: m } },
              },
            },
          },
          null,
          2,
        ),
    },
    {
      id: "other",
      label: t("Other apps"),
      steps: [
        t("Kilo Code, Cline, Roo Code, Continue, Zed, chat apps and SDKs: choose the OpenAI-compatible provider type."),
        t("Fill in these three values."),
      ],
      code: (k, m) => `Provider : OpenAI Compatible\nBase URL : ${v1}\nAPI key  : ${k}\nModel    : ${m}`,
    },
    {
      id: "codex",
      label: "Codex",
      steps: [
        t("Codex only speaks the OpenAI Responses API since early 2026, which JenderalCode Cloud AI does not offer yet."),
        t("Use Claude Code or OpenCode for now, or open Codex from the + menu in a terminal tab with your own OpenAI account."),
      ],
    },
  ];
}

export function CloudApiKeys({ models }: { models: string[] }) {
  const [list, setList] = useState<KeyList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // the key just created (full text, shown until dismissed)
  const [fresh, setFresh] = useState<{ id: number; text: string } | null>(null);
  // full keys fetched for copying, by id (kept in memory only)
  const [plain, setPlain] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [agentId, setAgentId] = useState("claude");
  const [guideKey, setGuideKey] = useState<number | null>(null);
  const modelList = models.length ? models : [CLOUD_DEFAULT_MODEL];
  const [model, setModel] = useState(modelList[0]);

  const load = useCallback(async () => {
    try {
      setList(await api.cloudApiKeys());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const keys = list?.keys ?? [];
  const max = list?.max_keys ?? 5;
  const shownKey: CloudApiKey | undefined = keys.find((k) => k.id === guideKey) ?? keys[0];
  const AGENTS = useMemo(agents, []);
  const agent = AGENTS.find((a) => a.id === agentId) ?? AGENTS[0];

  const flash = (label: string) => {
    setCopied(label);
    setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
  };

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(label);
    } catch {
      setError(t("Could not copy; select the text and copy it yourself."));
    }
  };

  const fullKey = async (k: CloudApiKey) => {
    if (plain[k.id]) return plain[k.id];
    const text = await api.cloudRevealApiKey(k.id);
    setPlain((p) => ({ ...p, [k.id]: text }));
    return text;
  };

  const copyKey = async (k: CloudApiKey) => {
    try {
      await copy(`key-${k.id}`, await fullKey(k));
    } catch (e) {
      setError(String(e));
    }
  };

  const create = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy("create");
    setError(null);
    try {
      const r = await api.cloudCreateApiKey(n);
      setPlain((p) => ({ ...p, [r.key.id]: r.plaintext }));
      setFresh({ id: r.key.id, text: r.plaintext });
      setGuideKey(r.key.id);
      setName("");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (k: CloudApiKey) => {
    if (!(await confirmAction(t("Delete the API key \"{name}\"? Agents that use it stop working right away.", { name: k.name })))) return;
    setBusy(`revoke-${k.id}`);
    setError(null);
    try {
      await api.cloudRevokeApiKey(k.id);
      if (fresh?.id === k.id) setFresh(null);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const copySnippet = async () => {
    if (!agent.code) return;
    try {
      const key = shownKey ? await fullKey(shownKey) : KEY_PLACEHOLDER;
      await copy("snippet", agent.code(key, model));
    } catch (e) {
      setError(String(e));
    }
  };

  const shownText = agent.code?.(shownKey ? `${shownKey.prefix}••••••••` : KEY_PLACEHOLDER, model);

  return (
    <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <div className="eyebrow">{t("API keys for other AI agents")}</div>
        {list && <span className="font-mono text-[11px] text-neutral-500">{keys.length} / {max}</span>}
      </div>
      <p className="mb-3 text-[12px] text-neutral-500">
        {t("Use JenderalCode Cloud AI in Claude Code, OpenCode, Kilo Code and other agents. Every key uses this account's requests, so the allowance is shared. Keep keys secret like a password.")}
      </p>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <input
          className={inputClass}
          value={name}
          maxLength={40}
          placeholder={t("Key name, e.g. OpenCode laptop")}
          onChange={(e) => setName(e.target.value)}
          disabled={!list || keys.length >= max}
        />
        <Button type="submit" variant="primary" disabled={!name.trim() || busy !== null || !list || keys.length >= max}>
          {busy === "create" ? <Spinner /> : <Plus size={12} />} {t("Create key")}
        </Button>
      </form>
      {list && keys.length >= max && (
        <p className="mt-1.5 text-[11px] text-neutral-500">{t("You have the maximum of {n} keys. Delete one you no longer use to create another.", { n: max })}</p>
      )}

      {fresh && (
        <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800/70 dark:bg-amber-950/30">
          <div className="mb-1.5 text-[12px] font-medium text-amber-800 dark:text-amber-300">
            {t("Your new key. Copy it now and paste it into your agent's settings.")}
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded bg-white px-2 py-1.5 font-mono text-[12px] dark:bg-neutral-950">{fresh.text}</code>
            <Button size="sm" onClick={() => void copy("fresh", fresh.text)}>
              {copied === "fresh" ? <Check size={12} /> : <Copy size={12} />} {t("Copy")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              {t("Done")}
            </Button>
          </div>
        </div>
      )}

      {!list && !error && (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-neutral-500">
          <Spinner /> {t("Loading…")}
        </div>
      )}

      {keys.length > 0 && (
        <div className="mt-3 divide-y divide-neutral-200 rounded-md border border-neutral-200 text-[12px] dark:divide-neutral-800 dark:border-neutral-800">
          {keys.map((k) => (
            <div key={k.id} className="flex items-center gap-3 px-3 py-2">
              <KeyRound size={13} className="shrink-0 text-neutral-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{k.name}</div>
                <div className="truncate font-mono text-[11px] text-neutral-500">
                  {k.prefix}… · {t("created {date}", { date: day(k.created_at) })} ·{" "}
                  {k.last_used_at
                    ? t("last used {date} · {n} requests in 30 days", { date: day(k.last_used_at), n: k.requests_30d })
                    : t("not used yet")}
                </div>
              </div>
              {k.has_secret && (
                <Button size="sm" title={t("Copy the full key")} onClick={() => void copyKey(k)}>
                  {copied === `key-${k.id}` ? <Check size={12} /> : <Copy size={12} />} {t("Copy")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                title={t("Delete this key")}
                disabled={busy !== null}
                onClick={() => void revoke(k)}
              >
                {busy === `revoke-${k.id}` ? <Spinner /> : <Trash2 size={12} />}
              </Button>
            </div>
          ))}
        </div>
      )}
      {list && keys.length === 0 && <p className="mt-3 text-[12px] text-neutral-500">{t("No API keys yet.")}</p>}

      {error && <p className="mt-2 text-[12px] text-red-500">{error}</p>}

      <div className="mt-4">
        <div className="eyebrow mb-2">{t("Set up an agent")}</div>
        <div className="mb-2 flex flex-wrap gap-1">
          {AGENTS.map((a) => (
            <button
              key={a.id}
              onClick={() => setAgentId(a.id)}
              className={`rounded-[5px] border px-2.5 py-1 text-[12px] transition-colors ${
                a.id === agent.id
                  ? "border-accent-500 bg-accent-50 text-accent-800 dark:bg-accent-950/40 dark:text-accent-200"
                  : "border-neutral-200 text-neutral-600 hover:border-neutral-400 dark:border-neutral-800 dark:text-neutral-400"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
        {agent.code && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]">
            {keys.length > 1 && (
              <select
                className={`${inputClass} w-auto`}
                value={shownKey?.id ?? ""}
                onChange={(e) => setGuideKey(Number(e.target.value))}
                aria-label={t("Key")}
              >
                {keys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
            )}
            {modelList.length > 1 && (
              <select className={`${inputClass} w-auto`} value={model} onChange={(e) => setModel(e.target.value)} aria-label={t("Model")}>
                {modelList.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <ol className="mb-2 list-decimal space-y-0.5 pl-5 text-[12px] text-neutral-600 dark:text-neutral-400">
          {agent.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {shownText && (
          <div className="relative">
            <pre className="overflow-x-auto rounded-md bg-neutral-100 p-3 pr-20 font-mono text-[11.5px] leading-relaxed dark:bg-neutral-900">{shownText}</pre>
            <Button size="sm" className="absolute right-2 top-2" onClick={() => void copySnippet()}>
              {copied === "snippet" ? <Check size={12} /> : <Copy size={12} />} {shownKey ? t("Copy with key") : t("Copy")}
            </Button>
          </div>
        )}
        {shownText && !shownKey && (
          <p className="mt-1.5 text-[11px] text-neutral-500">{t("Create a key first; \"Copy with key\" then fills it in for you.")}</p>
        )}
      </div>
    </div>
  );
}
