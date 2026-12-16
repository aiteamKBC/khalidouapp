// Spec 022: every string of the employee's job description section, in
// English. ar.ts has the same keys (typed by EmployeeJdStrings).

export const en = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en" as "en" | "ar",
  heading: "My job description",
  loading: "Loading your job description…",
  loadFailed: "Your job description didn't load.",
  tryAgain: "Try again",
  none: "You don't have a job description in Khaliduo yet. HR will send it to you here.",

  pendingBanner: "HR sent you a job description to read. Approve it, or ask for changes.",
  pendingBannerNew: (number: number) =>
    `HR sent you version ${number} of your job description. Read what changed, then approve it or ask for changes.`,
  sentOn: (day: string) => `Sent on ${day}`,
  whatChanged: "What changed",
  compare: "Highlight the changes since the version you last saw",
  compareLegend: "Added text is underlined in green. Removed text is struck through in red.",
  noChanges: "The text is the same as the version you last saw.",
  approve: "Approve",
  requestChanges: "Request changes",

  approveTitle: "You are approving this job description",
  approveBody: (title: string, number: number) =>
    `You confirm that “${title}”, version ${number}, describes your job. HR is told, and a PDF copy is kept for you.`,
  approveConfirm: "Approve",
  approving: "Approving…",
  approved: "Approved. Thank you.",
  approveFailed: "Couldn't approve.",
  changedSinceOpened:
    "HR changed this job description after you opened it. The new text is shown now; read it before you approve.",
  cancel: "Cancel",

  changesTitle: "Request changes",
  editTitle: "Request an edit",
  changesBody: "Tell HR what should change. They will send you a new version.",
  editBody:
    "Your approved job description stays in force. Tell HR what should change and they will send you a new version.",
  comment: "Your comment",
  commentHint: (min: number, max: number) => `Between ${min} and ${max} characters.`,
  commentCount: (count: number, max: number) => `${count} of ${max} characters`,
  commentShort: (min: number) => `Write at least ${min} characters.`,
  commentLong: (max: number) => `Keep it to ${max} characters.`,
  section: "Which section (optional)",
  anySection: "The whole job description",
  send: "Send to HR",
  sending: "Sending…",
  sentToHr: "Sent to HR.",
  sendFailed: "Couldn't send.",

  waitingBanner: (day: string) =>
    `You asked for changes on ${day}. HR will send you a new version.`,
  editWaitingBanner: (day: string) =>
    `You asked for an edit on ${day}. Your approved job description stays in force until HR sends a new version.`,
  yourComment: "Your comment",

  inForce: "In force",
  approvedOn: (day: string) => `Approved on ${day}`,
  version: (number: number) => `Version ${number}`,
  downloadPdf: "Download PDF",
  downloading: "Preparing the PDF…",
  downloadFailed: "Couldn't download the PDF.",
  requestEdit: "Request an edit",
};

export type EmployeeJdStrings = typeof en;
