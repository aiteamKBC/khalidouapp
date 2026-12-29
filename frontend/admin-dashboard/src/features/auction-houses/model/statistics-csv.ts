/** The statistics and the ranking on screen as files for Excel. Pure: the page only offers the result for download. */
import { BAND_NAMES, percent, type Asked } from "./performance.ts";
import type { HouseBadge, LeaderRow, Lang, Name, StatRow } from "./types.ts";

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
const teamOf = (team: Name | null, lang: Lang) =>
  team && (team[lang].trim() || team[lang === "ar" ? "en" : "ar"].trim());
// The mark at the start tells Excel that this is UTF-8; without it Arabic turns into noise.
const file = (lines: (string | number | null)[][]) =>
  `\ufeff${lines.map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;

/** Everyone in the ranking, also those under "Show all". A place nobody can compare is left empty. */
export function leaderboardCsv(rows: LeaderRow[], lang: Lang): string {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const head = [
    t("Place", "المركز"),
    t("Employee", "الموظف"),
    t("Team", "الفريق"),
    t("Points", "النقاط"),
    t("Places gained since the month before", "التقدم في المراكز عن الشهر السابق"),
    t("Points gained since the month before", "الزيادة في النقاط عن الشهر السابق"),
  ];
  return file([
    head,
    ...rows.map((row) => [
      row.place,
      row.person.name,
      teamOf(row.team, lang),
      row.points,
      row.moved,
      row.gain,
    ]),
  ]);
}
export function statisticsCsv(rows: StatRow[], lang: Lang): string {
  const t = (en: string, ar: string) => (lang === "ar" ? ar : en);
  const head = [
    t("Employee", "الموظف"),
    t("Team", "الفريق"),
    t("Points", "النقاط"),
    t("Average", "المتوسط"),
    t("Percent of the average", "النسبة من المتوسط"),
    t("Against the average", "مقابل المتوسط"),
    t("Bids", "العروض"),
    t("Bids won", "العروض الفائزة"),
    t("Tasks completed", "المهام المكتملة"),
    t("From requests", "من الطلبات"),
    t("On time", "في الموعد"),
    t("With a deadline", "لها موعد تسليم"),
    t("Sent back", "أُعيدت"),
    t("Tickets", "التذاكر"),
    t("Strikes", "الإنذارات"),
    t("Active time on tasks", "الوقت النشط على المهام"),
  ];
  const lines = rows.map(({ person, team, points, average, ratio, band, measures: m }) => [
    person.name,
    teamOf(team, lang),
    points,
    average,
    ratio === null ? null : percent(ratio),
    band && BAND_NAMES[band][lang],
    m.bids,
    m.won,
    m.done,
    m.requested,
    m.on_time,
    m.with_deadline,
    m.returns,
    m.tickets,
    m.strikes,
    m.tracked_seconds === null ? null : hours(m.tracked_seconds),
  ]);
  return file([head, ...lines]);
}
/** The period and the house, and no person. */
export function csvName(
  period: Asked,
  house: Pick<HouseBadge, "name"> | null,
  lang: Lang,
  what = "statistics",
): string {
  const name = house && (house.name[lang].trim() || house.name[lang === "ar" ? "en" : "ar"].trim());
  const tidy = name
    // eslint-disable-next-line no-control-regex
    ?.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .trim()
    .replace(/\s+/g, "-");
  return `${[what, period === "all" ? "all-time" : period, tidy].filter(Boolean).join("-")}.csv`;
}
