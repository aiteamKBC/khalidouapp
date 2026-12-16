// Profile language: English or Arabic (right to left).
import type { ProfileLanguage } from "../model/profile.ts";
import { formatDisplayDay } from "../../../lib/display-dates.ts";
import { ar } from "./ar.ts";
import { en, type ProfileStrings } from "./en.ts";

export type { ProfileStrings };

export const profileStrings = (language: ProfileLanguage | null | undefined): ProfileStrings =>
  language === "ar" ? ar : en;

/**
 * Dates in the chosen language, with the same formatter as the job description
 * screens; null and bad values give null. HR screens pass the company zone.
 */
export const formatDay = (
  t: ProfileStrings,
  value: string | null | undefined,
  timeZone?: string | null,
): string | null => formatDisplayDay(value, t.lang, timeZone);

export const formatNumber = (t: ProfileStrings, value: number) =>
  new Intl.NumberFormat(t.locale, { maximumFractionDigits: 1 }).format(value);
