// Profile language: English or Arabic (right to left).
import type { ProfileLanguage } from "../model/profile.ts";
import { ar } from "./ar.ts";
import { en, type ProfileStrings } from "./en.ts";

export type { ProfileStrings };

export const profileStrings = (language: ProfileLanguage | null | undefined): ProfileStrings =>
  language === "ar" ? ar : en;

/** Dates in the chosen language; null and bad values give null. */
export function formatDay(t: ProfileStrings, value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00Z`)
    : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(t.locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? "UTC" : undefined,
  }).format(parsed);
}

export const formatNumber = (t: ProfileStrings, value: number) =>
  new Intl.NumberFormat(t.locale, { maximumFractionDigits: 1 }).format(value);
