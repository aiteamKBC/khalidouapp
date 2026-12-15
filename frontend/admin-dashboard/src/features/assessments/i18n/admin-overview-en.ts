// Spec 019 Overview strings (English). admin-overview-ar.ts has the same keys;
// overview.test.ts checks that. Numbers are formatted by model/overview.ts.

export const overviewEn = {
  lang: "en" as const,
  page: {
    title: "Assessments",
    descriptionHr: "Exams and results across the company.",
    descriptionLeader: "Exams and results for your teams.",
    updating: "Updating…",
    staleNote: "Couldn't refresh these numbers. Showing the last loaded copy.",
  },
  filters: {
    label: "Filters",
    from: "From",
    to: "To",
    team: "Team",
    allTeams: "All teams",
    teamsFailed: "Couldn't load teams.",
    type: "People",
    everyone: "Everyone",
    employees: "Employees",
    candidates: "Candidates",
    reset: "Reset filters",
    showing: (from: string, to: string) => `Showing ${from} to ${to}`,
    lastDays: (days: number) => `last ${days} days`,
    range: (from: string, to: string) => `${from} to ${to}`,
  },
  tiles: {
    examsTaken: "Exams taken",
    passRate: "Pass rate",
    averageScore: "Average score",
    waitingMarking: "Waiting for marking",
    candidatesInProgress: "Candidates in progress",
    outOfTen: "out of 10",
    noResults: "No results in this period",
    rightNow: "Right now, all dates",
    openList: (label: string) => `${label}: open the list`,
    up: "Up",
    down: "Down",
    same: (days: number) => `Same as the previous ${days} days`,
    noCompare: (days: number) => `No results in the previous ${days} days to compare`,
    vsPrevious: (days: number) => `vs previous ${days} days`,
    points: (value: string) => `${value} points`,
    upCount: (value: string, percent: string | null) => (percent ? `${value} (${percent})` : value),
  },
  needs: {
    title: "Needs action",
    allClear: "Nothing is waiting for you.",
    countUnknown: "Couldn't load this count.",
    requests: "Exam requests to approve",
    requestsAction: "Review requests",
    codes: "People ready for an exam code",
    codesAction: "Reveal codes",
    toMark: "Answers to mark",
    toMarkAction: "Mark answers",
    held: "Results waiting to be released",
    heldAction: "Review held results",
  },
  charts: {
    view: "View as",
    chart: "Chart",
    table: "Table",
    loading: "Loading chart…",
    byTest: (period: string) => `Average score by test, ${period}`,
    byTestNote: "Scores out of 10. The pink tick on each bar is that test's pass mark.",
    distribution: (period: string) => `How scores are spread, ${period}`,
    distributionNote: "Number of results in each score band, out of 10.",
    byTeam: (period: string) => `Pass rate by team, ${period}`,
    byTeamNote: (min: number) =>
      `Teams with fewer than ${min} results show "Not enough data" instead of a rate.`,
    weekly: (period: string) => `Exams taken per week, ${period}`,
    weeklyNote: "Weeks start on Monday.",
    test: "Test",
    taken: "Taken",
    average: "Average score",
    passRate: "Pass rate",
    passMark: "Pass mark",
    band: "Score band",
    results: "Results",
    team: "Team",
    weekOf: "Week of",
    notEnoughData: "Not enough data",
    notEnoughDetail: (taken: number) =>
      taken === 1 ? "Not enough data (1 result)" : `Not enough data (${taken} results)`,
    passedShort: (rate: string) => `${rate} passed`,
    emptyByTest: "No test has a released result in this period.",
    emptyDistribution: "No scores in this period.",
    emptyByTeam: "No team has a released result in this period.",
    emptyWeekly: "No exams were taken in these weeks.",
    noValue: "No results",
  },
  recent: {
    title: "Latest released results",
    name: "Name",
    test: "Test",
    score: "Score",
    outcome: "Outcome",
    released: "Released",
    passed: "Passed",
    notYet: "Not yet",
    candidate: "Candidate",
    openAnswers: (name: string) => `Open ${name}'s answers`,
    empty: "No results have been released in this period.",
  },
  empty: {
    title: "No exams were taken in this period",
    body: "Results appear here once an exam is submitted and its result is released. Try a longer date range.",
    widen: "Show the last 90 days",
    reset: "Reset filters",
  },
  error: {
    title: "Couldn't load the overview.",
    fallback: "The server didn't answer.",
    retry: "Try again",
    forbidden: "You can't see these results with the chosen filters.",
  },
};

type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Widen<R>
    : T extends object
      ? { [K in keyof T]: Widen<T[K]> }
      : T;

export type OverviewStrings = Omit<Widen<typeof overviewEn>, "lang"> & { lang: "en" | "ar" };
