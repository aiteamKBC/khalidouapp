// Every string the employee-facing assessment screens show, in English.
// ar.ts must have exactly the same keys (the type checker enforces it).
// Numbers stay Western digits and the answer letters stay A-D in both files.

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
  pauseSavedPlayer: "Answers already saved are kept.",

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

  // exam device (exam station) screens
  station: {
    brand: "Khaliduo exams",
    screenLanguage: "Screen language",
    stepsLabel: "Exam steps",
    steps: ["Sign in", "Exam code", "Check details", "Exam"],
    candidateSteps: ["Sign in", "Candidate code", "Your exams", "Check details", "Exam"],
    listSeparator: ", ",
    failed: "Something went wrong. Try again, or ask HR for help.",
    tryAgain: "Try again",
    signOut: "Sign out",
    signedInAs: (name: string) => `Signed in as ${name}`,
    notYou: (name: string) => (name ? `Not ${name}? Sign out` : "Not you? Sign out"),
    checking: "Checking…",

    // device
    cantReach: "Can't reach Khaliduo",
    checkingDevice: "Checking this device…",
    pairTitle: "This device is not registered",
    pairLead: "Exams open only on devices HR has registered.",
    pairCode: "Pairing code (for HR)",
    pairHelp:
      "Create the code in Khaliduo under Assessments, Exam devices. It works once, for 10 minutes.",
    registering: "Registering…",
    register: "Register this device",
    offTitle: "This exam device is switched off",
    offLead: "HR has switched this device off. Ask HR to switch it back on.",
    checkAgain: "Check again",

    // sign in
    signInTitle: "Sign in to your exam",
    signInLead: "Sign in with your email and password.",
    email: "Email",
    password: "Password",
    signingIn: "Signing in…",
    signIn: "Sign in",

    // exam code
    findingExam: "Finding your exam…",
    stillOpenTitle: "Your exam is still open",
    stillOpenSafe: "Your saved answers are safe on the server, and the timer keeps running.",
    codeTitle: "Enter your exam code",
    codeLead: "HR gives you this code when you sit down. It works once.",
    codeLabel: "Exam code",
    continue: "Continue",
    expiredAway:
      "Time ran out on your exam while you were away. Your saved answers were submitted.",
    expiredAwayList:
      "Time ran out on that exam while you were away. Your saved answers were submitted.",

    // candidate code, notice and list
    candidateCodeTitle: "Enter your candidate code",
    candidateCodeLead:
      "HR gives you one code for all your exams today. Enter it to see the exams you can take.",
    candidateCodeLabel: "Candidate code",
    showExams: "Show my exams",
    noticeHeading: "Before you start",
    noticeKeep: "What we keep",
    noticeWho: "Who sees it",
    noticeDeleted: "When it is deleted",
    understand: "I understand",
    examsDidntLoad: "Your exams didn't load",
    loadingExams: "Loading your exams…",
    allTaken: "You have taken all your exams",
    noneWaiting: "No exams are waiting for you",
    chooseExam: "Choose an exam",
    allTakenLead: "Thank you. There is nothing left to take, so you can sign out now.",
    noneWaitingLead: "HR hasn't given you an exam to take yet. Ask HR, then sign in again.",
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
    openingExam: "Opening…",
    updatingList: "Updating your list…",
    level: (level: number) => `Level ${level}`,
    minutes: (minutes: number) => `${minutes} minutes`,
    questionCount: (count: number) => (count === 1 ? "1 question" : `${count} questions`),
    codeExpired: "Your code has run out. Ask HR for a new one.",
    codeUnderMinute: (until: string) =>
      `Your code works for less than a minute more${until ? `, until ${until}` : ""}.`,
    codeWorksFor: (hours: number, minutes: number, until: string) => {
      const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
      const span =
        hours === 0
          ? unit(minutes, "minute")
          : minutes === 0
            ? unit(hours, "hour")
            : `${unit(hours, "hour")} and ${unit(minutes, "minute")}`;
      return `Your code works for ${span} more${until ? `, until ${until}` : ""}.`;
    },

    // check details (before starting)
    welcomeBackNotStarted: "Welcome back. Your exam hasn't started yet",
    checkDetails: "Check these details before you start",
    candidate: "Candidate",
    subject: "Subject",
    levelLabel: "Level",
    time: "Time",
    questions: "Questions",
    startByCandidate: (startBy: string, idleMinutes: number) =>
      `Press Start before ${startBy}. After that this exam closes and goes back to your list. This screen signs out by itself after ${idleMinutes} minutes without a tap; sign in again with your candidate code to come back.`,
    startByEmployee: (startBy: string, idleMinutes: number) =>
      `Press Start before ${startBy}. After that this code closes and HR gives you a new one. This screen signs out by itself after ${idleMinutes} minutes without a tap; sign in again before ${startBy} to come back here.`,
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
    signingOutIn: (seconds: number) => `Signing out in ${seconds} s`,
    signOutNow: "Sign out now",
    candidateThanks: "Thank you, your answers were submitted",
    candidateTimeUp: "The time for this exam ran out.",

    // messages from the server, by error code (the English text lives in
    // model/stationErrors.ts; these are what an Arabic screen shows instead)
    error: {
      EXAM_DEVICE_UNKNOWN: "This device is not registered. Ask HR to register it.",
      EXAM_DEVICE_DISABLED: "This exam device has been switched off by HR.",
      EXAM_SESSION_ENDED: "Your session ended. Sign in again.",
      EXAM_CODE_INVALID: "This code can't be used. Ask HR for a new one.",
      EXAM_CODE_LOCKED:
        "Too many codes that can't be used. You have been signed out, ask HR for help.",
      EXAM_ATTEMPT_EXPIRED: "Time is up. Your saved answers were submitted.",
      EXAM_ATTEMPT_VOIDED:
        "This exam closed because it wasn't started within 15 minutes. Ask HR for a new code.",
      EXAM_ATTEMPT_ACTIVE: "You already have an exam open. Opening it now.",
      EXAM_ATTEMPT_EXISTS: "This exam is already open on an exam device. Ask HR for help.",
      EXAM_NO_ATTEMPT: "No exam is open for you. Enter your exam code.",
      ASSESSMENT_EXAM_UNAVAILABLE: "This exam is no longer available. Ask HR for help.",
      ASSESSMENT_TIME_LIMIT_REQUIRED: "This exam isn't ready yet. Ask HR for help.",
      ASSESSMENT_AUTHOR_CANNOT_TAKE: "You wrote this exam, so you can't take it. Ask HR.",
      HCI_REVISION_CONFLICT:
        "Something changed since this screen opened. Check the details and try again.",
      HCI_LANGUAGE_FROZEN: "The exam language can't change after you start.",
      EXAM_LANGUAGE_UNAVAILABLE: "This exam isn't available in that language.",
      EXAM_NOT_STARTED: "Press Start before answering.",
      EXAM_PAIRING_INVALID: "That pairing code can't be used. Ask HR for a new one.",
      CANDIDATE_CODE_REQUIRED:
        "Enter your candidate code again to see your exams. If it has run out, ask HR for a new one.",
      CANDIDATE_EXAM_TAKEN: "You have already taken this exam.",
      EXAM_STATION_CANDIDATE_ONLY: "This code is for candidates. Enter your exam code.",
      EXAM_STATION_EMPLOYEE_ONLY:
        "Candidates choose their exam from their list. Enter your candidate code.",
      RATE_LIMITED: "Too many attempts. Wait a minute, then try again.",
      offline: "Can't reach Khaliduo. Check the connection, then try again.",
      wrongPassword: "That email or password is not right.",
      idle: "You were signed out after 2 minutes without activity.",
      deviceGone: "This device is no longer registered.",
      candidateVoided:
        "That exam closed because it wasn't started within 15 minutes. It is back in your list.",
    },
  },
};

export type Strings = typeof en;
