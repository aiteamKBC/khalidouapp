// Spec 014: pure view models for the candidate screens on the exam device.
//
// Rule 1 of the contract: a candidate never sees a result. Every mapping
// below copies only the fields it names, so a score, pass mark, section score
// or feedback that a server sent by mistake can never reach a screen.

import type {
  CandidateExamList,
  CandidateNotice,
  CandidateStationExam,
  StationPerson,
} from "./candidates";
import type { Iso, Language } from "./contracts";
import type { FinishReason } from "./stationMachine";

/** Sign-in's `person`; anything but "candidate" (or nothing) is an employee. */
export const stationPersonOf = (value: unknown): StationPerson =>
  value === "candidate" ? "candidate" : "employee";

export type CandidateExamCard = {
  requestId: string;
  title: string;
  titleAr: string;
  /** "Python, Level 2, 40 minutes, 30 questions" split into short facts. */
  facts: string[];
  state: CandidateStationExam["state"];
  /** The button on the card, or null when the exam can't be chosen. */
  action: "Start" | "Resume" | null;
  /** What a screen reader hears for the card's state. */
  stateLabel: string;
  languages: Language[];
};

const STATES: CandidateStationExam["state"][] = ["available", "in_progress", "taken"];

/** One card per assigned exam, copying only the allowed fields. */
export function candidateExamCard(exam: CandidateStationExam): CandidateExamCard {
  const state = STATES.includes(exam.state) ? exam.state : "taken";
  const facts: string[] = [];
  if (exam.subject) facts.push(exam.subject);
  if (exam.level) facts.push(`Level ${exam.level}`);
  if (exam.time_limit_minutes) facts.push(`${exam.time_limit_minutes} minutes`);
  if (exam.item_count)
    facts.push(exam.item_count === 1 ? "1 question" : `${exam.item_count} questions`);
  return {
    requestId: exam.request_id,
    title: exam.title,
    titleAr: exam.title_ar ?? "",
    facts,
    state,
    action: state === "available" ? "Start" : state === "in_progress" ? "Resume" : null,
    stateLabel:
      state === "available"
        ? "Ready to take"
        : state === "in_progress"
          ? "Open, not finished"
          : "Taken",
    languages: Array.isArray(exam.languages) ? [...exam.languages] : [],
  };
}

export type CandidateListView = {
  candidateName: string;
  codeExpiresAt: Iso;
  cards: CandidateExamCard[];
  /** Exams still to take (available or open). */
  left: number;
  total: number;
};

/** The exam list screen: open exams first, taken ones last, server order kept within each. */
export function candidateListView(list: CandidateExamList): CandidateListView {
  const cards = (list.exams ?? []).map(candidateExamCard);
  const rank = (card: CandidateExamCard) =>
    card.state === "in_progress" ? 0 : card.state === "available" ? 1 : 2;
  const ordered = cards
    .map((card, index) => ({ card, index }))
    .sort((a, b) => rank(a.card) - rank(b.card) || a.index - b.index)
    .map(({ card }) => card);
  return {
    candidateName: list.candidate_name,
    codeExpiresAt: list.code_expires_at,
    cards: ordered,
    left: ordered.filter((card) => card.action !== null).length,
    total: ordered.length,
  };
}

/** The notice, copying only its four sentences. */
export const candidateNoticeView = (notice: CandidateNotice | null | undefined) =>
  notice
    ? {
        heading: notice.heading,
        collected: notice.collected,
        whoSees: notice.who_sees,
        deletion: notice.deletion,
        ar: {
          heading: notice.heading_ar ?? "",
          collected: notice.collected_ar ?? "",
          whoSees: notice.who_sees_ar ?? "",
          deletion: notice.deletion_ar ?? "",
        },
      }
    : null;

export type CodeValidity = { expired: boolean; text: string };

const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The code's remaining time in plain words, e.g.
 * "Your code works for 3 hours and 20 minutes more, until 17:40."
 * `until` is the clock time already formatted for the device ("" to leave it out).
 */
export function codeValidity(
  expiresAt: Iso | null | undefined,
  nowMs: number,
  until = "",
): CodeValidity {
  const end = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  if (Number.isNaN(end)) return { expired: false, text: "" };
  const left = end - nowMs;
  if (left <= 0) return { expired: true, text: "Your code has run out. Ask HR for a new one." };
  const tail = until ? `, until ${until}.` : ".";
  if (left < 60_000)
    return { expired: false, text: `Your code works for less than a minute more${tail}` };
  const minutes = Math.floor(left / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const span =
    hours === 0
      ? unit(rest, "minute")
      : rest === 0
        ? unit(hours, "hour")
        : `${unit(hours, "hour")} and ${unit(rest, "minute")}`;
  return { expired: false, text: `Your code works for ${span} more${tail}` };
}

export type CandidateFinishedView = { title: string; lead: string | null; action: string };

/**
 * The candidate's thank-you screen: one sentence and a way back to the list.
 * It has no score, pass mark or feedback, by design. When time ran out it also
 * says why the exam ended.
 */
export function candidateFinishedView(reason: FinishReason): CandidateFinishedView {
  return {
    title: "Thank you, your answers were submitted",
    lead: reason === "time_up" ? "The time for this exam ran out." : null,
    action: "Back to my exams",
  };
}
