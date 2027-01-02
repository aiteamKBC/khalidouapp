// Spec 024 strings (English): assigning several tests, the outcome screen, the
// audience picker, a test's family. questionnaires-assign-ar.ts has the same keys.

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export const assignEn = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en" as "en" | "ar",
  people: (count: number) => plural(count, "person", "people"),
  tests: (count: number) => plural(count, "test", "tests"),
  questions: (count: number) => plural(count, "question", "questions"),
  cancel: "Cancel",
  close: "Close",
  goBack: "Go back",
  tryAgain: "Try again",
  updating: "Updating…",
  loading: "Loading…",
  loadFailed: (subject: string) => `Couldn't load ${subject}.`,
  loadStale: (subject: string) => `Couldn't refresh ${subject}. Showing the last loaded copy.`,
  noAnswer: "The server didn't answer.",
  needsHr: "Ask HR to do this.",

  bar: {
    label: "Ticked tests",
    ticked: (count: number) => `${plural(count, "test", "tests")} ticked`,
    drafts: (count: number) => (count === 1 ? "1 is a draft" : `${count} are drafts`),
    hint: "Tick tests to assign them or add them to a schedule. Drafts can be ticked too.",
    assign: "Assign",
    addToSchedule: "Add to schedule",
    clear: "Clear",
    tick: (title: string) => `Tick ${title}`,
    tickPage: "Tick every test on this page",
    full: (max: number) => `At most ${max} tests at once.`,
    why: {
      staff_survey: "The staff survey always goes to everyone.",
      retired: "This test is retired.",
      not_yours: "You can assign only tests you wrote.",
    },
  },

  who: {
    label: "Who gets it",
    everyone: "Everyone",
    teams: "Teams",
    people: "Named people",
    everyoneHint: "Every current employee, and people hired later.",
    teamsEmpty: "There are no teams yet.",
    teamsFailed: "Couldn't load teams.",
    chosen: "Chosen people",
    someone: "Someone you can't see",
    remove: (name: string) => `Remove ${name}`,
    find: "Find a person",
    findPlaceholder: "Find by name or email",
    loadingPeople: "Loading people…",
    peopleFailed: "Couldn't load people.",
    noMatch: (term: string) => `Nobody else matches “${term}”.`,
    matches: "Matching people",
    paste: "Paste emails",
    pasteLabel: "Emails to add",
    pastePlaceholder: "One or more emails, separated by commas, spaces or new lines",
    pasteAdd: "Add these people",
    pasted: (count: number) => `Added ${plural(count, "person", "people")}.`,
    pasteMissing: (emails: string) => `Nobody you can assign has: ${emails}.`,
    pasteInvalid: (pieces: string) => `Not an email: ${pieces}.`,
  },

  picker: {
    legend: "Tests",
    chosen: "Chosen tests",
    hint: (max: number) => `Tick one or more tests, up to ${max}.`,
    full: (max: number) => `That's ${max} tests, the most at once.`,
    search: "Search tests",
    placeholder: "Search title or code",
    loading: "Loading tests…",
    failed: "Couldn't load tests.",
    noMatch: "No published test matches this search.",
    none: "No published tests yet.",
    noneOwn: "You have no published tests yet. Only tests you wrote can be assigned.",
  },

  dialog: {
    title: (who: string) => `Assign tests to ${who}`,
    titleTests: (tests: string) => `Assign ${tests}`,
    description:
      "Each test is given directly and appears in their to-do. Archived, inactive and not-hired people are skipped. You can change or end each one later in Assignments.",
    due: "Due date (optional)",
    noDue: "No due date",
    dueHint: "The test stays open after this date.",
    help: {
      title: "How to set a closing date, care details or conduct teams",
      close: "Close a test on a fixed day",
      closeText:
        "In Tests, tick it and choose “Add to schedule”. Set Repeat to “Once, no repeat”, then the day it opens and how many days it stays open. Exams use the exam window instead.",
      care: "Well-being care details",
      careText:
        "HR records the support contact and care protocol once, in Assessments settings under Questionnaires. They then apply every time.",
      careLink: "Open care details",
      conduct: "Conduct tests",
      conductText:
        "The teams are not filled in for you. Choose “Teams” above and tick each team, or assign from the team itself.",
    },
    titles: "Title employees see (optional)",
    titlesHint: "Leave it empty to use the test's own title.",
    titleFor: (test: string) => `Title employees see for ${test}`,
    shownAs: (title: string) => `Shown as “${title}”`,
    laterAll: "People hired later get these tests too.",
    laterDue: "People hired before the due date get these tests too. After it, nobody new does.",
    laterWindow:
      "Only the people here today get these tests. People hired later won't, because the exam window is fixed. Remove the window, or use a schedule for questionnaires, to include them.",
    review: "Review",
    confirmTitle: (tests: string, people: string) => `Assign ${tests} to ${people}?`,
    confirmText: (due: string | null) =>
      `Each of them is given these tests directly and sees them in their to-do${due ? `, due ${due}` : ", with no due date"}.`,
    save: (tests: string, people: string) => `Assign ${tests} to ${people}`,
    done: (tests: string) => `Assigned ${tests}.`,
    failed: "Couldn't assign the tests.",
    changed: (people: string | null) =>
      people === null
        ? "Who this reaches has changed. Check it and review again."
        : `This now reaches ${people}. Check it and review again.`,
  },

  issues: {
    tests_none: "Choose at least one test.",
    tests_many: "Choose at most 20 tests.",
    people_none: "Choose at least one person.",
    people_many: "Choose at most 500 people at a time.",
    team_none: "Choose at least one team.",
    due_format: "Enter the due date as a full date.",
    due_past: "Choose a due date from today on.",
  },

  reach: {
    label: "Who this reaches",
    counting: "Counting who this reaches…",
    failed: "Couldn't count who this reaches.",
    nobody: "This reaches nobody",
    reaches: (people: string) => `This reaches ${people}`,
    nobodyHint:
      "Nobody here can be given these tests. They may be archived, not hired or outside your teams.",
    see: "See the list",
    hide: "Hide the list",
    noTeam: "No team",
    more: (shown: number, more: string) => `Showing the first ${shown}, and ${more} more.`,
    nothing: "None of the tests can be assigned to these people as they are.",
  },

  lists: {
    assigned: (count: number) => `Assigned (${count})`,
    added: (count: number) => `In the schedule (${count})`,
    toPublish: (count: number) => `Published first (${count})`,
    toPublishHint: "These drafts are ready. They are published when you save.",
    published: (count: number) => `Published now (${count})`,
    skipped: (count: number) => `Skipped (${count})`,
    skippedHint: "These people already have the test for the same time.",
    refused: (count: number) => `Not assigned (${count})`,
    notAdded: (count: number) => `Not added (${count})`,
    refusedHint: "The other tests go ahead. These are left as they are.",
    aTest: "A test",
    careLink: "Record the care details",
  },
  outcomeTitle: "What happened",
  outcomeNothing: "Nothing was assigned",
  outcomeNothingText: "No test could go out. The reasons are below.",
  outcomeSome: (assigned: string) =>
    `${assigned} went out. The rest were left alone, with the reasons below.`,
  addedNothing: "Nothing was added",
  addedNothingText: "No test could join the schedule. The reasons are below.",
  addedSome: (added: string) =>
    `Added ${added} to the schedule. The rest were left alone, with the reasons below.`,
  addedAll: (added: string) => `Added ${added} to the schedule.`,
  outcomeAll: (assigned: string) => `${assigned} went out.`,

  refusal: {
    not_found: "This test was not found.",
    not_yours: "You can assign only tests you wrote.",
    archived: "This test is archived.",
    staff_survey: "The staff survey always goes to everyone.",
    draft_not_ready: "This draft isn't ready to publish.",
    unpublished: "Publish this test before assigning it.",
    care_missing: "The support contact or the care protocol for well-being is missing.",
    exam_track: "Exams taken with a code can't be in a schedule. Assign them instead.",
    already_assigned: "Already assigned to the same people for the same time.",
  } as Record<string, string>,

  errors: {
    HCI_REVISION_CONFLICT: "Someone changed this meanwhile. Close it, check it and try again.",
    ASSESSMENTS_NOT_FOUND: "This no longer exists. Reload the page.",
    ASSESSMENT_RULE_DUPLICATE:
      "The same test already goes to the same people for the same time. Nothing was saved.",
    ASSESSMENT_BULK_NOTHING: "None of these tests can be assigned.",
    HCI_WINDOW_CLOSED: "Choose times in the future.",
  } as Record<string, string>,

  windowFields: {
    legend: "When it can be taken (optional, exams only)",
    from: "Available from",
    until: "Available until",
    zone: (zone: string) =>
      `Times are in the company time zone (${zone}). Leave both empty to keep it open until it is taken.`,
    zoneFailed: "Couldn't load the company time zone, so times can't be set yet.",
    zoneRetry: "Retry",
    zoneLoading: "Loading the company time zone…",
    problems: {} as Record<string, string>,
  },

  family: {
    title: "Questionnaire family",
    hint: "The family decides where the results are shown.",
    label: "Family",
    none: "Not a questionnaire",
    company: "About the company",
    profile: "About the person: profile",
    checkin: "About the person: check-in",
    short: {
      none: "",
      company: "About the company",
      profile: "About the person",
      checkin: "About the person, check-in",
    },
    help: {
      none: "Exams and other tests. It takes no part in insights or personal results.",
      company: "Company and team averages in Company insights. HR sees no names there.",
      profile: "Traits, interests and career. Shown in the employee's own profile and to HR.",
      checkin: "Repeated often. Shown as the employee's own trend and to HR.",
    },
    ai: "Never sent to the AI",
    aiHint: "The AI never receives these scores and never comments on them.",
    aiLocked: "This stays on for well-being and turnover intention. It can't be switched off.",
    reportTitle: "In the monthly report",
    reportHint:
      "This decides which results count as a concern. It works for any questionnaire you add.",
    reportDefault: "Nobody has set this yet. The value shown is the default.",
    directionLabel: "A high score is",
    directions: { higher: "Good", lower: "Bad", neutral: "Neither good nor bad" },
    line: "Needs attention at",
    lineHint: "2 to 9, on a 1 to 10 scale where 10 is good.",
    lineProblem: "Enter a number from 2 to 9, with one decimal at most.",
    topics: "Topics that differ",
    topicsHint: "Change only a topic where a high score means something else.",
    save: "Save family",
    saved: "Family saved.",
    failed: "Couldn't save the family.",
    column: "Family",
  },
};

export type AssignStrings = typeof assignEn;
