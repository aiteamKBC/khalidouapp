// Spec 022: one way to show dates in the Profile and Job description screens,
// in English or Arabic. Arabic keeps Latin digits like the rest of the product.

export type DisplayLanguage = "en" | "ar";

/** The Arabic locale used everywhere in these features (Latin digits). */
export const ARABIC_LOCALE = "ar-EG-u-nu-latn";

export const displayLocale = (language: DisplayLanguage | null | undefined) =>
  language === "ar" ? ARABIC_LOCALE : "en-GB";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function validZone(timeZone: string | null | undefined): string | undefined {
  if (!timeZone) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

function parse(value: string | null | undefined): { date: Date; dayOnly: boolean } | null {
  if (!value) return null;
  const dayOnly = DAY.test(value);
  const date = new Date(dayOnly ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? null : { date, dayOnly };
}

/**
 * "16 Dec 2026" (Arabic: "16 ديسمبر 2026"). A plain day ("2026-12-16") is shown
 * as written; a timestamp is shown in `timeZone` (the company zone on HR
 * screens) or the viewer's zone when none is given. Null for empty/bad values.
 */
export function formatDisplayDay(
  value: string | null | undefined,
  language: DisplayLanguage | null | undefined = "en",
  timeZone?: string | null,
): string | null {
  const parsed = parse(value);
  if (!parsed) return null;
  return new Intl.DateTimeFormat(displayLocale(language), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: parsed.dayOnly ? "UTC" : validZone(timeZone),
  }).format(parsed.date);
}

/** "16 Dec 2026, 22:30" (24-hour), in `timeZone` when given. */
export function formatDisplayDayTime(
  value: string | null | undefined,
  language: DisplayLanguage | null | undefined = "en",
  timeZone?: string | null,
): string | null {
  const parsed = parse(value);
  if (!parsed) return null;
  if (parsed.dayOnly) return formatDisplayDay(value, language);
  return new Intl.DateTimeFormat(displayLocale(language), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: validZone(timeZone),
  }).format(parsed.date);
}

/** Arabic count of days with the right plural form (يوم واحد / يومان / 3 أيام / 11 يومًا). */
export function arabicDays(count: number): string {
  switch (new Intl.PluralRules("ar").select(count)) {
    case "zero":
      return `${count} يوم`;
    case "one":
      return "يوم واحد";
    case "two":
      return "يومان";
    case "few":
      return `${count} أيام`;
    case "many":
      return `${count} يومًا`;
    default:
      return `${count} يوم`;
  }
}
