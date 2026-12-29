/** Months, places and comparisons for the leaderboard and the statistics. The server counts; these only decide how
 *  its numbers are grouped, drawn and said. No screen in here, so every rule can be tested alone. */
import type {
  Band,
  LeaderRow,
  Lang,
  Measures,
  Name,
  Period,
  PeriodInfo,
  StatMonth,
  StatRow,
  Statistics,
  StatTotals,
} from "./types.ts";

export type Asked = Period | "all";

/* ---------- months ---------- */
export function shiftMonth(month: Period, by: number): Period {
  const [year, number] = month.split("-").map(Number);
  const at = year! * 12 + number! - 1 + by;
  return `${String(Math.floor(at / 12)).padStart(4, "0")}-${String((at % 12) + 1).padStart(2, "0")}`;
}
/** "December 2026", or "Dec" where the year is plain from the neighbours. */
export function monthName(month: Period, lang: Lang, short = false): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(year!, number! - 1, 1).toLocaleDateString(
    lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB",
    short ? { month: "short" } : { month: "long", year: "numeric" },
  );
}
/** Where the arrows lead. Null: there is nothing on that side. */
export function around(
  asked: Asked,
  info: Pick<PeriodInfo, "now" | "first">,
): { before: Period | null; after: Period | null } {
  if (asked === "all") return { before: null, after: null };
  return {
    before: asked > info.first ? shiftMonth(asked, -1) : null,
    after: asked < info.now ? shiftMonth(asked, 1) : null,
  };
}
/** The reader may see all houses as one when the server gave them together without a house being asked for. */
export const mayJoin = (
  answer: { house_id: string | null },
  askedHouse: string | null,
  known: boolean,
) => (askedHouse === null ? answer.house_id === null : known);

/* ---------- the stage ---------- */
export type Step = { place: 1 | 2 | 3; points: number; rows: LeaderRow[] };
/** One step for each place there is, first place first. People who share a place stand on it together. */
export function stepsOf(rows: LeaderRow[]): Step[] {
  const steps: Step[] = [];
  for (const row of rows) {
    if (row.place > 3) break;
    const last = steps.at(-1);
    if (last && last.place === row.place) last.rows.push(row);
    else steps.push({ place: row.place as Step["place"], points: row.points, rows: [row] });
  }
  return steps;
}
/** The first `most` lines, and the reader's own when it is further down. */
export function shownRows(
  rows: LeaderRow[],
  me: string | null,
  most: number,
): { top: LeaderRow[]; own: LeaderRow | null } {
  const top = rows.slice(0, most);
  return {
    top,
    own:
      me === null || top.some((row) => row.person.id === me)
        ? null
        : (rows.find((row) => row.person.id === me) ?? null),
  };
}

/* ---------- against the average ---------- */
export type Group = "ahead" | "track" | "behind";
export const GROUPS: Group[] = ["ahead", "track", "behind"];
export const BAND_NAMES: Record<Band, Name> = {
  far_above: { en: "Far above average", ar: "أعلى بكثير من المتوسط" },
  above: { en: "Above average", ar: "أعلى من المتوسط" },
  on: { en: "On average", ar: "عند المتوسط" },
  below: { en: "Below average", ar: "أقل من المتوسط" },
};
export const groupOf = (band: Band): Group =>
  band === "far_above" || band === "above" ? "ahead" : band === "on" ? "track" : "behind";
type Bands = Statistics["bands"];
export const groupRule = (group: Group, { above, below }: Bands): Name =>
  group === "ahead"
    ? { en: `${above}% of the average or more`, ar: `${above}% من المتوسط أو أكثر` }
    : group === "track"
      ? { en: `From ${below}% to under ${above}%`, ar: `من ${below}% إلى أقل من ${above}%` }
      : { en: `Under ${below}% of the average`, ar: `أقل من ${below}% من المتوسط` };

/** The person whose months are drawn: the one chosen, or the first when they are not on this page. */
export const pickedOf = (rows: StatRow[], who: string | null): StatRow | null =>
  rows.find((row) => row.person.id === who) ?? rows[0] ?? null;

/** Everyone in one of three groups. Null when there is no average to compare with. Someone without points, whose house
 *  has no average either, has not taken part: they are behind, and last. */
export function groupsOf(rows: StatRow[]): Record<Group, StatRow[]> | null {
  if (!rows.some((row) => row.band)) return null;
  const groups: Record<Group, StatRow[]> = { ahead: [], track: [], behind: [] };
  for (const row of rows) {
    if (row.band) groups[groupOf(row.band)].push(row);
    else if (row.points === 0) groups.behind.push(row);
  }
  return groups;
}
/** Whom the average counts, read from the numbers themselves: a rule decides it, and the page shows only its result.
 *  Null when the two ways cannot be told apart or there is no average. */
export function averageOver(
  rows: StatRow[],
  { points, average }: Pick<StatTotals, "points" | "average">,
): Name | null {
  const earned = rows.filter((row) => row.points > 0).length;
  if (average === null || !earned || earned === rows.length) return null;
  return Math.abs(points / earned - average) < 0.006
    ? {
        en: "The average is over the people who have points in this period.",
        ar: "يُحسب المتوسط على من لديهم نقاط في هذه الفترة.",
      }
    : {
        en: "The average is over everyone who takes part, also those without points.",
        ar: "يُحسب المتوسط على كل المشاركين، ومنهم من ليس لديهم نقاط.",
      };
}
/** 1.1525 is "115.2%". One decimal at most, cut and not rounded, so 114.99% never reads as the 115% of the next band. */
export const percentOf = (ratio: number) => Math.floor(ratio * 1000 + 1e-6) / 10;
export const percent = (ratio: number) =>
  `${percentOf(ratio).toLocaleString("en-GB", { maximumFractionDigits: 1 })}%`;
/** "+15%", "−40%", "0%": the distance from the average. */
export function away(ratio: number): string {
  const off = ratio - 1;
  return `${off > 0 ? "+" : off < 0 ? "\u2212" : ""}${percent(Math.abs(off))}`;
}
/** A bar reaches half the track at this distance. Three times the average fills it, so one very good month does not
 *  flatten everyone else; the figure beside the bar stays exact. */
export const farthest = (rows: StatRow[]) =>
  Math.min(
    2,
    Math.max(0.25, ...rows.map((row) => (row.ratio === null ? 0 : Math.abs(row.ratio - 1)))),
  );

/** The dial: from nothing to at least twice the average, wider when the house sets its bands higher. */
export function dialOf(bands: Bands): {
  most: number;
  arcs: { group: Group; from: number; to: number }[];
} {
  const below = bands.below / 100,
    above = bands.above / 100,
    most = Math.max(2, above * 1.25);
  return {
    most,
    arcs: [
      { group: "behind", from: 0, to: below / most },
      { group: "track", from: below / most, to: above / most },
      { group: "ahead", from: above / most, to: 1 },
    ],
  };
}

/* ---------- drawing over time ---------- */
/** A tidy number at or above the largest value, whose half is tidy as well. */
export function tidyTop(values: number[]): number {
  const most = Math.max(0, ...values);
  if (most <= 0) return 10;
  const unit = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((k) => k * unit).find((top) => top >= most)!;
}
/** The average has no line where the server gave none: runs of neighbours, by index. */
export function runsOf(values: (number | null)[]): number[][] {
  const runs: number[][] = [];
  values.forEach((value, i) => {
    if (value === null) return;
    if (i > 0 && values[i - 1] !== null) runs.at(-1)!.push(i);
    else runs.push([i]);
  });
  return runs;
}
/** The month that takes the pointer or an arrow key. */
export const nearest = (share: number, months: StatMonth[]) =>
  Math.max(0, Math.min(months.length - 1, Math.round(share * (months.length - 1))));

export const onTime = ({
  on_time,
  with_deadline,
}: Pick<StatTotals, "on_time" | "with_deadline">): Name =>
  with_deadline
    ? { en: `${on_time} of ${with_deadline}`, ar: `${on_time} من ${with_deadline}` }
    : { en: "–", ar: "–" };
/** How many bids were sent is between a person and their managers, so a colleague reads only what was won. */
export const bidsWon = ({ won, bids }: Pick<Measures, "won" | "bids">): Name =>
  bids === null
    ? { en: String(won), ar: String(won) }
    : { en: `${won} of ${bids}`, ar: `${won} من ${bids}` };
/** To two decimals, as points are, without the noise of a subtraction in floating point. */
export const change = (now: number, before: number) => Math.round((now - before) * 100) / 100;
