/** Settings: appearance, permissions, usage dashboard, privacy & data. */
import { useEffect, useState } from "react";
import {
  Cloud,
  BarChart3,
  Bot,
  Coins,
  Database,
  Download,
  Eye,
  EyeOff,
  Keyboard,
  Palette,
  ShieldCheck,
  BookOpen,
  Trash2, Plug, ArrowUpCircle, Smartphone } from "lucide-react";
import { api, type UsageSummary } from "@/lib/ipc";
import { useApp } from "@/stores/app";
import { Button, Field, inputClass } from "@/components/ui";
import { formatCost, formatTokens } from "@/lib/format";
import { AgentCliSettings } from "./AgentCliSettings";
import { SkillsSettings } from "./SkillsSettings";
import { McpSettings } from "./McpSettings";
import { UpdateSettings } from "./UpdateSettings";
import { RemoteSettings } from "./RemoteSettings";
import { CloudSettings } from "./CloudSettings";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { LANGS, t, useLang, type Lang } from "@/lib/i18n";
import { confirmAction } from "@/lib/confirm";

const SHORTCUTS: [string, string][] = [
  ["⌘K / Ctrl+K", "Command palette"],
  ["⌘S / Ctrl+S", "Save active file"],
  ["⌘+ / ⌘− / ⌘0 (Ctrl+ / Ctrl− / Ctrl+0)", "Zoom in / out / reset"],
  ["Enter", "Send message (chat input)"],
  ["Shift+Enter", "Newline in chat input"],
];

/** Projects trusted for code intelligence, each with a remove button. */
function TrustedProjects() {
  const roots = useApp((s) => s.settings.lsp_trusted_projects);
  const [error, setError] = useState<string | null>(null);
  const remove = async (root: string) => {
    setError(null);
    try {
      useApp.setState({ settings: await api.lspUntrustProject(root) });
    } catch (e) {
      setError(String(e));
    }
  };
  if (roots.length === 0) return <p className="text-[12px] text-neutral-500">{t("No trusted projects.")}</p>;
  return (
    <div className="rounded-[5px] border border-neutral-200 dark:border-neutral-800">
      {roots.map((root) => (
        <div
          key={root}
          className="flex items-center gap-2 border-b border-neutral-200 px-2.5 py-1.5 last:border-b-0 dark:border-neutral-800"
        >
          <span title={root} className="min-w-0 flex-1 truncate font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
            {root}
          </span>
          <button
            title={t("Stop trusting this project")}
            onClick={() => void remove(root)}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-red-500 dark:hover:bg-neutral-800"
          >
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      {error && <p className="px-2.5 py-1.5 text-[11px] text-red-500">{error}</p>}
    </div>
  );
}

export function SettingsPage() {
  const { settings, updateSettings } = useApp();
  const lang = useLang((s) => s.lang);
  const zoom = useApp((s) => s.zoom);
  const zoomIn = useApp((s) => s.zoomIn);
  const zoomOut = useApp((s) => s.zoomOut);
  const resetZoom = useApp((s) => s.resetZoom);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dataDir, setDataDir] = useState<string>("");
  const [credBackend, setCredBackend] = useState<string>("");

  const switchCredStorage = async (target: "file" | "keychain") => {
    const label = target === "keychain" ? t("OS keychain") : t("local file (0600)");
    if (
      !await confirmAction(
        t("Move stored API keys to the {label}?", { label }) +
          "\n\n" +
          t("Existing keys are migrated automatically.") +
          " " +
          (target === "keychain"
            ? t("Note: macOS may ask for your login password once when moving keys into the keychain (unsigned builds).")
            : t("The local file never triggers password prompts.")),
      )
    ) {
      return;
    }
    try {
      const n = await api.switchCredentialStorage(target);
      setMessage(
        n > 0
          ? t("Moved {n} API key(s) to the {label}.", { n, label })
          : t("Credential storage set to {label}.", { label }),
      );
      setCredBackend(await api.getCredentialBackend());
    } catch (e) {
      setMessage(t("Switch failed: {error}", { error: String(e) }));
    }
  };

  const refreshUsage = async () => setUsage(await api.usageSummary());
  useEffect(() => {
    void refreshUsage();
    void api.getDataDir().then(setDataDir).catch(() => {});
    void api.getCredentialBackend().then(setCredBackend).catch(() => {});
  }, []);

  const maxDay = Math.max(1, ...(usage?.by_day.map((d) => d.input_tokens + d.output_tokens) ?? [1]));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center border-b border-neutral-200 px-4 dark:border-neutral-800">
        <h1 className="flex items-center gap-2.5 font-display text-[19px] font-semibold tracking-tight">
          <Palette size={16} className="text-accent-500" /> {t("Usage & Settings")}
        </h1>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-5xl space-y-8">
          {/* JenderalCode Cloud AI */}
          <section id="cloud">
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Cloud size={13} /> JenderalCode Cloud AI
            </h2>
            <CloudSettings />
          </section>

          {/* Updates */}
          <section id="updates">
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <ArrowUpCircle size={13} /> {t("Updates")}
            </h2>
            <UpdateSettings />
          </section>

          {/* Remote control */}
          <section id="remote">
            <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Smartphone size={13} /> {t("Remote control")}
            </h2>
            <p className="mb-3 text-[12px] text-neutral-500">
              {t(
                "Chat with your sessions and answer approvals from your phone, through a relay server. Messages are end-to-end encrypted between this desktop and the phones you pair here; the relay only forwards them. Approvals from the phone cover one action at a time, and sessions with full access stay desktop-only.",
              )}
            </p>
            <RemoteSettings />
          </section>

          {/* Usage */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <BarChart3 size={13} /> {t("Usage")}
            </h2>
            {usage ? (
              <>
                <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <StatCard label={t("Input tokens")} value={formatTokens(usage.total_input)} />
                  <StatCard label={t("Output tokens")} value={formatTokens(usage.total_output)} />
                  <StatCard label={t("Est. cost")} value={formatCost(usage.total_cost)} />
                  <StatCard label={t("Sessions")} value={String(usage.sessions)} />
                </div>
                {usage.by_day.length > 0 && (
                  <div className="mb-4 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
                    <div className="mb-2 text-[12px] font-medium text-neutral-500">
                      {t("Tokens per day (last 30 days)")}
                    </div>
                    <div className="flex h-28 items-end gap-1">
                      {usage.by_day.map((d) => {
                        const total = d.input_tokens + d.output_tokens;
                        return (
                          <div
                            key={d.day}
                            title={t("{day}: {tokens} in+out", { day: d.day, tokens: formatTokens(total) }) + (d.cost_estimate ? ` · ${formatCost(d.cost_estimate)}` : "")}
                            className="min-w-2 flex-1 bg-accent-500/75 transition-colors hover:bg-accent-400"
                            style={{ height: `${(total / maxDay) * 100}%` }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
                {usage.by_provider.length > 0 && (
                  <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
                    <div className="mb-2 text-[12px] font-medium text-neutral-500">{t("By provider")}</div>
                    {usage.by_provider.map((p) => (
                      <div key={p.provider_id} className="flex items-center justify-between py-1 text-xs">
                        <span className="font-mono text-neutral-500">{p.provider_id}</span>
                        <span className="flex gap-4 text-neutral-500">
                          <span>↑{formatTokens(p.input_tokens)}</span>
                          <span>↓{formatTokens(p.output_tokens)}</span>
                          <span className="w-16 text-right">{formatCost(p.cost_estimate)}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="text-xs text-neutral-500">{t("Loading usage…")}</div>
            )}
          </section>

          {/* Appearance */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Eye size={13} /> {t("Appearance")}
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("Language")}>
                <select
                  className={inputClass}
                  value={lang}
                  onChange={(e) => useLang.getState().setLang(e.target.value as Lang)}
                >
                  {LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Theme")}>
                <select
                  className={inputClass}
                  value={settings.theme}
                  onChange={(e) => void updateSettings({ theme: e.target.value })}
                >
                  <option value="dark">{t("Dark")}</option>
                  <option value="light">{t("Light")}</option>
                  <option value="system">{t("System")}</option>
                </select>
              </Field>
              <Field label={t("Show hidden files in explorer")}>
                <select
                  className={inputClass}
                  value={settings.show_hidden_files ? "yes" : "no"}
                  onChange={(e) => void updateSettings({ show_hidden_files: e.target.value === "yes" })}
                >
                  <option value="no">{t("No (recommended)")}</option>
                  <option value="yes">{t("Yes")}</option>
                </select>
              </Field>
              <Field
                label={t("Editor word wrap")}
                hint={t("Wrap long lines down to the next row instead of scrolling left/right. Applies immediately.")}
              >
                <select
                  className={inputClass}
                  value={settings.editor_word_wrap ? "wrap" : "nowrap"}
                  onChange={(e) => void updateSettings({ editor_word_wrap: e.target.value === "wrap" })}
                >
                  <option value="wrap">{t("Wrap long lines (recommended)")}</option>
                  <option value="nowrap">{t("No wrap — horizontal scroll")}</option>
                </select>
              </Field>
              <Field
                label={t("Editor code intelligence")}
                hint={t("Completions, hover docs, error squiggles and go to definition (F12 or ⌘/Ctrl+click) from the same language servers the agent uses.")}
              >
                <select
                  className={inputClass}
                  value={settings.editor_lsp ? "on" : "off"}
                  onChange={(e) => void updateSettings({ editor_lsp: e.target.value === "on" })}
                >
                  <option value="on">On (recommended)</option>
                  <option value="off">{t("Off")}</option>
                </select>
              </Field>
              <Field
                label={t("Trusted projects")}
                hint={t("Code intelligence and the project's own formatter setup run only in these projects, because they run project code (build scripts, npm packages, formatter config). Trust a project from the notice in its editor.")}
              >
                <TrustedProjects />
              </Field>
              <Field
                label={t("Format on save")}
                hint={t("Format the file (Shift+Alt+F) before saving: the project's Prettier, the language server, or gofmt / rustfmt / ruff / black. Untrusted projects get Prettier without their config, gofmt, rustfmt, ruff or black.")}
              >
                <select
                  className={inputClass}
                  value={settings.editor_format_on_save ? "on" : "off"}
                  onChange={(e) => void updateSettings({ editor_format_on_save: e.target.value === "on" })}
                >
                  <option value="off">{t("Off")}</option>
                  <option value="on">{t("On")}</option>
                </select>
              </Field>
              <Field label={t("Editor font size")}>
                <input
                  type="number"
                  min={10}
                  max={20}
                  className={inputClass}
                  value={settings.editor_font_size}
                  onChange={(e) => void updateSettings({ editor_font_size: Number(e.target.value) })}
                />
              </Field>
              <Field label={t("Terminal font size")}>
                <input
                  type="number"
                  min={10}
                  max={20}
                  className={inputClass}
                  value={settings.terminal_font_size}
                  onChange={(e) => void updateSettings({ terminal_font_size: Number(e.target.value) })}
                />
              </Field>
            </div>
            <Field
              label={t("Zoom")}
              hint={t("Keyboard: {zoom} to zoom, {reset} to reset. The chosen zoom is remembered.", {
                zoom: navigator.platform.toUpperCase().includes("MAC") ? "⌘+ / ⌘−" : "Ctrl+ / Ctrl−",
                reset: navigator.platform.toUpperCase().includes("MAC") ? "⌘0" : "Ctrl+0",
              })}
            >
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => void zoomOut()} disabled={zoom <= 0.7}>
                  −
                </Button>
                <span className="w-14 text-center font-mono text-xs">
                  {Math.round(zoom * 100)}%
                </span>
                <Button size="sm" onClick={() => void zoomIn()} disabled={zoom >= 1.6}>
                  +
                </Button>
                <Button size="sm" onClick={() => void resetZoom()} disabled={zoom === 1}>
                  {t("Reset")}
                </Button>
              </div>
            </Field>
          </section>

          {/* Skills */}
          <section id="skills">
            <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <BookOpen size={13} /> {t("Skills")}
            </h2>
            <p className="mb-3 text-[12px] text-neutral-500">
              {t("Packaged instructions the agent loads when a task matches (brainstorming, planning, debugging, …). Type")}
              <code className="mx-1 font-mono">/</code>{t("in the chat to run one directly.")}
            </p>
            <SkillsSettings />
          </section>

          {/* MCP servers */}
          <section id="mcp">
            <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Plug size={13} /> {t("MCP servers")}
            </h2>
            <p className="mb-3 text-[12px] text-neutral-500">
              {t(
                "Model Context Protocol servers give the agent extra tools: a browser (Playwright), your Laravel app (Laravel Boost), hosted services. Servers run in the open project; the agent asks before each tool call unless you allow MCP tools for the session or use full access. Not available in Plan and Review modes.",
              )}
            </p>
            <McpSettings />
          </section>

          {/* Agent CLIs */}
          <section id="agent-clis">
            <h2 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Bot size={13} /> {t("Agent CLIs")}
            </h2>
            <p className="mb-3 text-[12px] text-neutral-500">
              {t(
                "Shown in the + menu of the chat column. Each command runs in a terminal tab through your login shell, so it uses your PATH and the CLI's own login. Bypass flags are added only when you choose \"bypass\" in the menu; the agent then runs without asking before edits or commands.",
              )}
            </p>
            <AgentCliSettings />
          </section>

          {/* Permissions */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <ShieldCheck size={13} /> {t("Default permission policy")}
            </h2>
            <Field
              label={t("Policy for new sessions")}
              hint={t("Applies to new sessions; per-session policy can be changed in Agent Studio profiles.")}
            >
              <select
                className={inputClass}
                value={settings.default_policy_mode}
                onChange={(e) =>
                  void updateSettings({ default_policy_mode: e.target.value as "safe" | "balanced" | "yolo" })
                }
              >
                <option value="safe">{t("Safe — ask before writes, deletions, commands")}</option>
                <option value="balanced">{t("Balanced — auto-apply file edits")}</option>
                <option value="yolo">{t("Yolo — auto-approve inside workspace")}</option>
              </select>
            </Field>
            <Field
              label={t("Max agent steps per turn")}
              hint={t("How many model ↔ tool round-trips one message may take. When reached, the agent pauses and you can press Continue.")}
            >
              <input
                type="number"
                min={1}
                max={500}
                className={`${inputClass} w-32`}
                value={settings.max_iterations}
                onChange={(e) =>
                  void updateSettings({ max_iterations: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })
                }
              />
            </Field>
            <Field
              label={t("Language-server diagnostics")}
              hint={t("After the agent edits a TypeScript/JavaScript, PHP, Python, Rust or Go file, errors from a language server are sent back to it so it can fix them.")}
            >
              <select
                className={inputClass}
                value={settings.lsp_diagnostics ? "on" : "off"}
                onChange={(e) => void updateSettings({ lsp_diagnostics: e.target.value === "on" })}
              >
                <option value="on">On (recommended)</option>
                <option value="off">{t("Off")}</option>
              </select>
            </Field>
            {(settings.lsp_diagnostics || settings.editor_lsp) && (
              <Field
                label={t("Missing language servers")}
                hint={t("Servers on your PATH are used first. Otherwise vtsls, intelephense or pyright can be downloaded and run with npx (needs Node.js); Rust and Go need rust-analyzer / gopls installed.")}
              >
                <select
                  className={inputClass}
                  value={settings.lsp_auto_download ? "download" : "skip"}
                  onChange={(e) => void updateSettings({ lsp_auto_download: e.target.value === "download" })}
                >
                  <option value="download">{t("Download with npx when needed")}</option>
                  <option value="skip">{t("Only use installed servers")}</option>
                </select>
              </Field>
            )}
          </section>

          {/* Shortcuts */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Keyboard size={13} /> {t("Keyboard shortcuts")}
            </h2>
            <div className="rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between py-1 text-xs">
                  <span className="text-neutral-500">{t(v)}</span>
                  <kbd className="rounded border border-neutral-300 px-1.5 py-0.5 font-mono text-[11px] dark:border-neutral-700">
                    {k}
                  </kbd>
                </div>
              ))}
            </div>
          </section>

          {/* Privacy & data */}
          <section>
            <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <Database size={13} /> {t("Privacy & data")}
            </h2>
            <div className="space-y-3 rounded-md border border-neutral-200 p-4 text-xs leading-relaxed text-neutral-500 dark:border-neutral-800">
              <p className="flex gap-2">
                <EyeOff size={14} className="mt-0.5 shrink-0" />
                <span>
                  {t(
                    "Your project files stay on this machine. Only the conversation context (your messages, attached files, and file contents the agent reads) is sent to the AI provider you selected — directly from this app, with no JenderalCode server in between.",
                  )}
                </span>
              </p>
              <p className="flex gap-2">
                <Coins size={14} className="mt-0.5 shrink-0" />
                <span>
                  {t(
                    "API keys are stored outside the database and are never written to logs — by default in a file only your user can read (permission 0600), so using the app never asks for your computer password. You can move them to the OS keychain (macOS Keychain / Windows Credential Manager / Secret Service) below.",
                  )}
                  {credBackend && (
                    <>
                      {" "}
                      {t("Current storage:")}{" "}
                      <b>{credBackend === "os-keychain" ? t("OS keychain") : t("local file (0600)")}</b>.
                    </>
                  )}
                </span>
              </p>
              <Field
                label={t("API key storage")}
                hint={t("Local file: no password prompts (recommended for this build). OS keychain: strongest isolation, but unsigned builds may ask for your login password once per app launch.")}
              >
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant={settings.credential_storage !== "keychain" ? "primary" : "secondary"}
                    onClick={() => void switchCredStorage("file")}
                  >
                    {t("Local file (0600)")}
                  </Button>
                  <Button
                    size="sm"
                    variant={settings.credential_storage === "keychain" ? "primary" : "secondary"}
                    onClick={() => void switchCredStorage("keychain")}
                  >
                    {t("OS keychain")}
                  </Button>
                </div>
              </Field>
              <p className="flex gap-2">
                <Database size={14} className="mt-0.5 shrink-0" />
                <span>
                  {t("Chat history, tool runs, and usage are stored locally in SQLite. You can export or delete them at any time below.")}
                  {dataDir && (
                    <>
                      {" "}
                      {t("Data directory:")} <code className="font-mono">{dataDir}</code>
                    </>
                  )}
                </span>
              </p>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                onClick={async () => {
                  const target = await saveDialog({
                    title: t("Export history"),
                    defaultPath: "jenderalcode-history.json",
                    filters: [{ name: "JSON", extensions: ["json"] }],
                  });
                  if (typeof target === "string") {
                    await api.exportHistory(target);
                    setMessage(t("Exported to {path}", { path: target }));
                  }
                }}
              >
                <Download size={12} /> {t("Export history")}
              </Button>
              <Field label="">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    className={`${inputClass} w-28`}
                    placeholder={t("days")}
                    onChange={(e) => localStorage.setItem("jcode:retention-days", e.target.value)}
                  />
                  <Button
                    onClick={async () => {
                      const days = parseInt(localStorage.getItem("jcode:retention-days") ?? "30", 10);
                      if (!Number.isFinite(days) || days < 1) return;
                      if (!await confirmAction(t("Delete sessions not touched in the last {days} days?", { days }))) return;
                      const n = await api.applyRetention(days);
                      await updateSettings({ retention_days: days });
                      setMessage(t("Deleted {n} session(s) older than {days} days.", { n, days }));
                      void refreshUsage();
                    }}
                  >
                    {t("Apply retention")}
                  </Button>
                </div>
              </Field>
              <Button
                variant="danger"
                onClick={async () => {
                  if (!await confirmAction(t("Delete ALL session history? This cannot be undone."))) return;
                  const n = await api.clearHistory();
                  setMessage(t("Deleted {n} session(s).", { n }));
                  void refreshUsage();
                }}
              >
                <Trash2 size={12} /> {t("Clear all history")}
              </Button>
            </div>
            {message && <div className="mt-2 text-[12px] text-emerald-500">{message}</div>}
          </section>
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}
