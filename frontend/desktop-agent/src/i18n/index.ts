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

/** A formatter in `timeZone` (IANA, e.g. the company's); an unknown zone falls back to this computer's. */
function formatter(language: Language, options: Intl.DateTimeFormatOptions, timeZone?: string | null) {
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat(locale(language), { ...options, timeZone });
    } catch {
      // RangeError: not a zone this runtime knows.
    }
  }
  return new Intl.DateTimeFormat(locale(language), options);
}

export function formatDate(language: Language, value: string | null | undefined, timeZone?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return formatter(language, { day: "numeric", month: "short", year: "numeric" }, timeZone).format(date);
}

export function formatDateTime(language: Language, value: string | null | undefined, timeZone?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return formatter(
    language,
    { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
    timeZone,
  ).format(date);
}

export function useT() {
  const language = useSyncExternalStore(subscribe, () => current, () => "en" as Language);
  return {
    language,
    dir: language === "ar" ? ("rtl" as const) : ("ltr" as const),
    t: (key: MessageKey, vars?: Record<string, string | number | null | undefined>) => translate(language, key, vars),
    date: (value: string | null | undefined, timeZone?: string | null) => formatDate(language, value, timeZone),
    dateTime: (value: string | null | undefined, timeZone?: string | null) =>
      formatDateTime(language, value, timeZone),
    setLanguage,
  };
}
