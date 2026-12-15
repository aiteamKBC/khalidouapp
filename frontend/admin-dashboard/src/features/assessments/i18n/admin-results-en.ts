// Spec 019 part C: Results page strings, in English. admin-results-ar.ts has
// the same keys (typed by ResultsStrings). Numbers stay Western digits.

export const resultsEn = {
  lang: "en" as "en" | "ar",
  title: "Results",
  descriptionHr:
    "Every exam result, with submitted questionnaires and conduct papers. Correct answers are never shown here.",
  descriptionLeader: "Exam scores for your teams only. Questionnaire answers are private to HR.",
  subject: "results",
  count: (total: number) => (total === 1 ? "1 result" : `${total} results`),

  filters: {
    searchLabel: "Search by name",
    searchPlaceholder: "Name",
    team: "Team",
    allTeams: "All teams",
    chosenTeam: "Chosen team",
    teamsFailed: "Couldn't load teams.",
    testSearch: "Search by title or code",
    testSearchLabel: "Search tests",
    test: "Test",
    allTests: "All tests",
    chosenTest: "Chosen test",
    testsLoading: "Loading tests…",
    testsFailed: "Couldn't load tests. Search again.",
    noTestMatch: "No published test matches.",
    moreTests: (shown: number) =>
      `Showing the first ${shown}. Type a title or code to find others.`,
    type: "People",
    everyone: "Everyone",
    employees: "Employees",
    candidates: "Candidates",
    outcome: "Outcome",
    anyOutcome: "Any outcome",
    passed: "Passed",
    notYet: "Not yet",
    state: "Result state",
    anyState: "Any state",
    released: "Released",
    awaitingMarking: "Waiting for marking",
    heldForReview: "Held for HR",
    from: "Submitted from",
    to: "Submitted to",
  },

  /** How an active filter reads in "Filtered by …". */
  filterWords: {
    q: (value: string) => `name “${value}”`,
    team: (name: string) => `team ${name}`,
    test: (name: string) => `test ${name}`,
    typeEmployee: "employees only",
    typeCandidate: "candidates only",
    outcomePass: "passed only",
    outcomeNotYet: "not yet only",
    state: (state: string) => `state ${state}`,
    from: (day: string) => `submitted from ${day}`,
    to: (day: string) => `submitted to ${day}`,
  },

  columns: {
    name: "Name",
    team: "Team",
    test: "Test",
    score: "Score / 10",
    outcome: "Outcome",
    state: "State",
    submitted: "Submitted",
    actions: "Actions",
  },
  caption: "Assessment results",

  row: {
    candidate: "Candidate",
    open: (name: string) => `Open ${name}'s results`,
    noScore: "No score",
    markedByAi: "Marked by AI",
    answers: "Answers",
    answersOf: (name: string, code: string) => `Answers of ${name} for ${code}`,
    release: "Release result",
    releasing: "Releasing…",
    releaseFailed: "The result could not be released. Refresh and try again.",
    more: (name: string, code: string) => `More actions for ${name} ${code}`,
    deleteItem: "Delete answers and result",
    aiShort: "AI",
    passMark: (mark: string) => `Pass mark ${mark}`,
  },
  outcomeWord: { passed: "Passed", notYet: "Not yet", none: "—" },
  stateWord: {
    released: "Released",
    awaiting_marking: "Waiting for marking",
    held_for_review: "Held for HR",
    submitted: "Submitted",
  },

  empty: {
    title: "No results yet",
    body: "Results appear here when people submit their tests.",
    cta: "Assign tests",
    filteredTitle: "No results match these filters",
  },

  export: {
    button: "Export",
    selected: (count: number) => `Export ${count} selected`,
    stateNote: "The state filter narrows this table only: the export covers released results only.",
  },

  remove: {
    title: (name: string) => `Delete ${name}'s answers and result?`,
    body: (test: string, code: string, day: string) =>
      `${test} (${code}), submitted ${day}. This erases the answers and the result for good. It cannot be undone. The deletion is recorded in the audit log without its content.`,
    keep: "Keep it",
    confirm: "Delete for good",
    done: "Answers and result deleted.",
    failed: "Couldn't delete the attempt.",
  },

  panel: {
    title: (name: string) => name,
    description: "Scores across every test, the stored AI summary and links to the full report.",
    loading: "Loading this person's results…",
    subject: "this person's results",
    scores: "Scores across tests",
    noTests: "Nothing assigned or taken yet.",
    tableCaption: (name: string) => `Assessments of ${name}`,
    summary: "AI summary",
    noSummary: "No AI summary yet. Write one from the full report.",
    summaryFailed: "Couldn't load the AI summary.",
    summaryStale: "Stale: newer results arrived after it was written.",
    summaryWritten: (day: string) => `Written ${day}`,
    overview: "Overview",
    strengths: "Strengths",
    needsChecking: "Needs checking",
    nextStep: "Suggested next step",
    nothingNoted: "Nothing noted.",
    fullReport: "Full report",
    retry: "Try again",
    employee: "Employee",
    candidate: "Candidate",
  },
};

export type ResultsStrings = typeof resultsEn;
