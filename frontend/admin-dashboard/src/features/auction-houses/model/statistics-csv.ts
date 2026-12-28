/** The statistics on screen as a file for Excel. Pure: the page only offers the result for download. */
import { BAND_NAMES, percent, type Asked } from "./performance.ts";
import type { HouseBadge, Lang, StatRow } from "./types.ts";

/** A name that starts like a formula is written as text, so opening the file runs nothing. */
const safe = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
export function cell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = safe(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
/** Hours, minutes and seconds: exact, and Excel can add them up. */
export function hours(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const all = Math.max(0, Math.floor(seconds));
  return `${two(Math.floor(all / 3600))}:${two(Math.floor((all % 3600) / 60))}:${two(all % 60)}`;
}
export function statisticsCsv(rows: StatRow[], lang: Lang): string {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const head = [
    t("Employee", "الموظف"), t("Team", "الفريق"), t("Points", "النقاط"), t("Average", "المتوسط"), t("Percent of the average", "النسبة من المتوسط"), t("Against the average", "مقابل المتوسط"),
    t("Bids", "العروض"), t("Bids won", "العروض الفائزة"), t("Tasks completed", "المهام المكتملة"), t("On time", "في الموعد"), t("With a deadline", "لها موعد تسليم"),
    t("Sent back", "أُعيدت"), t("Tickets", "التذاكر"), t("Strikes", "الإنذارات"), t("Active time on tasks", "الوقت النشط على المهام"),
  ];
  const lines = rows.map(({ person, team, points, average, ratio, band, measures: m }) => [
    person.name, team && (team[lang].trim() || team[lang === "ar" ? "en" : "ar"].trim()), points, average, ratio === null ? null : percent(ratio), band && BAND_NAMES[band][lang],
    m.bids, m.won, m.done, m.on_time, m.with_deadline, m.returns, m.tickets, m.strikes, m.tracked_seconds === null ? null : hours(m.tracked_seconds),
  ]);
  // The mark at the start tells Excel that this is UTF-8; without it Arabic turns into noise.
  return `\ufeff${[head, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}
/** The period and the house, and no person. */
export function csvName(period: Asked, house: Pick<HouseBadge, "name"> | null, lang: Lang): string {
  const name = house && (house.name[lang].trim() || house.name[lang === "ar" ? "en" : "ar"].trim());
  // eslint-disable-next-line no-control-regex
  const tidy = name?.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").trim().replace(/\s+/g, "-");
  return `${["statistics", period === "all" ? "all-time" : period, tidy].filter(Boolean).join("-")}.csv`;
}
