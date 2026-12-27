// The Profile's language (English or Arabic), kept in this browser.
import { useCallback, useSyncExternalStore } from "react";
import { profileStrings, type ProfileStrings } from "../i18n";
import type { ProfileLanguage } from "../model/profile";

const KEY = "khaliduo.profile.language";

const listeners = new Set<() => void>();
// Private mode: the choice lasts for this page only.
let unsaved: ProfileLanguage | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stored(): ProfileLanguage {
  if (unsaved) return unsaved;
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

export function useProfileLanguage() {
  // One choice for the whole page: a change on one screen shows on the others at once.
  const language = useSyncExternalStore(subscribe, stored, () => "en" as ProfileLanguage);
  const setLanguage = useCallback((next: ProfileLanguage) => {
    try {
      window.localStorage.setItem(KEY, next);
      unsaved = null;
    } catch {
      unsaved = next;
    }
    listeners.forEach((listener) => listener());
  }, []);
  return { language, setLanguage, t: profileStrings(language) };
}

export function LanguageSwitch({
  t,
  language,
  onChange,
}: {
  t: ProfileStrings;
  language: ProfileLanguage;
  onChange: (language: ProfileLanguage) => void;
}) {
  return (
    <div className="pf-lang" role="group" aria-label={t.languageSwitch}>
      <button
        type="button"
        lang="en"
        aria-pressed={language === "en"}
        onClick={() => onChange("en")}
      >
        {t.english}
      </button>
      <button
        type="button"
        lang="ar"
        aria-pressed={language === "ar"}
        onClick={() => onChange("ar")}
      >
        {t.arabic}
      </button>
    </div>
  );
}
