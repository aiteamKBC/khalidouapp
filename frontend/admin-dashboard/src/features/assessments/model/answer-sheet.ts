// Pure helpers for the answer sheet page and its PDF. No React, no I/O.
import type { AnswerOutcome, AnswerSheet } from "./admin-types";

/** Characters Windows and macOS refuse in a file name. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what a file name must not hold
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f]+/g;

/** Local calendar day of an ISO time as YYYY-MM-DD ("" when missing or invalid). */
export function localDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The PDF's file name: "<person> - <test> - <date taken>". Browsers name a
 * printed PDF after the document title, so this becomes the title while
 * printing. Unsafe characters become spaces; length is capped.
 */
export function pdfFileName(sheet: Pick<AnswerSheet, "person" | "exam" | "submitted_at">): string {
  const parts = [sheet.person.name, sheet.exam.title, localDay(sheet.submitted_at)]
    .map((part) => part.replace(UNSAFE, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return parts.join(" - ").slice(0, 150).trim() || "Answer sheet";
}

export const OUTCOME_TEXT: Record<AnswerOutcome, string> = {
  correct: "Correct",
  wrong: "Wrong",
  blank: "Not answered",
  marked: "Marked",
  awaiting_marking: "Waiting for marking",
  unscored: "Not scored",
};

/** Margin glyph per outcome (decorative; the text label carries the meaning). */
export const OUTCOME_MARK: Record<AnswerOutcome, string> = {
  correct: "✓",
  wrong: "✗",
  blank: "–",
  marked: "✎",
  awaiting_marking: "…",
  unscored: "·",
};

/**
 * The four counts on the sheet; they always add up to the number of questions.
 * Questions with an answer key are right, wrong or not answered; every other
 * answered question (marked, waiting for a mark, not scored) is "marked by a
 * person". ``byAi`` is the part of ``marked`` the AI marked.
 */
export type SheetTally = {
  correct: number;
  wrong: number;
  blank: number;
  marked: number;
  byAi: number;
};

export function tally(sheet: Pick<AnswerSheet, "items">): SheetTally {
  const counts: SheetTally = { correct: 0, wrong: 0, blank: 0, marked: 0, byAi: 0 };
  for (const item of sheet.items) {
    if (item.outcome === "correct") counts.correct += 1;
    else if (item.outcome === "wrong") counts.wrong += 1;
    else if (item.outcome === "blank") counts.blank += 1;
    else {
      counts.marked += 1;
      if (item.mark_source === "ai") counts.byAi += 1;
    }
  }
  return counts;
}

/** "18 correct ... out of 20 questions" without the closing key sentence. */
export function tallyText(counts: SheetTally, total: number): string {
  const parts = [
    `${counts.correct} correct`,
    `${counts.wrong} wrong`,
    `${counts.blank} not answered`,
  ];
  const byPerson = counts.marked - counts.byAi;
  if (byPerson) parts.push(`${byPerson} marked by a person`);
  if (counts.byAi) parts.push(`${counts.byAi} marked by AI`);
  return `${parts.join(", ")}, out of ${total} questions.`;
}

/** "Marked 1 (0 to 1)" for any question with a saved mark, keyed or not. */
export function markText(
  item: Pick<AnswerSheet["items"][number], "mark" | "mark_min" | "mark_max">,
) {
  if (item.mark === null || item.mark === undefined) return "";
  return `Marked ${item.mark} (${item.mark_min} to ${item.mark_max})`;
}

/** Passages are printed once, above the first question that uses them. */
export function firstUseOfPassages(sheet: Pick<AnswerSheet, "items">): Map<number, string> {
  const seen = new Set<string>();
  const output = new Map<number, string>();
  for (const item of sheet.items) {
    if (item.passage_id && !seen.has(item.passage_id)) {
      seen.add(item.passage_id);
      output.set(item.number, item.passage_id);
    }
  }
  return output;
}

export const personLabel = (kind: AnswerSheet["person"]["kind"]) =>
  kind === "candidate" ? "Candidate" : "Employee";

// ---- spec 015: leaving the exam page (HR only) -------------------------------------

/** "45 s", "2 min 10 s", "2 min", "1 h 5 min", "1 h". Whole seconds, never negative. */
export function awayText(totalSeconds: number): string {
  const seconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0;
  if (seconds < 60) return `${seconds} s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

/**
 * The answer sheet line, e.g. "Left the exam page 4 times, 2 min 10 s in total"
 * or "Did not leave the exam page". null when the server sent nothing: a
 * non-HR reader, or a sheet from before spec 015. No warning or judgement.
 */
export function leftPageText(
  left: { count: number; seconds: number } | null | undefined,
): string | null {
  if (!left) return null;
  const count = Number.isFinite(left.count) ? Math.max(0, Math.floor(left.count)) : 0;
  if (count === 0) return "Did not leave the exam page";
  const times = count === 1 ? "once" : `${count} times`;
  return `Left the exam page ${times}, ${awayText(left.seconds)} in total`;
}
