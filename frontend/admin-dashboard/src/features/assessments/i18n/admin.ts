// Spec 019 part A: the English/Arabic choice for the admin Assessments area.
//
// How a page opts in to Arabic (pages that don't stay English, left to right):
//   1. Put its strings in i18n/<page>-en.ts and i18n/<page>-ar.ts (same keys;
//      type the Arabic file with the English file's type so the checker
//      enforces it), e.g. admin-overview-en.ts / admin-overview-ar.ts.
//   2. In the page: `const { language } = useAdminLanguage();` then
//      `const s = pickAdminStrings(language, overviewEn, overviewAr);`.
//   3. Render `<AssessmentsPage translated title={s.title} ...>`. With Arabic
//      chosen, `translated` sets dir="rtl" lang="ar" on the whole page. A page
//      that doesn't use AssessmentsPage spreads `adminAreaProps(language)` on
//      its root element instead.
// The navigation is always translated and sets its own dir/lang.
// Numbers stay Western digits in both languages.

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
