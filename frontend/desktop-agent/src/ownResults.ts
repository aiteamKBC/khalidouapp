// Spec 024: rules for the "own questionnaire results" part of the Assessments
// page. Pure (no React, no bridge): shared with node tests.
import {
  PROFILE_PARTS,
  type OwnAnalysisBody,
  type OwnFigure,
  type OwnProfilePart,
  type OwnResult,
  type OwnResults,
  type OwnTopic,
  type OwnTrend,
  type OwnTrendTopic,
  type ProfilePart,
} from "./types/ownResults.ts";

type Bag = Record<string, unknown>;

const bag = (value: unknown): Bag | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Bag) : null;
const list = (value: unknown): Bag[] => (Array.isArray(value) ? value.map(bag).filter((item) => item !== null) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const textOrNull = (value: unknown): string | null => text(value) || null;
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const count = (value: unknown): number => Math.max(0, Math.trunc(number(value) ?? 0));
const lines = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

function topic(value: Bag): OwnTopic | null {
  const low = number(value.scale_min);
  const high = number(value.scale_max);
  const name = text(value.name);
  if (!name || low === null || high === null || high <= low) return null;
  return { name, name_ar: textOrNull(value.name_ar), score: number(value.score), scale_min: low, scale_max: high };
}

const topics = (value: unknown): OwnTopic[] => list(value).map(topic).filter((item) => item !== null);

function figure(value: unknown): OwnFigure | null {
  const source = bag(value);
  const base = source && topic(source);
  if (!source || !base || base.score === null) return null;
  return { ...base, title: text(source.title), title_ar: textOrNull(source.title_ar), change: number(source.change) };
}

function result(value: Bag): OwnResult | null {
  const id = text(value.attempt_id);
  if (!id) return null;
  return {
    attempt_id: id,
    title: text(value.title),
    title_ar: textOrNull(value.title_ar),
    submitted_at: textOrNull(value.submitted_at),
    period: text(value.period),
    topics: topics(value.topics),
  };
}

function trendTopic(value: Bag): OwnTrendTopic | null {
  const base = topic(value);
  if (!base) return null;
  const points = list(value.points)
    .map((point) => ({ period: text(point.period), score: number(point.score) }))
    .filter((point): point is { period: string; score: number } => point.score !== null && PERIOD.test(point.period))
    .sort((a, b) => a.period.localeCompare(b.period));
  if (points.length === 0) return null;
  const { score: _score, ...rest } = base;
  return { ...rest, points, change: number(value.change) };
}

function trend(value: Bag): OwnTrend | null {
  const found = list(value.topics).map(trendTopic).filter((item) => item !== null);
  if (found.length === 0) return null;
  return {
    instrument_id: text(value.instrument_id),
    title: text(value.title),
    title_ar: textOrNull(value.title_ar),
    topics: found,
  };
}

function profilePart(value: unknown): OwnProfilePart | null {
  const source = bag(value);
  const found = topics(source?.topics).filter((item) => item.score !== null);
  if (!source || found.length === 0) return null;
  return {
    title: text(source.title),
    title_ar: textOrNull(source.title_ar),
    submitted_at: textOrNull(source.submitted_at),
    topics: found,
  };
}

function analysisBody(value: unknown): OwnAnalysisBody | undefined {
  const source = bag(value);
  if (!source || !text(source.overview)) return undefined;
  return {
    overview: text(source.overview),
    strengths: lines(source.strengths),
    working_style: text(source.working_style),
    suits_him: lines(source.suits_him),
    growth_areas: lines(source.growth_areas),
    next_steps: lines(source.next_steps),
    changes: text(source.changes),
  };
}

/** The server's answer as the screen may trust it. Null = nothing to show (no such answer). */
export function readOwnResults(value: unknown): OwnResults | null {
  const source = bag(value);
  if (!source || !Array.isArray(source.results)) return null;
  const statistics = bag(source.statistics) ?? {};
  const profile = bag(source.profile) ?? {};
  const analysis = bag(source.analysis) ?? {};
  const bodies = bag(analysis.bodies) ?? {};
  return {
    results: list(source.results).map(result).filter((item) => item !== null),
    trends: list(source.trends).map(trend).filter((item) => item !== null),
    statistics: {
      completed_this_month: count(statistics.completed_this_month),
      due_this_month: count(statistics.due_this_month),
      months_in_a_row: count(statistics.months_in_a_row),
      highest: figure(statistics.highest),
      lowest: figure(statistics.lowest),
      rise: figure(statistics.rise),
      fall: figure(statistics.fall),
    },
    profile: Object.fromEntries(PROFILE_PARTS.map((part) => [part, profilePart(profile[part])])) as Record<
      ProfilePart,
      OwnProfilePart | null
    >,
    analysis: {
      state: text(analysis.state) || "none",
      generated_at: textOrNull(analysis.generated_at),
      period: textOrNull(analysis.period),
      bodies: { en: analysisBody(bodies.en), ar: analysisBody(bodies.ar) },
    },
    stopped: list(source.notices)
      .filter((notice) => notice.code === "history_stopped")
      .map((notice) => ({
        period: text(notice.period),
        title: text(notice.title),
        title_ar: textOrNull(notice.title_ar),
      })),
  };
}

/** Where a score sits between the two ends of its own scale, 0 to 1. */
export function scalePosition(score: number, low: number, high: number): number {
  return high > low ? Math.min(1, Math.max(0, (score - low) / (high - low))) : 0;
}

/** At most one decimal, Western digits in both languages: 6, 6.4. */
export function scoreText(score: number): string {
  return String(Math.round((score + Number.EPSILON) * 10) / 10);
}

/** "+0.4", "-0.4" (true minus sign) or "0". */
export function changeText(change: number): string {
  const value = scoreText(Math.abs(change));
  if (value === "0") return "0";
  return `${change > 0 ? "+" : "\u2212"}${value}`;
}

/** Months since year 0, so a skipped month leaves a gap on the time axis. */
export function monthIndex(period: string): number {
  return Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1;
}

export type PlotPoint = { period: string; score: number; x: number; y: number };

/** Points of one line. In a right-to-left page time runs from right to left. */
export function plotPoints(
  item: OwnTrendTopic,
  box: { left: number; top: number; width: number; height: number },
  rtl: boolean,
): PlotPoint[] {
  const first = monthIndex(item.points[0].period);
  const span = monthIndex(item.points[item.points.length - 1].period) - first;
  return item.points.map((point) => {
    const along = span ? (monthIndex(point.period) - first) / span : 0.5;
    return {
      ...point,
      x: box.left + box.width * (rtl ? 1 - along : along),
      y: box.top + box.height * (1 - scalePosition(point.score, item.scale_min, item.scale_max)),
    };
  });
}

// ---- the last answer, kept for a network drop -------------------------------------------
// In memory only, for one identity at a time: another employee on this computer
// never sees it, and nothing is written to disk.

export type KeptResults = { identity: string; data: OwnResults; at: string };
let kept: KeptResults | null = null;

export function keptResults(identity: string): KeptResults | null {
  return kept?.identity === identity ? kept : null;
}

export function keepResults(value: KeptResults) {
  kept = value;
}

/** Signed out, or another employee signed in: forget everything but `identity`. */
export function forgetResultsExcept(identity: string | null) {
  if (kept && kept.identity !== identity) kept = null;
}
