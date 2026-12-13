// Display labels for bank metadata (pure).
import type { AssessmentKind, Track } from "./contracts";

export const KIND_TEXT: Record<AssessmentKind, string> = {
  exam: "Exam",
  reasoning: "Reasoning",
  conduct: "Conduct",
  questionnaire: "Questionnaire",
  staff_survey: "Staff survey",
  checkin: "Check-in",
  wellbeing: "Wellbeing",
};

export const TRACK_TEXT: Record<Track, string> = { exam: "Exam device", open: "Own device" };

export const TEST_STATE_TEXT = {
  draft: "Draft",
  published: "Published",
  retired: "Retired",
} as const;
export const TEST_STATE_TONE = {
  draft: "draft",
  published: "approved",
  retired: "inactive",
} as const;
export const LEVELS = [1, 2, 3, 4, 5, 6] as const;

/** Shown when the server withholds a test's questions from a leader who can take it. */
export const CONTENT_WITHHELD_TEXT =
  "You can be given this test, so its questions are hidden from you.";
