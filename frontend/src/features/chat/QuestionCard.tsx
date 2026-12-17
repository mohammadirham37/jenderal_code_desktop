/** The agent's `question` tool call: options to pick (one or several), a
 *  free-text "Other" answer, Submit/Dismiss. While the tool run is running
 *  the agent waits for `answerQuestion`; afterwards the card stays in the
 *  history with the answers. */
import { useState } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import { api, type AgentQuestion, type ToolRunRecord } from "@/lib/ipc";
import { Button } from "@/components/ui";
import { t } from "@/lib/i18n";

function parseQuestions(value: unknown): AgentQuestion[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((q) => typeof q?.question === "string")
    .map((q) => ({
      question: q.question,
      header: typeof q.header === "string" ? q.header : undefined,
      options: Array.isArray(q.options)
        ? q.options.filter((o: unknown) => typeof (o as { label?: unknown })?.label === "string")
        : [],
      multiple: q.multiple === true,
    }));
}

/** Label used for a question in the run's result summary
 *  (`question::format_answers`: one `label: answer` line per question). */
const summaryLabel = (q: AgentQuestion) => (q.header?.trim() ? q.header : q.question);

export function QuestionCard({ run }: { run: ToolRunRecord }) {
  const questions = parseQuestions(run.args?.questions);
  const pending = run.status === "running";
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => questions.map(() => ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (qi: number, label: string) => {
    const multiple = questions[qi].multiple;
    setPicked((p) =>
      p.map((sel, i) => {
        if (i !== qi) return sel;
        if (sel.includes(label)) return sel.filter((l) => l !== label);
        return multiple ? [...sel, label] : [label];
      }),
    );
    if (!multiple) setOther((o) => o.map((t, i) => (i === qi ? "" : t)));
  };

  const typeOther = (qi: number, text: string) => {
    setOther((o) => o.map((t, i) => (i === qi ? text : t)));
    if (!questions[qi].multiple && text.trim()) setPicked((p) => p.map((sel, i) => (i === qi ? [] : sel)));
  };

  const answers = questions.map((_, i) => [...picked[i], ...(other[i].trim() ? [other[i].trim()] : [])]);
  const complete = answers.every((a) => a.length > 0);

  const send = async (value: string[][] | null) => {
    setBusy(true);
    setError(null);
    try {
      await api.answerQuestion(run.session_id, run.id, value);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const answerLines = (run.result_summary ?? "").split("\n");
  const answeredWith = (q: AgentQuestion) => {
    const prefix = `${summaryLabel(q)}: `;
    return answerLines.find((l) => l.startsWith(prefix))?.slice(prefix.length) ?? null;
  };
  const dismissed = run.status === "success" && run.result_summary === "Dismissed";

  return (
    <div
      className={`my-1.5 rounded-md border p-3 ${
        pending
          ? "ticks border-accent-500/50 bg-accent-500/5"
          : "border-neutral-200 dark:border-neutral-800"
      }`}
    >
      <div className="mb-2 flex items-center gap-2">
        <CircleHelp size={13} className="shrink-0 text-accent-600 dark:text-accent-400" />
        <span className="eyebrow">{pending ? t("The agent asks") : t("Question")}</span>
        {!pending && (
          <span className="ml-auto text-[12px] text-neutral-500">
            {dismissed
              ? t("Dismissed")
              : run.status === "success"
                ? t("Answered")
                : run.status === "cancelled"
                  ? t("Cancelled")
                  : run.status === "error"
                    ? t("Invalid question")
                    : run.status.replace("_", " ")}
          </span>
        )}
      </div>
      <div className="space-y-3">
        {questions.map((q, qi) => {
          const answer = pending ? null : answeredWith(q);
          return (
            <div key={qi}>
              {q.header && <div className="mb-0.5 font-mono text-[12px] uppercase text-neutral-500">{q.header}</div>}
              <div className="text-[14px] font-medium text-neutral-900 dark:text-neutral-100">{q.question}</div>
              {pending ? (
                <>
                  {q.options.length > 0 && (
                    <div className="mt-1.5 flex flex-col gap-1">
                      {q.options.map((o) => {
                        const on = picked[qi].includes(o.label);
                        return (
                          <button
                            key={o.label}
                            disabled={busy}
                            onClick={() => toggle(qi, o.label)}
                            className={`flex items-start gap-2 rounded-[4px] border px-2 py-1.5 text-left text-[13.5px] transition-colors ${
                              on
                                ? "border-accent-500 bg-accent-500/10"
                                : "border-neutral-200 hover:border-neutral-400 dark:border-neutral-800 dark:hover:border-neutral-600"
                            }`}
                          >
                            <span
                              className={`mt-[3px] flex h-3 w-3 shrink-0 items-center justify-center border ${
                                q.multiple ? "rounded-[3px]" : "rounded-full"
                              } ${on ? "border-accent-500 bg-accent-500 text-white dark:text-neutral-950" : "border-neutral-400 dark:border-neutral-600"}`}
                            >
                              {on && <Check size={9} strokeWidth={3} />}
                            </span>
                            <span className="min-w-0">
                              <span className="font-medium">{o.label}</span>
                              {o.description && (
                                <span className="block text-[13px] text-neutral-500">{o.description}</span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    value={other[qi]}
                    disabled={busy}
                    onChange={(e) => typeOther(qi, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && complete && !busy) void send(answers);
                    }}
                    placeholder={q.options.length ? t("Other…") : t("Your answer…")}
                    className="mt-1.5 w-full rounded-[4px] border border-neutral-200 bg-white px-2 py-1 text-[13.5px] outline-none focus:border-accent-500 dark:border-neutral-800 dark:bg-neutral-900"
                  />
                </>
              ) : (
                answer !== null && (
                  <div className="mt-0.5 text-[13.5px] text-accent-700 dark:text-accent-300">→ {answer}</div>
                )
              )}
            </div>
          );
        })}
      </div>
      {pending && (
        <div className="mt-3 flex items-center gap-1.5">
          <Button variant="primary" size="sm" disabled={busy || !complete} onClick={() => void send(answers)}>
            <Check size={11} /> {t("Submit")}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void send(null)}>
            <X size={11} /> {t("Dismiss")}
          </Button>
          {questions.some((q) => q.multiple) && (
            <span className="ml-auto text-[12px] text-neutral-500">{t("Square boxes allow several answers")}</span>
          )}
        </div>
      )}
      {error && <div className="mt-2 text-[13px] text-red-500">{error}</div>}
      {run.status === "error" && run.error && (
        <div className="mt-2 whitespace-pre-wrap font-mono text-[12px] text-red-500">{run.error}</div>
      )}
    </div>
  );
}
