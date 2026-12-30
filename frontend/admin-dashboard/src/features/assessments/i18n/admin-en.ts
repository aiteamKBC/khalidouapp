// Spec 019: strings for the admin Assessments navigation, in English.
// admin-ar.ts must have exactly the same keys (the type checker enforces it).
// Numbers stay Western digits in both languages.

export const adminEn = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en" as "en" | "ar",

  navLabel: "Assessments",
  groupNavLabel: "Assessments sections",
  itemNavLabel: (group: string) => `${group} pages`,

  group: {
    overview: "Overview",
    exams: "Exams",
    tests: "Tests",
    results: "Results",
    employees: "Employees",
    candidates: "Candidates",
  },
  item: {
    overview: "Overview",
    requests: "Requests",
    sessions: "Codes & sessions",
    assignments: "Assignments",
    schedule: "Schedule",
    bank: "Test bank",
    import: "Import",
    settings: "Access & tests by team",
    results: "All results",
    grid: "Team grid",
    marking: "Marking",
    plans: "Development plans",
    insights: "Survey insights",
    team_analysis: "Team analysis",
    logs: "Logs",
    employees: "Employees",
    candidates: "Candidates",
  },

  /** Screen-reader text after a badge number. */
  badgeWaiting: (count: number) => `${count} waiting for you`,
  badgeToMark: (count: number) => `${count} to mark`,

  languageSwitch: "Language",
  languageEnglish: "EN",
  languageArabic: "عربي",
  languageEnglishName: "English",
  languageArabicName: "Arabic",
};

export type AdminStrings = typeof adminEn;
