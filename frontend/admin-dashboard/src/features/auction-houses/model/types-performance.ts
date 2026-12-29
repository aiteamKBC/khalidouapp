/** Points, the leaderboard and statistics (contract-m7.md). Import these from `types.ts`. */
import type { HouseBadge, Name, Person } from "./types.ts";

/** "yyyy-mm" in the company's time zone, or everything. */
export type Period = string;
export type PeriodInfo = {
  period: Period;
  now: Period;
  /** The first month with points; `now` when there are none. */ first: Period;
};
export type LeaderRow = {
  place: number;
  person: Person;
  team: Name | null;
  points: number;
  /** Places gained since the month before. Null for all time, the first month, and someone new. */
  moved: number | null;
  gain: number | null;
  /** Six months, oldest first, ending with the month shown (all time: this month). */
  trend: number[];
};
export type Leaderboard = PeriodInfo & {
  /** The houses the reader may choose; `house_id` null: every one of them together. */
  houses: HouseBadge[];
  house_id: string | null;
  /** Houses that keep their leaderboard from this reader. Their points are not in these rows. */
  left_out: number;
  /** Equal points share a place. Only people with points. */
  rows: LeaderRow[];
  me: string | null;
};
export type Band = "far_above" | "above" | "on" | "below";
export type Measures = {
  /** Null for a colleague: only managers and the person read how many bids were sent. */ bids:
    number | null;
  won: number;
  done: number;
  /** Of the work completed, how much they had asked for. */ requested: number;
  on_time: number;
  with_deadline: number;
  returns: number;
  tickets: number;
  /** Null when this reader may not see them. */ strikes: number | null;
  tracked_seconds: number | null;
};
export type StatRow = {
  person: Person;
  team: Name | null;
  points: number;
  /** What this person is compared with, and points over it. Null: too few people to show an average. */
  average: number | null;
  ratio: number | null;
  band: Band | null;
  measures: Measures;
};
export type StatMonth = {
  month: Period;
  points: number;
  average: number | null;
  measures: Measures;
};
export type StatTotals = {
  points: number;
  average: number | null;
  done: number;
  on_time: number;
  with_deadline: number;
};
export type Statistics = PeriodInfo & {
  houses: HouseBadge[];
  house_id: string | null;
  bands: { far_above: number; above: number; below: number };
  average_of: "house" | "company";
  totals: StatTotals;
  /** The month before. Null for all time and the first month. */ before: StatTotals | null;
  /** Everyone who takes part, most points first. An employee's own page: one row. */
  rows: StatRow[];
};
/** Twelve months, oldest first, ending with the month shown. */
export type PersonStatistics = { person: Person; months: StatMonth[] };
export type PointEntry = {
  id: string;
  task: { id: string; title: string };
  house: HouseBadge;
  at: string;
  percent: number;
  bonus: number;
  points: number;
  role: "holder" | "helper";
};
export type PointHistory = { items: PointEntry[]; next: string | null };
/** The one balance and where it comes from. Posted house points only. */
export type MyPoints = {
  balance: number;
  pending: number;
  houses: { house: HouseBadge; points: number; pending: number }[];
  month: Period;
  this_month: number;
  last_month: number | null;
  best: { month: Period; points: number } | null;
};
