// Spec 021 part 3: Assessments > Logs strings, in English. admin-logs-ar.ts has
// the same keys (typed by LogsStrings). Numbers stay Western digits.

export const logsEn = {
  lang: "en" as "en" | "ar",
  title: "Logs",
  description:
    "What happened on exams and assessments, the errors people met, and the problems they reported. Entries are kept for 12 months.",
  tabsLabel: "Log type",
  tabs: { activity: "Activity", errors: "Errors", reports: "Problem reports" },
  subject: { activity: "activity", errors: "errors", reports: "problem reports" },
  caption: {
    activity: "Activity entries, newest first",
    errors: "Errors, newest first",
    reports: "Problem reports, newest first",
  },
  count: (total: number, tab: "activity" | "errors" | "reports") =>
    tab === "reports"
      ? total === 1
        ? "1 report"
        : `${total} reports`
      : tab === "errors"
        ? total === 1
          ? "1 error"
          : `${total} errors`
        : total === 1
          ? "1 entry"
          : `${total} entries`,

  filters: {
    searchLabel: "Search the summary",
    searchPlaceholder: "Words in the summary",
    searchReportsLabel: "Search name or problem",
    type: "Event",
    anyType: "Every event",
    status: "Status",
    anyStatus: "Every status",
    from: "From",
    to: "To",
    person: (name: string) => `Person: ${name}`,
    attempt: "This attempt only",
    chosenPerson: "Chosen person",
    removeFilter: (what: string) => `Remove filter ${what}`,
    grouped: "Group repeats",
    defaultRange: "Showing the last 30 days. Choose dates to see older entries.",
  },
  filterWords: {
    q: (text: string) => `“${text}”`,
    person: (name: string) => `person ${name}`,
    test: (name: string) => `test ${name}`,
    attempt: "one attempt",
    type: (label: string) => label.toLowerCase(),
    status: (label: string) => `status ${label.toLowerCase()}`,
    from: (day: string) => `from ${day}`,
    to: (day: string) => `to ${day}`,
  },

  columns: {
    time: "Time",
    event: "Event",
    summary: "Summary",
    person: "Person",
    test: "Test",
    by: "By",
    seen: "Seen",
    problem: "Problem",
    where: "Where",
    message: "Message",
    status: "Status",
    handledBy: "Handled by",
  },

  row: {
    showDetail: (what: string) => `Show technical detail of ${what}`,
    hideDetail: (what: string) => `Hide technical detail of ${what}`,
    timesSeen: (count: number) => (count === 1 ? "Once" : `${count} times`),
    firstLast: (first: string, last: string) => `First ${first}, last ${last}`,
    filterPerson: (name: string) => `Show only ${name}'s entries`,
    viewLog: "View attempt log",
    viewLogFor: (name: string) => `View the attempt log of ${name}`,
    candidate: "Candidate",
    system: "System",
    noPerson: "No person",
    noTest: "No test",
    detail: "Technical detail",
    noDetail: "No technical detail.",
    context: "Attached details",
    clientErrors: (count: number) =>
      count === 1 ? "1 error the page saw" : `${count} errors the page saw`,
    noMessage: "No message written.",
  },

  report: {
    edit: (name: string) => `Update the report from ${name}`,
    status: "Status",
    note: "Note for HR",
    notePlaceholder: "What was done, or what is still needed",
    noteCount: (used: number, max: number) => `${used} of ${max} characters`,
    save: "Save status",
    saving: "Saving…",
    saved: "Status saved",
    failed: "The status wasn't saved. Check your connection and try again.",
    handled: (name: string, when: string) => `Handled by ${name}, ${when}`,
    notHandled: "Not handled yet",
  },

  statuses: { open: "Open", looking: "Looking into it", resolved: "Resolved" },
  where: { exam: "Exam page", exam_list: "Exam list", player: "Questionnaire" },
  problems: {
    page_not_loading: "Page not loading",
    cannot_answer: "Cannot answer",
    picture_missing: "Picture missing",
    timer_wrong: "Timer wrong",
    other: "Other",
  },

  events: {
    exam_sign_in: "Exam sign-in",
    code_revealed: "Code revealed",
    code_entered: "Code entered",
    exam_list_opened: "Exam list opened",
    exam_started: "Exam started",
    exit_rule_acknowledged: "Exit rule accepted",
    exam_exit: "Left the exam page",
    answers_saved: "Answers saved",
    session_taken_over: "Second sign-in took over",
    exam_submitted: "Exam submitted",
    marking_started: "Marking started",
    marking_finished: "Marking finished",
    result_released: "Result released",
    result_corrected: "Result corrected",
    result_remarked: "Result re-marked",
    attempt_reset: "Attempt reset",
    exit_exemption_set: "Exit exemption set",
    assignment_created: "Test assigned",
    assignment_removed: "Assignment removed",
    request_made: "Exam requested",
    request_approved: "Request approved",
    request_refused: "Request refused",
    problem_reported: "Problem reported",
    own_device_ticket_issued: "Tracker exam link issued",
    own_device_session_started: "Exam opened from the tracker",
    save_failed: "Save failed",
    session_invalid: "Session refused",
    code_wrong: "Wrong code",
    lockout: "Locked out",
    ai_marking_failed: "AI marking failed",
    ai_summary_failed: "AI summary failed",
    import_failed: "Import problem",
    export_failed: "Export failed",
    server_error: "Server error",
    client_error: "Page error",
    own_device_ticket_refused: "Tracker exam link refused",
    own_device_window_mismatch: "Exam request outside the tracker",
  } as Record<string, string>,

  actions: {
    download: "Download CSV",
    downloading: "Preparing CSV…",
    downloadFailed: "The CSV couldn't be prepared. Try again.",
    downloaded: (name: string) => `Saved ${name}`,
  },

  empty: {
    activity: "No activity yet",
    errors: "No errors recorded",
    reports: "No problem reports",
    activityBody: "Sign-ins, exams, marking and assignments appear here as they happen.",
    errorsBody: "Failed saves, refused sessions, wrong codes and server errors appear here.",
    reportsBody:
      "When someone uses “Report a problem” on an exam or questionnaire, it appears here.",
    filtered: "Nothing matches these filters",
  },

  timeline: {
    title: "Attempt log",
    titleFor: (name: string) => `Attempt log of ${name}`,
    description: "Everything recorded for this attempt, oldest first.",
    loading: "Loading the attempt log…",
    failed: "The attempt log couldn't be loaded.",
    empty: "Nothing was recorded for this attempt.",
    truncated: "Only the first 1000 entries are shown.",
    kinds: { activity: "Activity", error: "Error", report: "Problem report" },
    close: "Close",
    open: "Open in Logs",
  },
};

export type LogsStrings = typeof logsEn;
