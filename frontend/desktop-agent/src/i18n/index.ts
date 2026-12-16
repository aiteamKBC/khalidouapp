// Small i18n for the spec 022 screens only (Assessments, Profile). The choice
// is stored in localStorage and shared by both screens; the rest of the
// tracker is unchanged and stays English.
import { useSyncExternalStore } from "react";
import { ar } from "./ar.ts";
import { en, type MessageKey } from "./en.ts";

export type Language = "en" | "ar";
export type { MessageKey };

const STORAGE_KEY = "khaliduo.screenLanguage";
const tables: Record<Language, Record<MessageKey, string>> = { en, ar };
const listeners = new Set<() => void>();

function readStored(): Language {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

let current: Language = readStored();

export function setLanguage(language: Language) {
  current = language === "ar" ? "ar" : "en";
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, current);
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function translate(
  language: Language,
  key: MessageKey,
  vars?: Record<string, string | number | null | undefined>,
): string {
  const template = tables[language][key] ?? en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined || value === null ? match : String(value);
  });
}

function locale(language: Language) {
  // Latin digits in Arabic keep times and codes readable next to English data.
  return language === "ar" ? "ar-u-nu-latn" : "en-GB";
}

export function formatDate(language: Language, value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale(language), { day: "numeric", month: "short", year: "numeric" }).format(date);
}

export function formatDateTime(language: Language, value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale(language), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function useT() {
  const language = useSyncExternalStore(subscribe, () => current, () => "en" as Language);
  return {
    language,
    dir: language === "ar" ? ("rtl" as const) : ("ltr" as const),
    t: (key: MessageKey, vars?: Record<string, string | number | null | undefined>) => translate(language, key, vars),
    date: (value: string | null | undefined) => formatDate(language, value),
    dateTime: (value: string | null | undefined) => formatDateTime(language, value),
    setLanguage,
  };
}
