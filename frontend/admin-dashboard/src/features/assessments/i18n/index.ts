// Language helpers for the employee-facing assessment screens. All visible
// strings come from en.ts or ar.ts; nothing is hard-coded in components.
import type { Language } from "../model/contracts";
import { ar } from "./ar.ts";
import { en, type Strings } from "./en.ts";

export type { Strings };

export const stringsFor = (language: Language | null | undefined): Strings =>
  language === "ar" ? ar : en;

/**
 * Server text in the chosen language. When Arabic is chosen but the source has
 * no Arabic, the English text is used and ``fallback`` is true so the screen
 * can mark it (and the owner can see what is still missing).
 */
export function pick(
  english: string | null | undefined,
  arabic: string | null | undefined,
  language: Language | null | undefined,
): { text: string; fallback: boolean; lang: Language } {
  if (language === "ar" && arabic?.trim()) return { text: arabic, fallback: false, lang: "ar" };
  return {
    text: english ?? "",
    fallback: language === "ar" && Boolean(english?.trim()),
    lang: "en",
  };
}

/** "Closes in 3 days" style text, from the time left before closing. */
export function closesFor(t: Strings, iso: string | null | undefined, now: number) {
  if (!iso) return t.closes.none;
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return t.closes.closed;
  const days = Math.floor(ms / 86_400_000);
  if (days >= 2) return t.closes.days(days);
  if (days === 1) return t.closes.tomorrow;
  return t.closes.today;
}

/** Spoken remaining time for the timer's accessible label. */
export function spokenFor(t: Strings, ms: number | null) {
  if (ms === null) return t.spokenUnknown;
  const minutes = Math.ceil(Math.max(0, ms) / 60_000);
  if (minutes <= 0) return t.spokenUp;
  return minutes === 1 ? t.spokenUnderMinute : t.spokenMinutes(minutes);
}
