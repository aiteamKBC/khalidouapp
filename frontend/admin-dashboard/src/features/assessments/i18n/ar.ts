// Every string the employee-facing assessment screens show, in Arabic.
// Same keys as en.ts (enforced by the Strings type). Western digits and the
// letters A-H are kept so they match the answer controls.
import type { Strings } from "./en.ts";

const minutesAr = (minutes: number) =>
  minutes === 1
    ? "دقيقة واحدة"
    : minutes === 2
      ? "دقيقتان"
      : minutes <= 10
        ? `${minutes} دقائق`
        : `${minutes} دقيقة`;

const daysAr = (days: number) =>
  days === 2 ? "يومين" : days <= 10 ? `${days} أيام` : `${days} يوماً`;

/** After "مدة" or "بعد" (genitive): "دقيقتين" rather than "دقيقتان". */
const minutesGenAr = (minutes: number) => (minutes === 2 ? "دقيقتين" : minutesAr(minutes));

/** "مرة واحدة", "مرتين", "3 مرات", "11 مرة". */
const timesAr = (count: number) =>
  count === 1
    ? "مرة واحدة"
    : count === 2
      ? "مرتين"
      : count <= 10
        ? `${count} مرات`
        : `${count} مرة`;

/** After "مدة" (genitive): "ثانيتين", "5 ثوانٍ", "40 ثانية". */
const secondsGenAr = (seconds: number) =>
  seconds === 1
    ? "ثانية واحدة"
    : seconds === 2
      ? "ثانيتين"
      : seconds >= 3 && seconds <= 10
        ? `${seconds} ثوانٍ`
        : `${seconds} ثانية`;

const questionsAr = (count: number) =>
  count === 1
    ? "سؤال واحد"
    : count === 2
      ? "سؤالان"
      : count <= 10
        ? `${count} أسئلة`
        : `${count} سؤالاً`;

const examsAr = (count: number) =>
  count === 2 ? "اختباران" : count <= 10 ? `${count} اختبارات` : `${count} اختباراً`;

export const ar: Strings = {
  dir: "rtl",
  lang: "ar",

  back: "العودة إلى تقييماتي",
  tryAgain: "حاول مرة أخرى",
  opening: "جارٍ الفتح…",
  loading: "جارٍ التحميل…",
  didNotOpen: "تعذّر فتح هذا التقييم",
  imageFailed: "لم تُحمَّل الصورة.",
  imageLoading: "جارٍ تحميل الصورة…",
  imageForQuestion: "صورة لهذا السؤال",
  imageForChoice: (letter: string) => `صورة للخيار ${letter}`,
  choiceLetter: (letter: string) => `الخيار ${letter}`,
  tableForQuestion: "جدول لهذا السؤال",
  readingPassage: "نص القراءة",
  languageLabel: "اللغة",
  languageHint: "اختر لغة هذا التقييم. لا يمكنك تغييرها بعد البدء.",
  englishFallback: "معروض بالإنجليزية: لم تُقدَّم نسخة عربية.",

  kind: {
    questionnaire: "استبيان",
    conduct: "ورقة السلوك المهني",
    checkin: "المتابعة الشهرية",
    wellbeing: "متابعة الرفاه النفسي",
    staff_survey: "استبيان الموظفين",
    reasoning: "اختبار استدلال",
    exam: "اختبار",
  },
  purpose: {
    questionnaire:
      "يساعدك ويساعد فريق الموارد البشرية على فهم نقاط قوتك واهتماماتك وتفضيلاتك، لأغراض تطويرك.",
    checkin: "متابعة شهرية قصيرة لكيف تسير أمور عملك، تُستخدم لأغراض تطويرك.",
    wellbeing: "متابعة اختيارية وخاصة لشعورك العام. وهي ليست تشخيصاً.",
    conduct: "يتحقق من فهمك لطريقة عملنا معاً، ليتمكن فريق الموارد البشرية من دعمك.",
    staff_survey:
      "استبيان شهري عن العمل هنا. لا يُحفظ اسمك ولا رقمك الوظيفي مع إجاباتك، ويرى قسم الموارد البشرية النتائج فور إرسالك.",
  },
  closes: {
    none: "بلا تاريخ إغلاق",
    closed: "مغلق",
    today: "يُغلق اليوم",
    tomorrow: "يُغلق غداً",
    days: (days: number) => `يُغلق بعد ${daysAr(days)}`,
  },

  beforeBegin: "قبل أن تبدأ",
  noTimeLimit: "لا يوجد حد زمني. تُحفظ إجاباتك أولاً بأول، فيمكنك العودة لاحقاً.",
  timeLimit: (minutes: number) => `الحد الزمني: ${minutesAr(minutes)} من لحظة البدء.`,
  agree: "أفهم الغرض من هذا التقييم وأوافق على المشاركة.",
  agreeLinked: "أفهم أن إجاباتي مرتبطة بملفي الوظيفي.",
  collectionPaused: "جمع الإجابات متوقف مؤقتاً. يمكنك العودة لاحقاً.",
  start: "ابدأ",
  starting: "جارٍ البدء…",
  decline: "اعتذار",
  declineConfirm: "هل تريد الاعتذار عن هذا التقييم؟",
  yesDecline: "نعم، أعتذر",
  keepIt: "لا، أبقِه",
  privacy: "الخصوصية",
  screenshotsPaused: "يتوقف التقاط لقطات الشاشة ما دام هذا التقييم مفتوحاً.",
  refreshFailed: "تعذّر تحديث هذا التقييم. إجاباتك في هذه الصفحة محفوظة.",
  actionFailed: "لم تنجح العملية. حاول مرة أخرى.",

  questionOf: (index: number, total: number) => `السؤال ${index} من ${total}`,
  answeredOf: (answered: number, total: number) => `أُجيب عن ${answered} من ${total}`,
  progress: "التقدّم",
  previous: "السابق",
  next: "التالي",
  checkAndSubmit: "راجِع وسلِّم",
  noQuestions: "لا توجد أسئلة في هذا التقييم بعد.",
  saving: "جارٍ الحفظ…",
  saved: "محفوظ",
  notSaved: "لم يُحفظ بعد",
  notSavedBecause: (message: string) => `لم يُحفظ بعد. ${message}`,
  conflict: "تغيّرت هذه الإجابات من مكان آخر.",
  loadSaved: "تحميل النسخة المحفوظة",
  checkAnswers: "راجِع إجاباتك",
  allAnswered: "لقد أجبت عن جميع الأسئلة.",
  someUnanswered: (count: number) =>
    `لم تُجب عن ${count} بعد. يمكنك التسليم الآن، وتُستبعد الأسئلة التي لم تُجب عنها.`,
  notAnswered: "لم تُجب عنها",
  questionN: (n: number) => `السؤال ${n}`,
  submitConfirm: "هل تسلّم الآن؟ لا يمكنك تغيير إجاباتك بعد ذلك.",
  submit: "تسليم",
  submitting: "جارٍ التسليم…",
  yesSubmit: "نعم، سلِّم",
  notYet: "ليس بعد",
  backToQuestions: "العودة إلى الأسئلة",
  withdrawAsk: "هل تنسحب وتحذف إجاباتك المحفوظة؟",
  yesWithdraw: "نعم، أنسحب",
  keepGoing: "أتابع",
  withdraw: "الانسحاب من هذا التقييم",

  notApplicable: "لا ينطبق",
  yourAnswer: "إجابتك",
  aNumber: " (رقم)",
  twoDecimals: " (بمنزلتين عشريتين)",
  scaleChosen: (value: string) => `إجابتك: ${value}`,
  scaleNoAnswer: "لم تُجب بعد",
  scalePoint: (point: number, anchor: string) => (anchor ? `${point}، ${anchor}` : String(point)),

  timeLeft: "الوقت المتبقي",
  timeUp: "انتهى الوقت. إجاباتك المحفوظة باقية، وأُغلقت الإجابة.",
  timerNote: (ends: string | null) =>
    `لا يتوقف المؤقت${ends ? `، وينتهي عند ${ends}` : ""}. تُحفظ إجاباتك أولاً بأول.`,
  milestone: {
    "15m": "بقيت 15 دقيقة.",
    "5m": "بقيت 5 دقائق.",
    "1m": "بقيت دقيقة واحدة.",
    over: "انتهى الوقت.",
  },
  spokenUnknown: "الوقت المتبقي غير معروف",
  spokenUp: "انتهى الوقت",
  spokenUnderMinute: "بقي أقل من دقيقة",
  spokenMinutes: (minutes: number) => `بقي نحو ${minutesAr(minutes)}`,

  submittedTitle: "تم التسليم",
  submittedBody: "سُلِّمت إجاباتك ولم يعد من الممكن تغييرها.",
  resultsHidden: "نتائج هذا التقييم لا تُشارَك معك، أو ما زالت قيد المراجعة.",
  withdrawnBody: "لقد انسحبت، وحُذفت إجاباتك المحفوظة.",
  resultsIntro: "لأغراض تطويرك فقط. هذه النتائج ليست تشخيصاً ولا ترتيباً ولا درجة مجمّعة.",
  resultNoScore: "لا توجد درجة",
  resultOutOf: (score: string, max: number) => `${score} من ${max}`,
  resultCounted: (valid: number, total: number) => `احتُسبت ${valid} من ${total} إجابات`,
  resultState: {
    scored: "محتسبة",
    insufficient_data: "الإجابات غير كافية للاحتساب",
    not_scored: "غير محتسبة",
  },

  pauseWaitingTitle: "جارٍ إيقاف لقطات الشاشة على جهازك…",
  pauseWaitingBody:
    "تظهر الأسئلة فور تأكيد تطبيق Khaliduo على جهازك إيقاف اللقطات، وعادةً خلال ثوانٍ. أبقِ هذه الصفحة مفتوحة وفي المقدمة.",
  pauseLimitTitle: "الأسئلة مخفية الآن",
  pauseLimitBody: (minutes: number | null) =>
    `يمكن إيقاف لقطات الشاشة ${minutes ? `مدة ${minutesAr(minutes)}` : "مدة محدودة"} إجمالاً لهذا التقييم، وقد انتهت هذه المدة.`,
  pauseSavedPlayer: "الإجابات المحفوظة باقية. اطلب من الموارد البشرية وقتاً إضافياً لإكمالها.",

  surveyTitle: "استبيان الموظفين الشهري",
  surveyLoading: "جارٍ تحميل الاستبيان…",
  surveyClosed: "الاستبيان مغلق. يُفتح مجدداً في اليوم العاشر من الشهر القادم.",
  surveyAlready: "لقد أجبت عن استبيان هذا الشهر.",
  surveyAlreadyBody: "تُحتسب إجابة واحدة فقط كل شهر.",
  surveyThanks: "شكراً لك. أُرسلت إجاباتك.",
  surveyThanksBody: "لم يُحفظ اسمك ولا رقمك الوظيفي معها.",
  partOf: (part: number, total: number) => `الجزء ${part} من ${total}`,
  yourTeam: "فريقك (اختياري)",
  teamNone: "أفضّل عدم الإفصاح (تُحتسب على مستوى الشركة فقط)",
  questions: "الأسئلة",
  surveyKeptOnPage: "إجاباتك حتى الآن ما زالت في هذه الصفحة، ويمكنك إرسالها الآن.",
  surveyComeBack: "يمكنك العودة إلى الاستبيان الشهر القادم.",
  surveyNotSent: (message: string) =>
    `لم تُرسَل إجاباتك. ${message} ما زالت في هذه الصفحة، حاول مرة أخرى.`,
  previousPart: "الجزء السابق",
  nextPart: "الجزء التالي",
  send: "أرسل إجاباتي",
  sending: "جارٍ الإرسال…",

  exits: {
    rule: (limit: number) => `إذا غادرت هذه الصفحة ${timesAr(limit)}، يُسلَّم اختبارك تلقائياً.`,
    understand: "فهمت",
    tickToStart: "ضع علامة على «فهمت» لتبدأ الاختبار.",
    left: "غادرت صفحة الاختبار.",
    used: (used: number, limit: number) => `مرات المغادرة: ${used} من ${limit}.`,
    after: (limit: number) => `عند بلوغ ${limit} يُسلَّم اختبارك تلقائياً.`,
    away: (duration: string) => `كنت خارج الصفحة مدة ${duration}.`,
    duration: (minutes: number, seconds: number) => {
      const s = secondsGenAr(seconds);
      if (!minutes) return s;
      return seconds ? `${minutesGenAr(minutes)} و${s}` : minutesGenAr(minutes);
    },
    finalWarning: "هذا تحذيرك الأخير.",
    continue: "متابعة",
    forced: (limit: number) => `سُلِّم اختبارك لأنك غادرت صفحة الاختبار ${timesAr(limit)}.`,
  },

  station: {
    brand: "اختبارات Khaliduo",
    screenLanguage: "لغة الشاشة",
    stepsLabel: "خطوات الاختبار",
    steps: ["تسجيل الدخول", "رمز الاختبار", "اختباراتك", "مراجعة البيانات", "الاختبار"],
    candidateSteps: ["تسجيل الدخول", "اختباراتك", "مراجعة البيانات", "الاختبار"],
    listSeparator: "، ",
    failed: "حدث خطأ ما. حاول مرة أخرى، أو اطلب المساعدة من الموارد البشرية.",
    tryAgain: "حاول مرة أخرى",
    signOut: "تسجيل الخروج",
    signedInAs: (name: string) => `مسجَّل الدخول باسم ${name}`,
    notYou: (name: string) => (name ? `لست ${name}؟ سجّل الخروج` : "لست أنت؟ سجّل الخروج"),
    checking: "جارٍ التحقق…",

    signInTitle: "سجّل الدخول إلى اختباراتك",
    signInLead: "سجّل الدخول ببريدك الإلكتروني وكلمة المرور.",
    portalLead: "أنت مسجَّل الدخول إلى Khaliduo في هذا المتصفح.",
    continueAs: (name: string) => `المتابعة باسم ${name}`,
    useAnotherAccount: "استخدم حساباً آخر",
    continueAsInstead: (name: string) => `المتابعة باسم ${name} بدلاً من ذلك`,
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    signingIn: "جارٍ تسجيل الدخول…",
    signIn: "تسجيل الدخول",

    findingExam: "جارٍ البحث عن اختبارك…",
    stillOpenTitle: "اختبارك ما زال مفتوحاً",
    stillOpenSafe: "إجاباتك المحفوظة في أمان على الخادم، والمؤقت مستمر في العدّ.",
    codeTitle: "أدخل الرمز الذي أعطتك إياه الموارد البشرية",
    codeLead: "رمز واحد يفتح كل الاختبارات الجاهزة لك. يعمل مرة واحدة، خلال 15 دقيقة.",
    codeLabel: "رمز الاختبار",
    showExams: "اعرض اختباراتي",
    continue: "متابعة",
    expiredAway: "انتهى وقت اختبارك أثناء غيابك، وسُلِّمت إجاباتك المحفوظة.",
    expiredAwayList: "انتهى وقت ذلك الاختبار أثناء غيابك، وسُلِّمت إجاباتك المحفوظة.",

    noticeHeading: "قبل أن تبدأ",
    noticeKeep: "ما الذي نحتفظ به",
    noticeWho: "من يطّلع عليه",
    noticeDeleted: "متى يُحذف",
    examsDidntLoad: "تعذّر تحميل اختباراتك",
    loadingExams: "جارٍ تحميل اختباراتك…",
    noneWaiting: "لا توجد اختبارات بانتظارك",
    chooseExam: "اختر اختباراً",
    noneWaitingLead:
      "لم تُسند إليك الموارد البشرية اختباراً بعد. تواصل معها، ثم سجّل الدخول مجدداً.",
    noneWaitingLeadEmployee: "لا يوجد اختبار جاهز لك بهذا الرمز. اطلب المساعدة من الموارد البشرية.",
    examsLeft: (left: number) =>
      left === 1
        ? "بقي اختبار واحد. يمكن أداء كل اختبار مرة واحدة فقط."
        : `بقي ${examsAr(left)}، بالترتيب الذي تفضّله. يمكن أداء كل اختبار مرة واحدة فقط.`,
    aboutExam: "عن هذا الاختبار",
    openNotFinished: "فُتح ولم يكتمل بعد",
    start: "ابدأ",
    resume: "استئناف",
    startNamed: (title: string) => `ابدأ ${title}`,
    resumeNamed: (title: string) => `استأنف ${title}`,
    taken: "تم أداؤه",
    stateAvailable: "جاهز للأداء",
    stateInProgress: "مفتوح ولم يكتمل",
    stateTaken: "تم أداؤه",
    stateScheduled: "لم يُفتح بعد",
    stateClosed: "مُغلق",
    scheduled: "لم يُفتح بعد",
    closed: "مُغلق",
    opensAt: (time: string) => `يُفتح ${time}`,
    closedAt: (time: string) => `أُغلق ${time}`,
    openUntil: (time: string) => `متاح حتى ${time}`,
    trackerOpening: "جارٍ فتح اختباراتك…",
    trackerRefusedTitle: "لا يمكن فتح هذا الاختبار هنا",
    trackerRefused:
      "لا يُفتح هذا الاختبار إلا من متتبّع Khaliduo. اطلب رمزاً من الموارد البشرية واستخدم رابط الاختبار.",
    examLink: "افتح رابط الاختبار",
    trackerTemporaryTitle: "لم تُفتح اختباراتك",
    trackerTemporary: "تعذّر الوصول إلى Khaliduo لفتح اختباراتك. تحقّق من اتصالك وحاول مرة أخرى.",
    trackerRetry: "حاول مرة أخرى",
    trackerReopen:
      "ما زال تعذّر فتح اختباراتك. أغلق هذه النافذة وافتح الاختبار من جديد من متتبّع Khaliduo.",
    openingExam: "جارٍ الفتح…",
    updatingList: "جارٍ تحديث قائمتك…",
    level: (level: number) => `المستوى ${level}`,
    minutes: (minutes: number) => minutesAr(minutes),
    questionCount: (count: number) => questionsAr(count),

    welcomeBackNotStarted: "مرحباً بعودتك. لم يبدأ اختبارك بعد",
    checkDetails: "راجِع هذه البيانات قبل أن تبدأ",
    candidate: "المتقدّم",
    subject: "المادة",
    levelLabel: "المستوى",
    time: "المدة",
    questions: "الأسئلة",
    startBy: (startBy: string, idleMinutes: number) =>
      `اضغط «ابدأ» قبل ${startBy}، وإلا يُغلق هذا الاختبار. إذا بقيت هذه الشاشة دون أي نشاط مدة ${minutesGenAr(idleMinutes)}، يُسجَّل خروجك؛ سجّل الدخول مجدداً للعودة.`,
    rulesTitle: "قبل أن تبدأ",
    examLanguage: "لغة الاختبار (لا يمكن تغييرها بعد البدء)",
    examLanguageHint: "تتحوّل الشاشة إلى اللغة التي تختارها.",
    startExam: "ابدأ الاختبار",
    starting: "جارٍ البدء…",
    backToExams: "العودة إلى اختباراتي",
    notMe: "لست أنا، سجّل الخروج",
    chooseLanguage: "اختر لغة لتبدأ.",

    loadingExam: "جارٍ تحميل اختبارك…",
    examDidntLoad: "تعذّر تحميل اختبارك",
    examDidntLoadSafe:
      "إجاباتك المحفوظة في أمان على الخادم والمؤقت مستمر في العدّ، فحاول مرة أخرى الآن.",
    oneMoment: "لحظة واحدة…",
    yourExam: "اختبارك",
    reviewingAnswers: "مراجعة الإجابات",
    saveAuto: "تُحفظ الإجابات تلقائياً",
    savedAt: (time: string) => `حُفظت عند ${time}`,
    saving: "جارٍ الحفظ…",
    notSaved: "لم تُحفظ بعد",
    retrying: "لم تُحفظ بعد. جارٍ إعادة المحاولة…",
    offlineSave: "لم تُحفظ بعد. لا يوجد اتصال، وإجاباتك باقية على هذه الشاشة.",
    stoppedConflict: "لم تُحفظ. تغيّر هذا الاختبار من مكان آخر، اطلب المساعدة من الموارد البشرية.",
    stoppedEnded: "انتهت جلسة هذا الاختبار.",
    savedAgain: "حُفظت إجاباتك مرة أخرى.",
    timeLeft: "الوقت المتبقي",
    endsAt: (time: string) => `ينتهي عند ${time}`,
    offlineStrong: "آخر إجاباتك لم تُحفظ بعد.",
    offlineBody:
      "تابع الإجابة: ستبقى على هذه الشاشة وتُحفظ فور عودة الاتصال. والمؤقت مستمر في العدّ في كل الأحوال.",
    welcomeBack: (saved: number, total: number) =>
      `مرحباً بعودتك. استمر اختبارك أثناء غيابك. الإجابات المحفوظة: ${saved} من ${total}.`,
    fullscreenBest: "يعمل الاختبار على أفضل وجه في وضع ملء الشاشة.",
    fullscreenReturn: "العودة إلى ملء الشاشة",
    questionsNav: "الأسئلة",
    answerSheet: "ورقة الإجابة",
    sheetCount: (answered: number, total: number, flagged: number) =>
      `أُجيب عن ${answered} من ${total}${flagged ? `، و${flagged} عليها علامة للمراجعة` : ""}`,
    questionGrid: "شبكة الأسئلة",
    legendAnswered: "أُجيب عنه",
    legendNotAnswered: "لم يُجب عنه",
    legendFlagged: "عليه علامة",
    cell: (n: number, answered: boolean, flagged: boolean) =>
      `السؤال ${n}، ${answered ? "أُجيب عنه" : "لم يُجب عنه"}${flagged ? "، عليه علامة للمراجعة" : ""}`,
    questionOf: (index: number, total: number) => `السؤال ${index} من ${total}`,
    questionN: (n: number) => `السؤال ${n}`,
    reviewAndSubmit: "راجِع وسلِّم",
    allAnswered: "لقد أجبت عن جميع الأسئلة.",
    unanswered: (count: number) =>
      `${count === 1 ? "سؤال واحد لم تُجب عنه" : `${questionsAr(count)} لم تُجب عنها`}. الأسئلة التي لم تُجب عنها لا تُحتسب لها درجة.`,
    notAnswered: "لم تُجب عنها",
    flaggedForReview: "عليه علامة للمراجعة",
    flagForReview: "ضع علامة للمراجعة",
    submitNow: "هل تسلّم اختبارك الآن؟",
    cantChange: "لا يمكنك تغيير إجاباتك بعد ذلك.",
    submitting: "جارٍ التسليم…",
    yesSubmit: "نعم، سلِّم",
    notYet: "ليس بعد",
    submitExam: "سلِّم الاختبار",
    backToQuestions: "العودة إلى الأسئلة",
    previous: "السابق",
    next: "التالي",
    noQuestions: "لا توجد أسئلة في هذا الاختبار. اطلب المساعدة من الموارد البشرية.",
    submitFailed: (message: string) =>
      `لم يُسلَّم اختبارك بعد. ${message} إجاباتك ما زالت على هذه الشاشة.`,

    submittedTitle: "سُلِّم اختبارك",
    timeUpTitle: "انتهى الوقت، وسُلِّمت إجاباتك المحفوظة",
    thanks: (name: string) => `شكراً لك يا ${name}.`,
    resultLater: "ستظهر نتيجتك في Khaliduo ضمن «تقييماتي» عندما تكون جاهزة.",
    candidateThanks: "شكراً لك، سُلِّمت إجاباتك",
    candidateTimeUp: "انتهى الوقت المخصص لهذا الاختبار.",

    allDoneTitle: "أنهيت جميع اختباراتك",
    allDoneLeadEmployee: "ستظهر نتائجك في Khaliduo ضمن «تقييماتي» عندما تكون جاهزة.",
    allDoneLeadCandidate: "سُلِّمت إجاباتك، ولم يبقَ شيء لتفعله هنا.",
    allDoneSignedOut: "سُجِّل خروجك من صفحة الاختبار. يمكنك إغلاق هذه النافذة.",
    done: "تم",

    error: {
      EXAM_SIGN_IN_LOCKED: "محاولات كثيرة جداً. حاول مرة أخرى بعد 15 دقيقة.",
      EXAM_SESSION_ENDED: "انتهت جلسة الاختبار. سجّل الدخول مجدداً للمتابعة.",
      EXAM_CODE_REQUIRED: "أدخل الرمز الذي أعطتك إياه الموارد البشرية.",
      EXAM_CODE_INVALID:
        "لا يمكن استخدام هذا الرمز. تحقّق منه، أو اطلب رمزاً جديداً من الموارد البشرية.",
      EXAM_CODE_LOCKED:
        "أُدخلت رموز غير صالحة مرات كثيرة. حاول مرة أخرى بعد 15 دقيقة، أو اطلب المساعدة من الموارد البشرية.",
      EXAM_NOT_ON_LIST: "هذا الاختبار ليس في قائمتك.",
      EXAM_ATTEMPT_EXPIRED: "انتهى الوقت، وسُلِّمت إجاباتك المحفوظة.",
      EXAM_ATTEMPT_VOIDED: "أُغلق ذلك الاختبار لأنه لم يبدأ خلال 15 دقيقة. تعرض قائمتك ما تبقّى.",
      EXAM_ATTEMPT_ACTIVE: "لديك اختبار مفتوح بالفعل. جارٍ فتحه الآن.",
      EXAM_ATTEMPT_EXISTS: "هذا الاختبار مفتوح بالفعل. اطلب المساعدة من الموارد البشرية.",
      EXAM_NO_ATTEMPT: "لا يوجد اختبار مفتوح لك. اختر اختباراً من قائمتك.",
      ASSESSMENT_EXAM_UNAVAILABLE: "هذا الاختبار لم يعد متاحاً. اطلب المساعدة من الموارد البشرية.",
      ASSESSMENT_TIME_LIMIT_REQUIRED:
        "هذا الاختبار ليس جاهزاً بعد. اطلب المساعدة من الموارد البشرية.",
      ASSESSMENT_AUTHOR_CANNOT_TAKE:
        "أنت من أعدّ هذا الاختبار، فلا يمكنك أداؤه. تواصل مع الموارد البشرية.",
      HCI_REVISION_CONFLICT: "تغيّر شيء منذ فتح هذه الشاشة. راجِع البيانات وحاول مرة أخرى.",
      HCI_LANGUAGE_FROZEN: "لا يمكن تغيير لغة الاختبار بعد البدء.",
      EXAM_LANGUAGE_UNAVAILABLE: "هذا الاختبار غير متاح بهذه اللغة.",
      EXAM_NOT_STARTED: "اضغط «ابدأ» قبل الإجابة.",
      RATE_LIMITED: "محاولات كثيرة جداً. انتظر دقيقة، ثم حاول مرة أخرى.",
      EXAM_TICKET_INVALID:
        "لا يُفتح هذا الاختبار إلا من متتبّع Khaliduo. اطلب رمزاً من الموارد البشرية واستخدم رابط الاختبار.",
      EXAM_NOT_AVAILABLE_YET: "هذا الاختبار لم يُفتح بعد. تعرض قائمتك موعد فتحه.",
      EXAM_WINDOW_CLOSED: "انتهى وقت أداء هذا الاختبار. اطلب المساعدة من الموارد البشرية.",
      offline: "تعذّر الاتصال بـ Khaliduo. تحقّق من الاتصال، ثم حاول مرة أخرى.",
      wrongPassword: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
      portalEnded:
        "تعذّرت المتابعة بتسجيل دخولك إلى Khaliduo. سجّل الدخول ببريدك الإلكتروني وكلمة المرور.",
      idle: "سُجِّل خروجك بعد دقيقتين دون أي نشاط. سجّل الدخول مجدداً للمتابعة.",
    },
  },
};
