// Every string the employee-facing assessment screens show, in English.
// ar.ts must have exactly the same keys (the type checker enforces it).
// Numbers stay Western digits and the answer letters stay A-H in both files.

export const en = {
  dir: "ltr" as "ltr" | "rtl",
  lang: "en",

  // shared
  back: "Back to my assessments",
  tryAgain: "Try again",
  opening: "Opening…",
  loading: "Loading…",
  didNotOpen: "This assessment didn't open",
  imageFailed: "The image didn't load.",
  imageLoading: "Loading image…",
  imageForQuestion: "Image for this question",
  imageForChoice: (letter: string) => `Image for choice ${letter}`,
  choiceLetter: (letter: string) => `Choice ${letter}`,
  tableForQuestion: "Table for this question",
  readingPassage: "Reading passage",
  languageLabel: "Language",
  languageHint: "Choose the language for this assessment. You can't change it after you start.",
  englishFallback: "Shown in English: no Arabic version was provided.",

  // kinds and purposes
  kind: {
    questionnaire: "Questionnaire",
    conduct: "Conduct paper",
    checkin: "Monthly check-in",
    wellbeing: "Wellbeing check-in",
    staff_survey: "Staff survey",
    reasoning: "Reasoning test",
    exam: "Exam",
  } as Record<string, string>,
  purpose: {
    questionnaire:
      "Helps you and HR understand your strengths, interests and preferences, for your own development.",
    checkin: "A short monthly check-in on how work is going for you, used for your development.",
    wellbeing: "An optional, private check on how you are feeling. It is not a diagnosis.",
    conduct: "Checks your understanding of how we work together, so HR can support you.",
    staff_survey:
      "A monthly survey about working here. No name or employee ID is stored with your answers, and HR sees the results as soon as you submit.",
  } as Record<string, string>,
  closes: {
    none: "No closing date",
    closed: "Closed",
    today: "Closes today",
    tomorrow: "Closes tomorrow",
    days: (days: number) => `Closes in ${days} days`,
  },

  // before you begin
  beforeBegin: "Before you begin",
  noTimeLimit: "No time limit. Your answers save as you go, so you can come back later.",
  timeLimit: (minutes: number) => `Time limit: ${minutes} minutes once you start.`,
  agree: "I understand the purpose and agree to take part.",
  agreeLinked: "I understand my answers are linked to my profile.",
  collectionPaused: "Collection is paused for now. You can come back later.",
  start: "Start",
  starting: "Starting…",
  decline: "Decline",
  declineConfirm: "Decline this one?",
  yesDecline: "Yes, decline",
  keepIt: "Keep it",
  privacy: "Privacy",
  screenshotsPaused: "Tracker screenshots are paused while this is open.",
  refreshFailed: "Couldn't refresh this assessment. Your answers on this page are kept.",
  actionFailed: "That didn't work. Try again.",

  // answering
  questionOf: (index: number, total: number) => `Question ${index} of ${total}`,
  answeredOf: (answered: number, total: number) => `${answered} of ${total} answered`,
  progress: "Progress",
  previous: "Previous",
  next: "Next",
  checkAndSubmit: "Check and submit",
  noQuestions: "This assessment has no questions yet.",
  saving: "Saving…",
  saved: "Saved",
  notSaved: "Not saved yet",
  notSavedBecause: (message: string) => `Not saved yet. ${message}`,
  conflict: "These answers changed somewhere else.",
  loadSaved: "Load the saved version",
  checkAnswers: "Check your answers",
  allAnswered: "You have answered every question.",
  someUnanswered: (count: number) =>
    `${count} not answered yet. You can still submit; unanswered questions are left out.`,
  notAnswered: "Not answered",
  questionN: (n: number) => `Question ${n}`,
  submitConfirm: "Submit now? You can't change your answers after this.",
  submit: "Submit",
  submitting: "Submitting…",
  yesSubmit: "Yes, submit",
  notYet: "Not yet",
  backToQuestions: "Back to the questions",
  withdrawAsk: "Withdraw and remove your saved answers?",
  yesWithdraw: "Yes, withdraw",
  keepGoing: "Keep going",
  withdraw: "Withdraw from this assessment",

  // scale and other answers
  notApplicable: "Not applicable",
  yourAnswer: "Your answer",
  aNumber: " (a number)",
  twoDecimals: " (to two decimal places)",
  scaleChosen: (value: string) => `Your answer: ${value}`,
  scaleNoAnswer: "No answer yet",
  scalePoint: (point: number, anchor: string) => (anchor ? `${point}, ${anchor}` : String(point)),

  // timer
  timeLeft: "Time left",
  timeUp: "Time is up. Your saved answers are kept, and answering is closed.",
  timerNote: (ends: string | null) =>
    `The timer doesn't pause${ends ? `. It ends at ${ends}` : ""}. Your answers save as you go.`,
  milestone: {
    "15m": "15 minutes left.",
    "5m": "5 minutes left.",
    "1m": "1 minute left.",
    over: "Time is up.",
  } as Record<string, string>,
  spokenUnknown: "Time remaining unknown",
  spokenUp: "Time is up",
  spokenUnderMinute: "Less than 1 minute left",
  spokenMinutes: (minutes: number) => `About ${minutes} minutes left`,

  // finished
  submittedTitle: "Submitted",
  submittedBody: "Your answers are submitted and can no longer be changed.",
  resultsHidden: "Results for this one are not shared with you, or are still being reviewed.",
  withdrawnBody: "You withdrew. Your saved answers were removed.",
  resultsIntro:
    "For your development only. These results are not a diagnosis, a rank or a combined score.",
  resultNoScore: "No score",
  resultOutOf: (score: string, max: number) => `${score} out of ${max}`,
  resultCounted: (valid: number, total: number) => `${valid} of ${total} answers counted`,
  resultState: {
    scored: "Scored",
    insufficient_data: "Not enough answers to score",
    not_scored: "Not scored",
  } as Record<string, string>,

  // capture pause
  pauseWaitingTitle: "Pausing screenshots on your computer…",
  pauseWaitingBody:
    "The questions appear as soon as your Khaliduo desktop app confirms the pause, usually within a few seconds. Keep this page open and in front.",
  pauseLimitTitle: "The questions are hidden now",
  pauseLimitBody: (minutes: number | null) =>
    `Screenshots can be paused for ${minutes ? `${minutes} minutes` : "a limited time"} in total for this, and that time is used up.`,
  pauseSavedPlayer: "Answers already saved are kept. Ask HR for more time to finish.",

  // staff survey
  surveyTitle: "Monthly staff survey",
  surveyLoading: "Loading the survey…",
  surveyClosed: "The survey is closed. It opens again on the 10th of next month.",
  surveyAlready: "You've already answered this month's survey.",
  surveyAlreadyBody: "Only one response per month is counted.",
  surveyThanks: "Thank you. Your answers were sent.",
  surveyThanksBody: "No name or employee ID was stored with them.",
  partOf: (part: number, total: number) => `Part ${part} of ${total}`,
  yourTeam: "Your team (optional)",
  teamNone: "I'd rather not say (counts company-wide only)",
  questions: "Questions",
  surveyKeptOnPage: "Your answers so far are still on this page; you can send them now.",
  surveyComeBack: "You can come back to the survey next month.",
  surveyNotSent: (message: string) =>
    `Your answers weren't sent. ${message} They are still on this page; try again.`,
  previousPart: "Previous part",
  nextPart: "Next part",
  send: "Send my answers",
  sending: "Sending…",

  // leaving the exam page (spec 021, section 2)
  exits: {
    /** The rule on the details screen, and the server's wording. */
    rule: (limit: number) =>
      `If you leave this page ${limit === 1 ? "1 time" : `${limit} times`}, your exam is submitted automatically.`,
    understand: "I understand",
    tickToStart: "Tick “I understand” to start the exam.",
    left: "You left the exam page.",
    used: (used: number, limit: number) => `Exits used: ${used} of ${limit}.`,
    after: (limit: number) => `After ${limit} your exam will be submitted automatically.`,
    away: (duration: string) => `You were away for ${duration}.`,
    duration: (minutes: number, seconds: number) => {
      const s = `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
      if (!minutes) return s;
      const m = `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
      return seconds ? `${m} ${s}` : m;
    },
    finalWarning: "This is your final warning.",
    continue: "Continue",
    forced: (limit: number) =>
      `Your exam was submitted because you left the exam page ${limit === 1 ? "1 time" : `${limit} times`}.`,
  },

  // exam page (/exam) screens
  station: {
    brand: "Khaliduo exams",
    screenLanguage: "Screen language",
    stepsLabel: "Exam steps",
    steps: ["Sign in", "Exam code", "Your exams", "Check details", "Exam"],
    candidateSteps: ["Sign in", "Your exams", "Check details", "Exam"],
    listSeparator: ", ",
    failed: "Something went wrong. Try again, or ask HR for help.",
    tryAgain: "Try again",
    signOut: "Sign out",
    signedInAs: (name: string) => `Signed in as ${name}`,
    notYou: (name: string) => (name ? `Not ${name}? Sign out` : "Not you? Sign out"),
    checking: "Checking…",

    // sign in
    signInTitle: "Sign in to your exams",
    signInLead: "Sign in with your email and password.",
    portalLead: "You are signed in to Khaliduo in this browser.",
    continueAs: (name: string) => `Continue as ${name}`,
    useAnotherAccount: "Use another account",
    continueAsInstead: (name: string) => `Continue as ${name} instead`,
    email: "Email",
    password: "Password",
    signingIn: "Signing in…",
    signIn: "Sign in",

    // exam code
    findingExam: "Finding your exam…",
    stillOpenTitle: "Your exam is still open",
    stillOpenSafe: "Your saved answers are safe on the server, and the timer keeps running.",
    codeTitle: "Enter the code HR gave you",
    codeLead: "One code opens every exam that is ready for you. It works once, within 15 minutes.",
    codeLabel: "Exam code",
    showExams: "Show my exams",
    continue: "Continue",
    expiredAway:
      "Time ran out on your exam while you were away. Your saved answers were submitted.",
    expiredAwayList:
      "Time ran out on that exam while you were away. Your saved answers were submitted.",

    // the exam list (and the candidate notice above it)
    noticeHeading: "Before you start",
    noticeKeep: "What we keep",
    noticeWho: "Who sees it",
    noticeDeleted: "When it is deleted",
    examsDidntLoad: "Your exams didn't load",
    loadingExams: "Loading your exams…",
    noneWaiting: "No exams are waiting for you",
    chooseExam: "Choose an exam",
    noneWaitingLead: "HR hasn't given you an exam to take yet. Ask HR, then sign in again.",
    noneWaitingLeadEmployee: "Nothing is ready for you on this code. Ask HR for help.",
    examsLeft: (left: number) =>
      left === 1
        ? "One exam is left to take. Each exam can be taken once."
        : `${left} exams are left to take, in any order you like. Each exam can be taken once.`,
    aboutExam: "About this exam",
    openNotFinished: "Opened and not finished yet",
    start: "Start",
    resume: "Resume",
    startNamed: (title: string) => `Start ${title}`,
    resumeNamed: (title: string) => `Resume ${title}`,
    taken: "Taken",
    stateAvailable: "Ready to take",
    stateInProgress: "Open, not finished",
    stateTaken: "Taken",
    // spec 022: availability window and the tracker's own-device sign-in
    stateScheduled: "Not open yet",
    stateClosed: "Closed",
    scheduled: "Not open yet",
    closed: "Closed",
    opensAt: (time: string) => `Opens ${time}`,
    closedAt: (time: string) => `Closed ${time}`,
    openUntil: (time: string) => `Open until ${time}`,
    trackerOpening: "Opening your exams…",
    trackerRefusedTitle: "This exam can't open here",
    trackerRefused:
      "This exam can only be opened from the Khaliduo tracker. Ask HR for a code and use the exam link.",
    examLink: "Open the exam link",
    trackerTemporaryTitle: "Your exams didn't open",
    trackerTemporary:
      "Khaliduo couldn't be reached to open your exams. Check your connection and try again.",
    trackerRetry: "Try again",
    trackerReopen:
      "Your exams still couldn't open. Close this window and open the exam again from the Khaliduo tracker.",
    openingExam: "Opening…",
    updatingList: "Updating your list…",
    level: (level: number) => `Level ${level}`,
    minutes: (minutes: number) => `${minutes} minutes`,
    questionCount: (count: number) => (count === 1 ? "1 question" : `${count} questions`),

    // check details (before starting)
    welcomeBackNotStarted: "Welcome back. Your exam hasn't started yet",
    checkDetails: "Check these details before you start",
    candidate: "Candidate",
    subject: "Subject",
    levelLabel: "Level",
    time: "Time",
    questions: "Questions",
    startBy: (startBy: string, idleMinutes: number) =>
      `Press Start before ${startBy}, or this exam closes. If nothing happens on this screen for ${idleMinutes} minutes, you are signed out; sign in again to come back.`,
    rulesTitle: "Before you start",
    examLanguage: "Exam language (you can't change it after you start)",
    examLanguageHint: "The screen switches to the language you choose.",
    startExam: "Start exam",
    starting: "Starting…",
    backToExams: "Back to my exams",
    notMe: "This isn't me, sign out",
    chooseLanguage: "Choose a language to start.",

    // the exam
    loadingExam: "Loading your exam…",
    examDidntLoad: "Your exam didn't load",
    examDidntLoadSafe:
      "Your saved answers are safe on the server and the timer keeps running, so try again now.",
    oneMoment: "One moment…",
    yourExam: "Your exam",
    reviewingAnswers: "Reviewing answers",
    saveAuto: "Answers save automatically",
    savedAt: (time: string) => `Saved at ${time}`,
    saving: "Saving…",
    notSaved: "Not saved yet",
    retrying: "Not saved yet. Trying again…",
    offlineSave: "Not saved yet. No connection, your answers stay on this screen.",
    stoppedConflict: "Not saved. This exam was changed elsewhere, ask HR for help.",
    stoppedEnded: "This exam session has ended.",
    savedAgain: "Your answers are saved again.",
    timeLeft: "Time left",
    endsAt: (time: string) => `Ends at ${time}`,
    offlineStrong: "Your latest answers aren't saved yet.",
    offlineBody:
      "Keep going: they stay on this screen and save as soon as the connection is back. The timer keeps running either way.",
    welcomeBack: (saved: number, total: number) =>
      `Welcome back. Your exam kept running while you were away. ${saved} of ${total} answers were saved.`,
    fullscreenBest: "The exam works best in full screen.",
    fullscreenReturn: "Return to full screen",
    questionsNav: "Questions",
    answerSheet: "Answer sheet",
    sheetCount: (answered: number, total: number, flagged: number) =>
      `${answered} of ${total} answered${flagged ? `, ${flagged} flagged` : ""}`,
    questionGrid: "Question grid",
    legendAnswered: "Answered",
    legendNotAnswered: "Not answered",
    legendFlagged: "Flagged",
    cell: (n: number, answered: boolean, flagged: boolean) =>
      `Question ${n}, ${answered ? "answered" : "not answered"}${flagged ? ", flagged for review" : ""}`,
    questionOf: (index: number, total: number) => `Question ${index} of ${total}`,
    questionN: (n: number) => `Question ${n}`,
    reviewAndSubmit: "Review and submit",
    allAnswered: "You have answered every question.",
    unanswered: (count: number) =>
      `${count} ${count === 1 ? "question is" : "questions are"} not answered. Unanswered questions score nothing.`,
    notAnswered: "Not answered",
    flaggedForReview: "Flagged for review",
    flagForReview: "Flag for review",
    submitNow: "Submit your exam now?",
    cantChange: "You can't change your answers after this.",
    submitting: "Submitting…",
    yesSubmit: "Yes, submit",
    notYet: "Not yet",
    submitExam: "Submit exam",
    backToQuestions: "Back to questions",
    previous: "Previous",
    next: "Next",
    noQuestions: "This exam has no questions. Ask HR for help.",
    submitFailed: (message: string) =>
      `Your exam isn't submitted yet. ${message} Your answers are still on this screen.`,

    // finished
    submittedTitle: "Your exam is submitted",
    timeUpTitle: "Time is up. Your saved answers were submitted",
    thanks: (name: string) => `Thank you, ${name}.`,
    resultLater: "Your result will appear in Khaliduo under My assessments when it is ready.",
    candidateThanks: "Thank you, your answers were submitted",
    candidateTimeUp: "The time for this exam ran out.",

    // every exam on the list is taken
    allDoneTitle: "You have finished all your exams",
    allDoneLeadEmployee:
      "Your results will appear in Khaliduo under My assessments when they are ready.",
    allDoneLeadCandidate: "Your answers were submitted. There is nothing more to do here.",
    allDoneSignedOut: "You are signed out of the exam page. You can close this window.",
    done: "Done",

    // messages from the server, by error code (the English text lives in
    // model/stationErrors.ts; these are what an Arabic screen shows instead)
    error: {
      EXAM_SIGN_IN_LOCKED: "Too many attempts. Try again in 15 minutes.",
      EXAM_SESSION_ENDED: "Your exam session ended. Sign in again to continue.",
      EXAM_CODE_REQUIRED: "Enter the code HR gave you.",
      EXAM_CODE_INVALID: "This code can't be used. Check it, or ask HR for a new one.",
      EXAM_CODE_LOCKED:
        "Too many codes that can't be used. Try again in 15 minutes, or ask HR for help.",
      EXAM_NOT_ON_LIST: "This exam is not on your list.",
      EXAM_ATTEMPT_EXPIRED: "Time is up. Your saved answers were submitted.",
      EXAM_ATTEMPT_VOIDED:
        "That exam closed because it wasn't started within 15 minutes. Your list shows what is left.",
      EXAM_ATTEMPT_ACTIVE: "You already have an exam open. Opening it now.",
      EXAM_ATTEMPT_EXISTS: "This exam is already open. Ask HR for help.",
      EXAM_NO_ATTEMPT: "No exam is open for you. Choose one from your list.",
      ASSESSMENT_EXAM_UNAVAILABLE: "This exam is no longer available. Ask HR for help.",
      ASSESSMENT_TIME_LIMIT_REQUIRED: "This exam isn't ready yet. Ask HR for help.",
      ASSESSMENT_AUTHOR_CANNOT_TAKE: "You wrote this exam, so you can't take it. Ask HR.",
      HCI_REVISION_CONFLICT:
        "Something changed since this screen opened. Check the details and try again.",
      HCI_LANGUAGE_FROZEN: "The exam language can't change after you start.",
      EXAM_LANGUAGE_UNAVAILABLE: "This exam isn't available in that language.",
      EXAM_NOT_STARTED: "Press Start before answering.",
      RATE_LIMITED: "Too many attempts. Wait a minute, then try again.",
      EXAM_TICKET_INVALID:
        "This exam can only be opened from the Khaliduo tracker. Ask HR for a code and use the exam link.",
      EXAM_NOT_AVAILABLE_YET: "This exam is not open yet. Your list shows when it opens.",
      EXAM_WINDOW_CLOSED: "The time to take this exam is over. Ask HR for help.",
      offline: "Can't reach Khaliduo. Check the connection, then try again.",
      wrongPassword: "Email or password is incorrect.",
      portalEnded:
        "We couldn't continue with your Khaliduo sign-in. Sign in with your email and password.",
      idle: "You were signed out after 2 minutes without activity. Sign in again to continue.",
    },
  },
};

export type Strings = typeof en;
