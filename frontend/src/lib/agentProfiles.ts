/** Built-in agent profiles: their display order (Build first, the default)
 *  and a one-line purpose shown in Agent Studio and the chat's agent menu.
 *  Ids match `agent-runtime::built_in_profiles`. Text is English and goes
 *  through `t()` where it is shown. */
import type { AgentProfile } from "@/lib/ipc";

export const BUILTIN_ORDER = ["build", "plan", "review", "debug", "research", "learn", "docs"];

export const BUILTIN_PURPOSE: Record<string, string> = {
  build: "Default. Writes and changes code for you: explores, edits files, runs tests and fixes what breaks.",
  plan: "Thinks before coding: reads the project and writes a step-by-step plan. Never changes files.",
  review: "Checks code for bugs, security issues and missing tests, and lists what to fix. Never changes files.",
  debug: "Hunts down a bug: reproduces it, finds the real cause, makes a small fix and proves it works.",
  research: "Looks things up in the project and on the web and answers with sources. Never changes files.",
  learn: "A patient tutor: explains code and concepts step by step, gives hints and exercises. Never changes files.",
  docs: "Writes and updates documentation: README, guides, comments and changelogs, based on the real code.",
};

/** Built-ins in their fixed order, then the user's own profiles by name. */
export function sortProfiles(profiles: AgentProfile[]): AgentProfile[] {
  const rank = (p: AgentProfile) => {
    const i = p.built_in ? BUILTIN_ORDER.indexOf(p.id) : -1;
    return p.built_in ? (i < 0 ? BUILTIN_ORDER.length : i) : BUILTIN_ORDER.length + 1;
  };
  return [...profiles].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
