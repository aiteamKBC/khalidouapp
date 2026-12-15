// Spec 016: the assessment report (HR only). Pure types and helpers; every
// score, count and pass mark comes from the server and is never computed here.

import type { AnswerSheet } from "./admin-types";
import type { Iso, Uuid } from "./contracts";

export type ReportLanguage = "en" | "ar";

export type ReportAttempt = {
  attempt_id: Uuid;
  instrument_code: string;
  title: string;
  level: number | null;
  submitted_at: Iso | null;
  state: string;
  released: boolean;
  selected: boolean;
};

export type ReportTile = {
  attempt_id: Uuid;
  code: string;
  title: string;
  score_total: number | null;
  pass_mark: number;
  passed: boolean | null;
  sections: { name: string; score: number | null }[];
};

export type ReviewNoteKind = "no_key" | "mark_differs" | "awaiting" | "unreleased";

export type ReviewNote = {
  kind: ReviewNoteKind | string;
  attempt_id: Uuid;
  code: string;
  item_number: number | null;
  text: string;
};

export type ReportSummaryText = {
  overview: string;
  strengths: string[];
  needs_checking: string[];
  next_step: string;
};

export type ReportSummary = {
  id: Uuid;
  language: ReportLanguage;
  model: string;
  generated_at: Iso;
  generated_by: string;
  attempt_ids: Uuid[];
  stale: boolean;
  text: ReportSummaryText;
  history: { id: Uuid; generated_at: Iso; generated_by: string; language: ReportLanguage }[];
};

export type AssessmentReport = {
  person: {
    id: Uuid;
    name: string;
    kind: "employee" | "candidate";
    role: string;
    team: string | null;
  };
  language: ReportLanguage;
  attempts: ReportAttempt[];
  tiles: ReportTile[];
  review_notes: ReviewNote[];
  sheets: AnswerSheet[];
  summary: ReportSummary | null;
  ai: { configured: boolean };
  footer: { disclaimer: string; confidentiality: string };
};

export type ReportFormat = "pdf" | "html";

/** What the page asks for. `attemptIds` null = the server's default (every released attempt). */
export type ReportParams = {
  attemptIds: Uuid[] | null;
  language: ReportLanguage;
};

// ---- attempt selection ------------------------------------------------------

/** The default pick: every released attempt (only released ones can be chosen). */
export const defaultSelection = (attempts: readonly ReportAttempt[]): Uuid[] =>
  attempts.filter((attempt) => attempt.released).map((attempt) => attempt.attempt_id);

/** The attempts the shown report covers, as the server marked them. */
export const shownSelection = (attempts: readonly ReportAttempt[]): Uuid[] =>
  attempts
    .filter((attempt) => attempt.released && attempt.selected)
    .map((attempt) => attempt.attempt_id);

/**
 * Tick or untick one attempt. Unreleased attempts cannot be picked and the
 * last ticked attempt cannot be unticked (a report needs at least one test).
 * Returns null when the result is the default pick, so the request stays plain.
 */
export function toggleAttempt(
  attempts: readonly ReportAttempt[],
  current: readonly Uuid[],
  attemptId: Uuid,
): Uuid[] | null {
  const attempt = attempts.find((entry) => entry.attempt_id === attemptId);
  if (!attempt?.released) return sameSet(current, defaultSelection(attempts)) ? null : [...current];
  const next = current.includes(attemptId)
    ? current.filter((id) => id !== attemptId)
    : [...current, attemptId];
  if (next.length === 0) return sameSet(current, defaultSelection(attempts)) ? null : [...current];
  // Keep the newest-first order of the list.
  const ordered = attempts.map((entry) => entry.attempt_id).filter((id) => next.includes(id));
  return sameSet(ordered, defaultSelection(attempts)) ? null : ordered;
}

/** True when this checkbox may not be changed (unreleased, or the last one ticked). */
export const attemptLocked = (attempt: ReportAttempt, current: readonly Uuid[]) =>
  !attempt.released || (current.length === 1 && current[0] === attempt.attempt_id);

function sameSet(left: readonly string[], right: readonly string[]) {
  if (left.length !== right.length) return false;
  const set = new Set(left);
  return right.every((id) => set.has(id));
}

/** Stable query-key part for a selection: the same set gives the same key. */
export const selectionKey = (attemptIds: readonly Uuid[] | null) =>
  attemptIds === null ? "default" : [...attemptIds].sort().join(",");

/** Query parameters for GET report / download. attempt_ids repeats. */
export function reportSearch(
  params: ReportParams,
  extra: Record<string, string | boolean | undefined> = {},
): string {
  const search = new URLSearchParams();
  for (const id of params.attemptIds ?? []) search.append("attempt_ids", id);
  search.set("language", params.language);
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== false) search.set(key, String(value));
  }
  return search.toString();
}

// ---- summary state ----------------------------------------------------------

export type SummaryState = "none" | "fresh" | "stale";

export const summaryState = (report: Pick<AssessmentReport, "summary">): SummaryState =>
  report.summary === null ? "none" : report.summary.stale ? "stale" : "fresh";

/** What the summary card offers: generate, regenerate, or nothing when AI isn't set up. */
export function summaryAction(
  report: Pick<AssessmentReport, "summary" | "ai" | "attempts">,
): "generate" | "regenerate" | "unavailable" | "nothing_released" {
  if (!report.ai.configured) return "unavailable";
  if (shownSelection(report.attempts).length === 0) return "nothing_released";
  return report.summary ? "regenerate" : "generate";
}

/** Labels inside the summary body, in the report language. */
export const SUMMARY_LABELS: Record<
  ReportLanguage,
  { overview: string; strengths: string; needs_checking: string; next_step: string; none: string }
> = {
  en: {
    overview: "Overview",
    strengths: "Strengths",
    needs_checking: "Needs checking",
    next_step: "Suggested next step",
    none: "Nothing noted.",
  },
  ar: {
    overview: "نظرة عامة",
    strengths: "نقاط القوة",
    needs_checking: "ما يحتاج إلى مراجعة",
    next_step: "الخطوة التالية المقترحة",
    none: "لا شيء.",
  },
};

/** Messages for the summary call's known errors; the server's message otherwise. */
export function summaryErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "REPORT_AI_NOT_CONFIGURED":
      return "AI summaries aren't set up on this server. Scores, notes and answer sheets below still work.";
    case "REPORT_AI_FAILED":
      return "The AI didn't return a usable summary. The previous summary, if any, is unchanged. Try again in a minute.";
    case "REPORT_NOTHING_RELEASED":
      return "Choose at least one released test before writing a summary.";
    case "NETWORK_TIMEOUT":
      return "The AI took too long to answer. The previous summary, if any, is unchanged. Try again.";
    default:
      return fallback;
  }
}

// ---- review notes and attempt states ---------------------------------------

export const REVIEW_NOTE_LABEL: Record<ReviewNoteKind, string> = {
  no_key: "No answer key",
  mark_differs: "Mark differs from key",
  awaiting: "Waiting for marking",
  unreleased: "Not released",
};

export const reviewNoteLabel = (kind: string) =>
  REVIEW_NOTE_LABEL[kind as ReviewNoteKind] ?? "Check";

const ATTEMPT_STATE: Record<string, string> = {
  released: "Released",
  awaiting_marking: "Waiting for marking",
  held: "Held",
  submitted: "Submitted",
};

export const attemptStateText = (state: string) =>
  ATTEMPT_STATE[state] ?? (state ? state.replace(/_/g, " ") : "Not released");

export const personKindText = (kind: AssessmentReport["person"]["kind"]) =>
  kind === "candidate" ? "Candidate" : "Employee";

// ---- downloads --------------------------------------------------------------

/**
 * The file name from a Content-Disposition header. `filename*` (RFC 5987,
 * percent-encoded UTF-8) wins over `filename`. Path parts and characters a
 * file system refuses are removed. Null when the header has no usable name.
 */
export function filenameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (extended) {
    const raw = extended[1].trim().replace(/^"(.*)"$/, "$1");
    const match = /^([\w-]*)'[^']*'(.*)$/.exec(raw);
    const encoded = match ? match[2] : raw;
    try {
      const name = safeFileName(decodeURIComponent(encoded));
      if (name) return name;
    } catch {
      // A malformed escape: fall back to the plain filename.
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*("((?:[^"\\]|\\.)*)"|[^;]*)/i.exec(header);
  if (plain) {
    const value = plain[2] !== undefined ? plain[2].replace(/\\(.)/g, "$1") : plain[1].trim();
    const name = safeFileName(value);
    if (name) return name;
  }
  return null;
}

function safeFileName(value: string): string {
  const base = value.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f<>:"|?*]/g, "").trim();
}

/** Used only when the server's header can't be read (e.g. not exposed by CORS). */
export function fallbackReportFileName(name: string, format: ReportFormat, today: Date): string {
  const day = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  const person = safeFileName(name.replace(/[\\/]/g, " ")).replace(/\s+/g, " ") || "Person";
  return `${person} - Assessment report - ${day}.${format}`;
}

/** How a failed download is handled: ask about the stale summary, explain, or show the error. */
export function downloadFailure(
  status: number | undefined,
  code: string | undefined,
): "confirm_stale" | "pdf_unavailable" | "error" {
  if (status === 409 && code === "REPORT_SUMMARY_STALE") return "confirm_stale";
  if (status === 503 && code === "REPORT_PDF_UNAVAILABLE") return "pdf_unavailable";
  return "error";
}
