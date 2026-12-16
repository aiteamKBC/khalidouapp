// The Profile's language (English or Arabic), kept in this browser.
import { useCallback, useState } from "react";
import { profileStrings, type ProfileStrings } from "../i18n";
import type { ProfileLanguage } from "../model/profile";

const KEY = "khaliduo.profile.language";

function stored(): ProfileLanguage {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

export function useProfileLanguage() {
  const [language, setState] = useState<ProfileLanguage>(stored);
  const setLanguage = useCallback((next: ProfileLanguage) => {
    setState(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // Private mode: the choice lasts for this page only.
    }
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
