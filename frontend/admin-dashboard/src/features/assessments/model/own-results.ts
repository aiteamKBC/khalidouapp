// Spec 024 phase 4: a person's own questionnaire results. One payload
// (contracts.md section 4) feeds the portal and the HR tab, so both show the
// same text and figures. It never holds a colleague, team or company figure.
import type { Lang, Period } from "./questionnaire-insights";

type Named = { name: string; name_ar?: string | null };
export type OwnTopic = Named & { score: number | null; scale_min: number; scale_max: number };
export type OwnFamily = "company" | "person";
type Titled = { title: string; title_ar: string | null };
export type OwnResult = Titled & {
  attempt_id: string;
  instrument_id: string;
  code: string;
  family: OwnFamily;
  group: string | null;
  submitted_at: string;
  period: Period;
  topics: OwnTopic[];
};
export type OwnTrend = Titled & {
  instrument_id: string;
  family: OwnFamily;
  group: string | null;
  topics: (Named & {
    scale_min: number;
    scale_max: number;
    points: { period: Period; score: number | null }[];
    change: number | null;
  })[];
  stopped_after: Period | null;
};
export type StatTopic = Titled & OwnTopic;
export type StatMove = StatTopic & { previous: number | null; change: number | null };
export type OwnStatistics = {
  completed_this_month: number;
  due_this_month: number;
  months_in_a_row: number;
  highest: StatTopic | null;
  lowest: StatTopic | null;
  rise: StatMove | null;
  fall: StatMove | null;
};
export type ProfilePart = Titled & { submitted_at: string; topics: OwnTopic[] };
export const PROFILE_PARTS = ["personality", "interests", "aspiration", "orientation"] as const;
export type ProfileKey = (typeof PROFILE_PARTS)[number];

export type AnalysisBody = {
  overview: string;
  strengths: string[];
  working_style: string;
  suits_him: string[];
  growth_areas: string[];
  next_steps: string[];
  changes: string;
};
export type AnalysisState =
  "none" | "waiting_for_answers" | "queued" | "working" | "ready" | "error" | "not_configured";
export type OwnAnalysis = {
  state: AnalysisState;
  generated_at: string | null;
  period: Period | null;
  languages: Lang[];
  bodies: Partial<Record<Lang, AnalysisBody>>;
};
export type OwnView = {
  schema: number;
  language: Lang | "both";
  period: Period;
  results: OwnResult[];
  trends: OwnTrend[];
  statistics: OwnStatistics;
  profile: Record<ProfileKey, ProfilePart | null>;
  analysis: OwnAnalysis;
  /** history_stopped: the test became anonymous, so this person's history ends at `period`. */
  notices: (Titled & { code: string; period: Period | null; instrument_id: string })[];
  hidden: string[];
};

/** The title in the shown language; `lang` says which one it really is. */
export function titleIn(item: Titled, lang: Lang): { text: string; lang: Lang } {
  return lang === "ar" && item.title_ar?.trim()
    ? { text: item.title_ar, lang: "ar" }
    : { text: item.title, lang: "en" };
}

/** A topic's name in the shown language; the English name when there is no Arabic one. */
export const topicName = (topic: Named, lang: Lang) =>
  lang === "ar" && topic.name_ar?.trim() ? topic.name_ar : topic.name;

/** Stopped histories that have no trend of their own to say it. */
export const looseNotices = (view: Pick<OwnView, "notices" | "trends">) =>
  view.notices.filter(
    (notice) =>
      notice.code === "history_stopped" &&
      notice.period !== null &&
      !view.trends.some((trend) => trend.instrument_id === notice.instrument_id),
  );

/** The analysis in the shown language, else in the one it was written in. */
export function analysisBody(analysis: OwnAnalysis, lang: Lang) {
  const order: Lang[] = lang === "ar" ? ["ar", "en"] : ["en", "ar"];
  for (const candidate of order) {
    const body = analysis.bodies[candidate];
    if (body) return { body, lang: candidate, other: candidate !== lang };
  }
  return null;
}

export const analysisBusy = (state: AnalysisState | undefined) =>
  state === "queued" || state === "working";
export const ANALYSIS_POLL_MS = 8_000;

/** A new analysis can be asked for unless one is being written or it is not set up. */
export const canWriteAnalysis = (view: OwnView) =>
  !analysisBusy(view.analysis.state) &&
  view.analysis.state !== "not_configured" &&
  view.analysis.state !== "waiting_for_answers";

/** Results grouped by month, newest month first (the payload is newest first). */
export function byMonth(results: readonly OwnResult[]) {
  const months: { period: Period; items: OwnResult[] }[] = [];
  for (const item of results) {
    const month = months.find((entry) => entry.period === item.period);
    if (month) month.items.push(item);
    else months.push({ period: item.period, items: [item] });
  }
  return months;
}

export const nothingYet = (view: OwnView) => view.results.length === 0 && view.trends.length === 0;

export const profileParts = (view: OwnView) =>
  PROFILE_PARTS.flatMap((key) => {
    const part = view.profile[key];
    return part && part.topics.length > 0 ? [{ key, part }] : [];
  });

/** The person's own tests first, then the company tests; an empty family is left out. */
export const trendFamilies = (trends: readonly OwnTrend[]) =>
  (["person", "company"] as const).flatMap((family) => {
    const items = trends.filter((trend) => trend.family === family);
    return items.length ? [{ family, items }] : [];
  });

/** A line needs two months; a stopped history shows its message and what is there. */
export const drawable = (trend: OwnTrend) =>
  trend.topics.some((topic) => topic.points.filter((point) => point.score !== null).length > 1);

export const initialLanguage = (view: Pick<OwnView, "language"> | undefined): Lang =>
  view?.language === "ar" ? "ar" : "en";
