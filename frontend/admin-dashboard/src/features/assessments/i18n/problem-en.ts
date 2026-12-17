// Spec 021 part 3: "Report a problem" on the exam page, the exam list and the
// questionnaire player, in English. problem-ar.ts has the same keys.

export const problemEn = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en" as "en" | "ar",
  open: "Report a problem",
  title: "Report a problem",
  intro:
    "Tell HR what went wrong. Your timer keeps running and your answers stay as they are while you write.",
  type: "What is the problem?",
  chooseType: "Choose what the problem is.",
  types: {
    page_not_loading: "The page is not loading",
    cannot_answer: "I cannot answer a question",
    picture_missing: "A picture is missing",
    timer_wrong: "The timer looks wrong",
    other: "Something else",
  },
  message: "What happened? (optional)",
  messageHint: "For example: which question, and what you saw on the screen.",
  count: (used: number, max: number) => `${used} of ${max} characters`,
  attached:
    "We also send the question number, the page language, your browser and screen size, whether you are online, and the last errors this page saw. Never your answers.",
  send: "Send report",
  sending: "Sending…",
  cancel: "Cancel",
  sent: "Report sent. HR will look into it. You can carry on.",
  failed: "The report wasn't sent. Check your connection and try again.",
  tooMany: "Too many reports in a minute. Wait a moment and try again.",
  close: "Close",
};

export type ProblemStrings = typeof problemEn;
