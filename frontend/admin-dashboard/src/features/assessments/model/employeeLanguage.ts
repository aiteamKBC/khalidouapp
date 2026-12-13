// Pure language and direction rules shared by the portal player, the survey
// and the exam station.

import type { Language, PlanLanguage } from "./contracts";

export type Direction = "ltr" | "rtl";

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LETTER = /\p{L}/gu;

/** True when most letters in the text are Arabic. */
export function looksArabic(text: string | null | undefined) {
  if (!text) return false;
  const arabic = text.match(ARABIC)?.length ?? 0;
  const letters = text.match(LETTER)?.length ?? 0;
  return arabic > 0 && arabic * 2 >= letters;
}

/** Direction for a piece of question text: the attempt language, or the text itself. */
export function textDirection(
  text: string | null | undefined,
  language: Language | null,
): Direction {
  if (language === "ar") return looksArabic(text) || !text ? "rtl" : "ltr";
  return looksArabic(text) ? "rtl" : "ltr";
}

export const langAttr = (direction: Direction) => (direction === "rtl" ? "ar" : "en");

export const languageName = (language: Language) => (language === "ar" ? "العربية" : "English");

/**
 * The language to start with: chosen once per attempt. A single-language test
 * needs no choice; otherwise nothing is picked until the employee chooses.
 */
export function initialLanguage(
  available: readonly Language[] | null | undefined,
  current: Language | null | undefined,
): Language | null {
  const list = available?.length ? available : (["en"] as Language[]);
  if (current && list.includes(current)) return current;
  return list.length === 1 ? list[0] : null;
}

export const needsLanguageChoice = (available: readonly Language[] | null | undefined) =>
  (available?.length ?? 0) > 1;

/** Which plan bodies to show, in order, for the employee's choice. */
export function planLanguages(
  choice: PlanLanguage,
  available: { en?: unknown; ar?: unknown } | null | undefined,
): Language[] {
  const has = (language: Language) => Boolean(available?.[language]);
  const wanted: Language[] = choice === "both" ? ["en", "ar"] : [choice];
  const shown = wanted.filter(has);
  if (shown.length) return shown;
  // Fall back to whatever exists rather than an empty page.
  return (["en", "ar"] as Language[]).filter(has);
}

/** Scale anchors in the attempt language when an Arabic pair exists. */
export function scaleAnchors(
  labels:
    | { min?: string | null; max?: string | null; min_ar?: string | null; max_ar?: string | null }
    | null
    | undefined,
  language: Language | null,
) {
  if (!labels) return null;
  const min = (language === "ar" && labels.min_ar) || labels.min || "";
  const max = (language === "ar" && labels.max_ar) || labels.max || "";
  return min || max ? { min, max } : null;
}
