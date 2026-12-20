import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { en, type Messages } from "./en";
import { updateSettings, useSettings } from "../storage/settings";

type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}`;
}[keyof T & string];

export type MessageKey = Paths<Messages>;
export type Vars = Record<string, string | number>;

/** Add a locale here (and a matching file) to support another language. */
export const locales: Record<string, { label: string; messages: Messages }> = {
  en: { label: "English", messages: en },
};
export const DEFAULT_LOCALE = "en";

function lookup(messages: Messages, key: string): string | undefined {
  let cur: unknown = messages;
  for (const part of key.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

interface I18n {
  locale: string;
  t: (key: MessageKey, vars?: Vars) => string;
  setLocale: (locale: string) => void;
  formatDate: (ts: number) => string;
}

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const { locale: saved } = useSettings();
  const locale = saved in locales ? saved : DEFAULT_LOCALE;

  const t = useCallback(
    (key: MessageKey, vars?: Vars) => {
      const raw = lookup(locales[locale].messages, key) ?? lookup(en, key) ?? key;
      return vars ? raw.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : raw;
    },
    [locale],
  );

  const value = useMemo<I18n>(
    () => ({
      locale,
      t,
      setLocale: (l) => updateSettings({ locale: l }),
      formatDate: (ts) =>
        new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(ts),
    }),
    [locale, t],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n must be used inside <I18nProvider>");
  return v;
}
