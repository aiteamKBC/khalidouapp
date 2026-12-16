// Spec 015: pure view models for the exam list on /exam (employees and
// candidates) and the candidate's thank-you screen.
//
// Rule 1 of spec 014: a candidate never sees a result. Every mapping below
// copies only the fields it names, so a score, pass mark, section score or
// feedback that a server sent by mistake can never reach a screen.

import type { CandidateNotice, StationPerson } from "./candidates";
import type { Language } from "./contracts";
import type { FinishReason } from "./stationMachine";
import type { StationExamList, StationListExam } from "./stationView";

/** Sign-in's `person`; anything but "candidate" (or nothing) is an employee. */
export const stationPersonOf = (value: unknown): StationPerson =>
  value === "candidate" ? "candidate" : "employee";

export type ExamCard = {
  requestId: string;
  title: string;
  titleAr: string;
  /** "Python, Level 2, 40 minutes, 30 questions" split into short facts. */
  facts: string[];
  state: StationListExam["state"];
  /** The button on the card, or null when the exam can't be chosen. */
  action: "Start" | "Resume" | null;
  /** What a screen reader hears for the card's state. */
  stateLabel: string;
  /** Spec 022: the window (UTC), shown in the company's time zone. */
  availableFrom: string | null;
  availableUntil: string | null;
  languages: Language[];
};

const STATES: StationListExam["state"][] = [
  "available",
  "in_progress",
  "taken",
  "scheduled",
  "closed",
];

const STATE_LABELS: Record<StationListExam["state"], string> = {
  available: "Ready to take",
  in_progress: "Open, not finished",
  taken: "Taken",
  scheduled: "Not open yet",
  closed: "Closed",
};

/** One card per exam on the list, copying only the allowed fields. */
export function examCard(exam: StationListExam): ExamCard {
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
    stateLabel: STATE_LABELS[state],
    availableFrom: exam.available_from ?? null,
    availableUntil: exam.available_until ?? null,
    languages: Array.isArray(exam.languages) ? [...exam.languages] : [],
  };
}

export type ExamListView = {
  name: string;
  person: StationPerson;
  cards: ExamCard[];
  /** Exams still to take (available or open). */
  left: number;
  total: number;
  /** Every exam is taken: show the finish screen and sign out. */
  allDone: boolean;
};

/** The exam list screen: open exams first, taken ones last, server order kept within each. */
export function examListView(list: StationExamList): ExamListView {
  const cards = (list.exams ?? []).map(examCard);
  const RANK: Record<ExamCard["state"], number> = {
    in_progress: 0,
    available: 1,
    scheduled: 2,
    closed: 3,
    taken: 4,
  };
  const rank = (card: ExamCard) => RANK[card.state];
  const ordered = cards
    .map((card, index) => ({ card, index }))
    .sort((a, b) => rank(a.card) - rank(b.card) || a.index - b.index)
    .map(({ card }) => card);
  const left = ordered.filter((card) => card.action !== null).length;
  return {
    name: list.name,
    person: stationPersonOf(list.person),
    cards: ordered,
    left,
    total: ordered.length,
    // Trust the server's flag; a list whose exams are all taken is done too.
    // Spec 022: a scheduled or closed exam is not taken, so it never finishes the list.
    allDone:
      list.all_done === true ||
      (ordered.length > 0 && ordered.every((card) => card.state === "taken")),
  };
}

/** The candidate notice, copying only its four sentences; null for employees. */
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

// ---- spec 022: availability window ------------------------------------------------

/**
 * "14 Jan, 09:00" in the company's time zone, in the screen language. An
 * unknown zone falls back to the computer's own clock.
 */
export function windowTime(
  iso: string | null | undefined,
  language: Language,
  timeZone?: string | null,
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  const locale = language === "ar" ? "ar-EG" : "en-GB";
  try {
    return date.toLocaleString(locale, timeZone ? { ...options, timeZone } : options);
  } catch {
    return date.toLocaleString(locale, options);
  }
}

/** Which window sentence an exam needs, with its formatted times; null for none. */
export function windowLine(
  card: Pick<ExamCard, "state" | "availableFrom" | "availableUntil">,
  language: Language,
  timeZone?: string | null,
): { kind: "opens" | "closed" | "until"; time: string } | null {
  if (card.state === "scheduled" && card.availableFrom)
    return { kind: "opens", time: windowTime(card.availableFrom, language, timeZone) };
  if (card.state === "closed" && card.availableUntil)
    return { kind: "closed", time: windowTime(card.availableUntil, language, timeZone) };
  if (card.state === "available" && card.availableUntil)
    return { kind: "until", time: windowTime(card.availableUntil, language, timeZone) };
  return null;
}
