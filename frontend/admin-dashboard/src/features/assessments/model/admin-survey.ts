// Pure guidance for the staff survey notice, live counts and the AI reading.
import type {
  SurveyReading,
  SurveyReadingAction,
  SurveyReadingPoint,
  SurveyReadingResult,
} from "./contracts";

export const NOTICE_MIN = 20;
export const NOTICE_MAX = 4000;

const OVERPROMISE = [
  /never\s+be\s+(identified|recogni[sz]ed|traced|linked)/i,
  /can(?:not|'t)\s+(ever\s+)?be\s+(identified|recogni[sz]ed|traced)/i,
  /(100\s*%|completely|totally|fully)\s+anonymous/i,
  /impossible\s+to\s+(identify|recogni[sz]e|trace)/i,
  /no\s+one\s+(can|will)\s+(ever\s+)?(know|tell)/i,
];

/**
 * The notice must say that no name or ID is stored with the answers, and must
 * not promise that answers can never be recognised (small teams and free text
 * can still point to a person).
 */
export function noticeProblems(text: string): string[] {
  const problems: string[] = [];
  const trimmed = text.trim();
  if (trimmed.length < NOTICE_MIN) problems.push(`Write at least ${NOTICE_MIN} characters.`);
  if (trimmed.length > NOTICE_MAX) problems.push(`Keep the notice under ${NOTICE_MAX} characters.`);
  if (!/\bname/i.test(trimmed) || !/\b(id|identifier|employee number)\b/i.test(trimmed))
    problems.push("Say that no name or ID is stored with the answers.");
  if (OVERPROMISE.some((pattern) => pattern.test(trimmed)))
    problems.push(
      "Don't promise answers can never be recognised: in a small team or in written comments they sometimes can be.",
    );
  return problems;
}

export const SUGGESTED_NOTICE =
  "Your answers are stored without your name, employee ID or device. We only record that you " +
  "took part, so we can stop reminding you. HR can see the results, as team and company " +
  "averages, as soon as you submit. In a small team, or while few people have answered, your " +
  "answers may be recognisable.";

export type WindowPhase = "scheduled" | "open" | "closed";

export const PHASE_TEXT: Record<WindowPhase, string> = {
  scheduled: "Opens soon",
  open: "Open now",
  closed: "Closed",
};

/** "12 of 40 took part" — never a list of who did not. */
export function participationText(participation: number, eligible: number) {
  return eligible > 0 ? `${participation} of ${eligible} took part` : `${participation} took part`;
}

export function isoDateOffset(days: number, fromMs: number) {
  return new Date(fromMs + days * 86_400_000).toISOString().slice(0, 10);
}

// ---- live results (owner request 13 Dec 2026) ----------------------------------

/** How often an open window's results refresh while the tab is visible. */
export const LIVE_REFRESH_MS = 60_000;
/** How often the AI reading is checked while one is queued or being written. */
export const READING_POLL_MS = 10_000;

/** "Open (closes 17 Mar 2030)" / "Closed (closed 15 Mar 2030)", with the badge tone. */
export function liveBadge(
  status: "open" | "closed",
  closesAt: string,
  formatDay: (iso: string) => string,
): { tone: "in_progress" | "inactive"; label: string } {
  return status === "open"
    ? { tone: "in_progress", label: `Open (closes ${formatDay(closesAt)})` }
    : { tone: "inactive", label: `Closed (closed ${formatDay(closesAt)})` };
}

/** "12 answered of 40 eligible" — a count, never a list of who. */
export function answeredText(participation: number, eligible: number) {
  return `${participation} answered of ${eligible} eligible`;
}

/** Poll an open window's results every minute; a closed window's figures no longer change. */
export function liveRefetchInterval(status: "open" | "closed" | undefined) {
  return status === "open" ? LIVE_REFRESH_MS : false;
}

/** Poll the reading while the worker has one waiting; otherwise follow the window. */
export function readingRefetchInterval(
  reading: SurveyReading | undefined,
  windowStatus: "open" | "closed" | undefined,
) {
  if (reading?.pending || reading?.state === "queued" || reading?.state === "running")
    return READING_POLL_MS;
  return liveRefetchInterval(windowStatus);
}

const READING_ERRORS: Record<string, string> = {
  timeout: "OpenAI took too long to answer.",
  http_error: "OpenAI could not be reached or refused the request.",
  invalid_json: "OpenAI's answer could not be read.",
  invalid_reply: "OpenAI's answer did not have the expected shape, so it was not used.",
  too_large: "This window has too many responses to read.",
  not_configured: "The AI reading is not set up on the server.",
};

export function readingErrorText(code: string | null | undefined) {
  return (code && READING_ERRORS[code]) || "The reading could not be made.";
}

export const READING_SECTIONS: {
  key: keyof Omit<SurveyReadingResult, "summary" | "actions" | "dropped">;
  title: string;
}[] = [
  { key: "concerns", title: "Concerns" },
  { key: "strengths", title: "Strengths" },
  { key: "team_differences", title: "Differences between teams" },
  { key: "changes", title: "Changes since earlier months" },
];

export const PRIORITY_TEXT = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
} as const;

/** What a point rests on, e.g. "Job satisfaction (JS), 23 responses; Sales, 4 responses". */
export function evidenceText(point: SurveyReadingPoint, labelFor: (key: string) => string) {
  const plural = (count: number) => `${count} ${count === 1 ? "response" : "responses"}`;
  return [
    ...point.evidence.dimensions.map(
      (entry) => `${labelFor(entry.key)}, ${plural(entry.responses)}`,
    ),
    ...point.evidence.teams.map((entry) => `${entry.name}, ${plural(entry.responses)}`),
  ].join("; ");
}

/** The fewest responses any part of a point rests on (for a "thin evidence" hint). */
export function weakestEvidence(point: SurveyReadingPoint): number | null {
  const counts = [
    ...point.evidence.dimensions.map((entry) => entry.responses),
    ...point.evidence.teams.map((entry) => entry.responses),
  ];
  return counts.length ? Math.min(...counts) : null;
}

/**
 * Pre-fill for the survey action form from an AI-suggested action. HR still
 * picks the owner and the due date. The dimension is the first one cited (the
 * action table holds keys up to 40 characters); the team only when exactly one
 * team is cited.
 */
export function actionPrefill(action: SurveyReadingAction) {
  const dimension = action.dimensions.find((key) => key.length <= 40) ?? "";
  const team = action.evidence.teams.length === 1 ? action.evidence.teams[0].team_id : "";
  return {
    title: action.title.slice(0, 240),
    description: action.detail,
    dimension,
    team_id: team,
  };
}

/** Plain words for what the card shows when there is no ready reading. */
export function readingStateText(reading: SurveyReading): { title: string; body: string } | null {
  if (reading.state === "ready") return null;
  if (!reading.configured)
    return {
      title: "AI reading is not set up",
      body: "Ask an administrator to set the OpenAI key and OPENAI_SURVEY_MODEL on the server. The figures below are complete without it.",
    };
  if (reading.state === "queued" || reading.state === "running")
    return {
      title: "Writing the reading",
      body: "The reading is made in the background and usually appears within a few minutes.",
    };
  if (reading.state === "error")
    return {
      title: "The last reading failed",
      body: `${readingErrorText(reading.error_code)} Press Analyse again to retry.`,
    };
  if (reading.state === "not_configured")
    return {
      title: "AI reading was not set up when this was asked for",
      body: "Press Analyse again now that it is set up.",
    };
  return {
    title: "No reading yet",
    body: "A reading is written once responses arrive, then at most once an hour while the survey is open, and once when it closes.",
  };
}
