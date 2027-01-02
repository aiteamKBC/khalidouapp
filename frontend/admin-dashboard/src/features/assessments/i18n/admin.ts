// Shared by the admin shell and its feature dictionaries. Retain the original
// storage key so the existing assessment preference survives the rollout.

import { useCallback, useSyncExternalStore } from "react";
import { adminAr } from "./admin-ar.ts";
import { adminEn, type AdminStrings } from "./admin-en.ts";

export type { AdminStrings };
export type AdminLanguage = "en" | "ar";

export const ADMIN_LANGUAGE_KEY = "khaliduo.assessments.adminLanguage";

export const parseAdminLanguage = (value: unknown): AdminLanguage => (value === "ar" ? "ar" : "en");

/** The English or Arabic copy of a page's strings. */
export const pickAdminStrings = <T>(language: AdminLanguage, english: T, arabic: T): T =>
  language === "ar" ? arabic : english;

/** The navigation's strings in this language. */
export const adminStrings = (language: AdminLanguage): AdminStrings =>
  pickAdminStrings(language, adminEn, adminAr);

/** dir/lang for a translated area's root element. */
export const adminAreaProps = (language: AdminLanguage) =>
  language === "ar" ? ({ dir: "rtl", lang: "ar" } as const) : ({ dir: "ltr", lang: "en" } as const);

// ---- shared choice (one value for every component on the page) -------------

const listeners = new Set<() => void>();

function readStored(): AdminLanguage {
  try {
    return parseAdminLanguage(globalThis.localStorage?.getItem(ADMIN_LANGUAGE_KEY));
  } catch {
    // Storage blocked (privacy mode): English.
    return "en";
  }
}

let current: AdminLanguage | null = null;

function snapshot(): AdminLanguage {
  if (current === null) current = readStored();
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed the choice.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== ADMIN_LANGUAGE_KEY) return;
    current = parseAdminLanguage(event.newValue);
    listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function setAdminLanguage(language: AdminLanguage) {
  current = language;
  try {
    globalThis.localStorage?.setItem(ADMIN_LANGUAGE_KEY, language);
  } catch {
    // Not saved; the choice still applies until the page reloads.
  }
  listeners.forEach((listener) => listener());
}

/** The chosen language (English on the server and before hydration) and its setter. */
export function useAdminLanguage() {
  const language = useSyncExternalStore(subscribe, snapshot, () => "en" as AdminLanguage);
  const setLanguage = useCallback((next: AdminLanguage) => setAdminLanguage(next), []);
  return { language, setLanguage, strings: adminStrings(language) };
}
