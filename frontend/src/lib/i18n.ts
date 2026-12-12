/** UI language. English text is the key: `t("Save")` returns it as is in
 *  English and looks it up in `locales/id` for Indonesian. Placeholders are
 *  `{name}`: `t("Pushed {branch}.", { branch })`. Changing the language
 *  remounts the app (`main.tsx` keys the root on it), so plain `t()` calls in
 *  render need no subscription. Model output, file names, code and messages
 *  from the backend are never translated. */
import { create } from "zustand";
import { ID } from "@/locales/id";

export type Lang = "en" | "id";
export const LANGS: { code: Lang; label: string }[] = [
  { code: "en", label: "English" },
  { code: "id", label: "Bahasa Indonesia" },
];

const KEY = "jcode:lang";

function initial(): Lang {
  const saved = localStorage.getItem(KEY);
  return saved === "id" || saved === "en" ? saved : "en";
}

export const useLang = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: initial(),
  setLang: (lang) => {
    localStorage.setItem(KEY, lang);
    document.documentElement.lang = lang;
    set({ lang });
  },
}));
document.documentElement.lang = useLang.getState().lang;

export type Vars = Record<string, string | number>;

/** Translate `text` into the current language and fill `{placeholders}`.
 *  A `|context` suffix tells apart keys whose English is the same but whose
 *  translation differs (`t("Plan|cloud")` shows "Plan" in English); it is
 *  dropped when no translation is used. */
export function t(text: string, vars?: Vars): string {
  const tr = useLang.getState().lang === "id" ? ID[text] : undefined;
  const out = tr ?? (text.includes("|") ? text.slice(0, text.indexOf("|")) : text);
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
}

/** "1 file" / "3 files": picks the singular for n === 1 (English); the
 *  Indonesian entries usually share one form. */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  return t(n === 1 ? one : many, { n, ...vars });
}
