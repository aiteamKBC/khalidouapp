// Spec 019 part C: Candidates list strings, in English. admin-candidates-ar.ts
// has the same keys (typed by CandidatesStrings). Numbers stay Western digits.

export const candidatesEn = {
  lang: "en" as "en" | "ar",
  title: "Candidates",
  descriptionHr:
    "Job candidates tested at the exam link during their interview. They are not staff and never see a score.",
  descriptionLeader:
    "Candidates who applied to your teams and their exam results. Only HR can change anything.",
  subject: "candidates",
  count: (total: number) => (total === 1 ? "1 candidate" : `${total} candidates`),

  filters: {
    searchLabel: "Search candidates",
    searchPlaceholderHr: "Name, email or position",
    searchPlaceholderLeader: "Name or position",
    status: "Status",
    team: "Team applied to",
    allTeams: "All teams",
    chosenTeam: "Chosen team",
    teamsFailed: "Couldn't load teams.",
    from: "Added from",
    to: "Added to",
  },
  status: { open: "Open", hired: "Hired", not_hired: "Not hired", all: "All" },

  filterWords: {
    q: (value: string) => `search “${value}”`,
    status: (status: string) => `status ${status}`,
    team: (name: string) => `team ${name}`,
    from: (day: string) => `added from ${day}`,
    to: (day: string) => `added to ${day}`,
  },

  columns: {
    name: "Candidate",
    position: "Position",
    team: "Team applied to",
    added: "Added",
    interview: "Interview",
    exams: "Exams done",
    daysLeft: "Days left",
    outcome: "Outcome",
  },
  caption: "Candidates",

  row: {
    examsNone: "None assigned",
    examsOf: (done: number, assigned: number) => `${done} of ${assigned}`,
    days: (days: number) => (days === 1 ? "1 day" : `${days} days`),
    expired: "Expired",
  },
  outcome: {
    hired: "Hired",
    not_hired: "Not hired",
    expired: "Sign-in expired",
    open: "Open",
  },

  empty: {
    open: {
      title: "No open candidates",
      hr: "Add a candidate to give them exams to take at the exam link during their interview.",
      leader: "Candidates who apply to your teams appear here while their interviews are open.",
    },
    hired: {
      title: "Nobody hired yet",
      hr: "Hired candidates become employees and are listed here for reference.",
      leader: "Hired candidates for your teams are listed here.",
    },
    not_hired: {
      title: "No candidates marked not hired",
      hr: "Their details are deleted six months after the decision.",
      leader: "Their details are deleted six months after the decision.",
    },
    all: {
      title: "No candidates yet",
      hr: "Add a candidate to start interview testing.",
      leader: "Nobody has applied to your teams yet.",
    },
    filteredTitle: "No candidate matches these filters",
  },

  export: {
    button: "Export",
    selected: (count: number) => `Export ${count} selected`,
    ignoredNote:
      "Status, search and added dates narrow this list only. The export covers every candidate with released results whose details are still kept.",
  },
};

export type CandidatesStrings = typeof candidatesEn;
