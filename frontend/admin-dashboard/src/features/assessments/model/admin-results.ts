// Pure shaping for results, the team grid and survey insights.

import type { ItemSetting } from "./admin-types";
import type { AiMarkingRun, ResultsGrid, ResultsGridCell, SurveyInsights } from "./contracts";

export const formatScore = (score: number | null | undefined) =>
  score === null || score === undefined || !Number.isFinite(score) ? "—" : score.toFixed(1);

export type CellTone = "passed" | "not_yet" | "pending" | "none";

export function cellTone(cell: ResultsGridCell | null | undefined): CellTone {
  if (!cell || cell.attempts === 0) return "none";
  if (cell.passed === true) return "passed";
  if (cell.passed === false) return "not_yet";
  return "pending";
}

export const CELL_TEXT: Record<CellTone, string> = {
  passed: "Passed",
  not_yet: "Not yet",
  pending: "Awaiting result",
  none: "Not taken",
};

export type GridGroup = {
  key: string;
  subject: string;
  columns: { instrument_id: string; level: number | null }[];
};

export type ShapedGrid = {
  groups: GridGroup[];
  rows: {
    employee: { id: string; name: string };
    team: string;
    cells: { instrument_id: string; cell: ResultsGridCell | null; tone: CellTone }[];
  }[];
  /** Per instrument: how many members passed / attempted. */
  totals: Record<string, { passed: number; attempted: number }>;
};

/**
 * Groups columns by subject (levels ascending, unlevelled last), orders rows by
 * team then name, and lays every row's cells out in the same column order.
 */
export function shapeGrid(grid: ResultsGrid): ShapedGrid {
  const groups = new Map<string, GridGroup>();
  for (const column of grid.columns) {
    const key = column.subject_id ?? `subject:${column.subject}`;
    const group = groups.get(key) ?? { key, subject: column.subject, columns: [] };
    group.columns.push({ instrument_id: column.instrument_id, level: column.level });
    groups.set(key, group);
  }
  const ordered = [...groups.values()]
    .map((group) => ({
      ...group,
      columns: [...group.columns].sort(
        (a, b) => (a.level ?? Number.MAX_SAFE_INTEGER) - (b.level ?? Number.MAX_SAFE_INTEGER),
      ),
    }))
    .sort((a, b) => a.subject.localeCompare(b.subject));
  const order = ordered.flatMap((group) => group.columns.map((column) => column.instrument_id));

  const totals: ShapedGrid["totals"] = Object.fromEntries(
    order.map((id) => [id, { passed: 0, attempted: 0 }]),
  );
  const rows = [...grid.rows]
    .sort((a, b) => a.team.localeCompare(b.team) || a.employee.name.localeCompare(b.employee.name))
    .map((row) => ({
      employee: row.employee,
      team: row.team,
      cells: order.map((instrument_id) => {
        const cell = row.cells[instrument_id] ?? null;
        const tone = cellTone(cell);
        if (tone !== "none") totals[instrument_id].attempted += 1;
        if (tone === "passed") totals[instrument_id].passed += 1;
        return { instrument_id, cell, tone };
      }),
    }));
  return { groups: ordered, rows, totals };
}

// ---- survey insights ----------------------------------------------------------

/** Below this many responses a figure may point at individuals: show a caution. */
export const SMALL_GROUP = 5;

export const isSmallGroup = (responseCount: number) => responseCount < SMALL_GROUP;

export type InsightRow = {
  key: string;
  name: string;
  responseCount: number;
  small: boolean;
  values: (number | null)[];
};

export function shapeInsights(insights: SurveyInsights): {
  dimensions: string[];
  rows: InsightRow[];
} {
  // Server order (dimension_labels) first, then any key only a team row has.
  const names = new Set<string>(insights.dimension_labels.map((label) => label.key));
  Object.keys(insights.company.dimensions).forEach((name) => names.add(name));
  insights.teams.forEach((team) => Object.keys(team.dimensions).forEach((name) => names.add(name)));
  const dimensions = [...names];
  const row = (
    key: string,
    name: string,
    count: number,
    values: Record<string, number | null>,
  ) => ({
    key,
    name,
    responseCount: count,
    small: isSmallGroup(count),
    values: dimensions.map((dimension) => values[dimension] ?? null),
  });
  return {
    dimensions,
    rows: [
      row("company", "Whole company", insights.company.response_count, insights.company.dimensions),
      ...[...insights.teams]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((team) => row(team.team_id, team.name, team.response_count, team.dimensions)),
    ],
  };
}

const readable = (value: string) => {
  const text = value.replace(/[_-]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : value;
};

/**
 * Readable name for a survey dimension key. Server keys are
 * "<instrument code>:<dimension>" ("JS:job_satisfaction" -> "Job satisfaction (JS)").
 */
export function dimensionLabel(
  key: string,
  labels: readonly { key: string; instrument_code: string; dimension: string }[] = [],
): string {
  const known = labels.find((label) => label.key === key);
  const [code, dimension] = known
    ? [known.instrument_code, known.dimension]
    : key.includes(":")
      ? [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)]
      : ["", key];
  const name = readable(dimension);
  return code ? `${name} (${code})` : name;
}

/** Share as a whole percent, or null when there is no base. */
export const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : null;

// ---- human marking --------------------------------------------------------------

/** Null when the typed mark is a number within [min, max] with at most one decimal. */
export function markProblem(value: string, min: number, max: number): string | null {
  if (value.trim() === "") return "Enter a mark.";
  const mark = Number(value);
  if (!Number.isFinite(mark)) return "Use a number.";
  if (mark < min || mark > max) return `Use a mark from ${min} to ${max}.`;
  if (Math.round(mark * 10) !== mark * 10) return "Use at most one decimal place.";
  return null;
}

/** What the server stores: only weights other than 1 and non-empty guides. */
export function itemSettings(
  settings: Record<string, { weight: string; guide: string }>,
  written: { original_id: string }[],
): ItemSetting[] {
  const writtenIds = new Set(written.map((item) => item.original_id));
  return Object.entries(settings)
    .map(([itemId, value]) => ({
      item_id: itemId,
      weight: Number(value.weight),
      marking_guide: writtenIds.has(itemId) ? value.guide.trim() : "",
    }))
    .filter((row) => row.weight !== 1 || row.marking_guide);
}

/** What HR reads when AI marking sent a written answer to a person. */
export const AI_ISSUE_TEXT: Record<string, string> = {
  not_set_up: "AI marking is not set up, so a person marks this answer.",
  failed: "The AI could not be reached after 3 tries, so a person marks this answer.",
  invalid_reply: "The AI's reply could not be used, so a person marks this answer.",
  disagreement: "The AI marked this answer twice and the marks were too far apart.",
};

export const AI_WAITING_TEXT = "Waiting for AI marking.";
export const AI_NOT_SET_UP_TEXT = "AI marking is not set up";

/** One line per answer after "Mark with AI now". ``label`` names the question. */
export function aiOutcomeText(
  outcome:
    | { result: "marked"; mark: number }
    | { result: "sent_to_person"; issue: string }
    | { result: "skipped" },
  label: string,
  markMax?: number,
): string {
  if (outcome.result === "marked")
    return `${label}: marked ${outcome.mark}${markMax === undefined ? "" : ` of ${markMax}`} by AI.`;
  if (outcome.result === "sent_to_person")
    return `${label}: sent to a person. ${AI_ISSUE_TEXT[outcome.issue] ?? ""}`.trim();
  return `${label}: already marked, nothing changed.`;
}

export const aiIssueText = (issue: string | null | undefined) =>
  issue ? (AI_ISSUE_TEXT[issue] ?? "A person marks this answer.") : null;

/** "AI marked 12 answers, 3 sent to a person" (plus what is still waiting). */
export function aiSummaryText(summary: {
  ai_marked: number;
  sent_to_person: number;
  waiting: number;
}): string | null {
  if (summary.ai_marked + summary.sent_to_person + summary.waiting === 0) return null;
  const answers = (n: number) => `${n} ${n === 1 ? "answer" : "answers"}`;
  const text = `AI marked ${answers(summary.ai_marked)}, ${summary.sent_to_person} sent to a person`;
  return summary.waiting > 0
    ? `${text}. ${answers(summary.waiting)} waiting for AI marking.`
    : `${text}.`;
}

export type QuestionLabels = Record<string, { label: string; markMax?: number }>;

/** Plain lines for each answer of a run, in question order. */
export function runLines(run: AiMarkingRun, labels: QuestionLabels): string[] {
  if (run.busy) return ["Another AI marking run is already working on this attempt."];
  return run.answers.map((answer) => {
    const question = labels[answer.item_id];
    return aiOutcomeText(answer, question?.label ?? answer.item_id, question?.markMax);
  });
}
