// Spec 024 strings (Arabic). Same keys as questionnaires-assign-en.ts.
import type { AssignStrings } from "./questionnaires-assign-en.ts";
import { arabicCount } from "../model/arabic-count.ts";

const people = (count: number) => arabicCount(count, "شخص واحد", "شخصين", "أشخاص", "شخصًا", "شخص");
const tests = (count: number) =>
  arabicCount(count, "اختبار واحد", "اختبارين", "اختبارات", "اختبارًا", "اختبار");
const questions = (count: number) =>
  arabicCount(count, "سؤال واحد", "سؤالين", "أسئلة", "سؤالًا", "سؤال");

export const assignAr: AssignStrings = {
  dir: "rtl",
  lang: "ar",
  people,
  tests,
  questions,
  cancel: "إلغاء",
  close: "إغلاق",
  goBack: "رجوع",
  tryAgain: "حاول مرة أخرى",
  updating: "جارٍ التحديث…",
  loading: "جارٍ التحميل…",
  loadFailed: (subject) => `تعذّر تحميل ${subject}.`,
  loadStale: (subject) => `تعذّر تحديث ${subject}. المعروض آخر نسخة محمّلة.`,
  noAnswer: "لم يستجب الخادم.",
  needsHr: "اطلب ذلك من الموارد البشرية.",

  bar: {
    label: "الاختبارات المحددة",
    ticked: (count) => `المحدد: ${tests(count)}`,
    drafts: (count) => `منها ${count} مسودة`,
    hint: "حدد الاختبارات لتعيينها أو إضافتها إلى جدول. يمكن تحديد المسودات أيضًا.",
    assign: "تعيين",
    addToSchedule: "إضافة إلى جدول",
    clear: "إلغاء التحديد",
    tick: (title) => `تحديد ${title}`,
    tickPage: "تحديد كل اختبارات هذه الصفحة",
    full: (max) => `${max} اختبارًا كحد أقصى في المرة الواحدة.`,
    why: {
      staff_survey: "استبيان الموظفين يصل دائمًا إلى الجميع.",
      retired: "هذا الاختبار متوقف.",
      not_yours: "يمكنك تعيين الاختبارات التي كتبتها فقط.",
    },
  },

  who: {
    label: "لمن",
    everyone: "الجميع",
    teams: "فرق",
    people: "أشخاص محددون",
    everyoneHint: "كل الموظفين الحاليين ومن ينضم لاحقًا.",
    teamsEmpty: "لا توجد فرق بعد.",
    teamsFailed: "تعذّر تحميل الفرق.",
    chosen: "الأشخاص المختارون",
    someone: "شخص لا يمكنك رؤيته",
    remove: (name) => `إزالة ${name}`,
    find: "البحث عن شخص",
    findPlaceholder: "ابحث بالاسم أو البريد الإلكتروني",
    loadingPeople: "جارٍ تحميل الأشخاص…",
    peopleFailed: "تعذّر تحميل الأشخاص.",
    noMatch: (term) => `لا يوجد شخص آخر يطابق «${term}».`,
    matches: "الأشخاص المطابقون",
    paste: "لصق عناوين بريد",
    pasteLabel: "عناوين البريد المراد إضافتها",
    pastePlaceholder: "عنوان أو أكثر، تفصل بينها فواصل أو مسافات أو أسطر جديدة",
    pasteAdd: "إضافة هؤلاء الأشخاص",
    pasted: (count) => `تمت إضافة ${people(count)}.`,
    pasteMissing: (emails) => `لا يوجد شخص يمكنك التعيين له بهذا البريد: ${emails}.`,
    pasteInvalid: (pieces) => `ليس عنوان بريد: ${pieces}.`,
  },

  picker: {
    legend: "الاختبارات",
    chosen: "الاختبارات المختارة",
    hint: (max) => `حدد اختبارًا أو أكثر، حتى ${max}.`,
    full: (max) => `وصلت إلى الحد الأقصى: ${max} اختبارًا.`,
    search: "البحث في الاختبارات",
    placeholder: "ابحث بالعنوان أو الرمز",
    loading: "جارٍ تحميل الاختبارات…",
    failed: "تعذّر تحميل الاختبارات.",
    noMatch: "لا يوجد اختبار منشور يطابق البحث.",
    none: "لا توجد اختبارات منشورة بعد.",
    noneOwn: "ليس لديك اختبارات منشورة بعد. يمكن تعيين الاختبارات التي كتبتها فقط.",
  },

  dialog: {
    title: (who) => `تعيين اختبارات: ${who}`,
    titleTests: (count) => `تعيين ${count}`,
    description:
      "يُعطى كل اختبار مباشرة ويظهر في قائمة المهام. يُستثنى المؤرشفون وغير النشطين ومن لم يُوظَّفوا. يمكنك تغيير كل تعيين أو إنهاؤه لاحقًا من صفحة التكليفات.",
    due: "موعد التسليم (اختياري)",
    noDue: "بدون موعد",
    review: "مراجعة",
    confirmTitle: (count, who) => `تعيين ${count} إلى ${who}؟`,
    confirmText: (due) =>
      `يحصل كل منهم على هذه الاختبارات مباشرة ويراها في قائمة المهام${due ? `، والموعد ${due}` : "، بدون موعد تسليم"}.`,
    save: (count, who) => `تعيين ${count} إلى ${who}`,
    done: (count) => `تم تعيين ${count}.`,
    failed: "تعذّر تعيين الاختبارات.",
    changed: (who) =>
      who === null
        ? "تغيّر عدد من يصل إليهم هذا. تحقق ثم راجع مرة أخرى."
        : `يصل هذا الآن إلى ${who}. تحقق ثم راجع مرة أخرى.`,
  },

  issues: {
    tests_none: "اختر اختبارًا واحدًا على الأقل.",
    tests_many: "اختر 20 اختبارًا على الأكثر.",
    people_none: "اختر شخصًا واحدًا على الأقل.",
    people_many: "اختر 500 شخص على الأكثر في المرة الواحدة.",
    team_none: "اختر فريقًا واحدًا على الأقل.",
    due_format: "أدخل موعد التسليم كتاريخ كامل.",
    due_past: "اختر موعدًا من اليوم فصاعدًا.",
  },

  reach: {
    label: "من يصل إليهم",
    counting: "جارٍ حساب من يصل إليهم…",
    failed: "تعذّر حساب من يصل إليهم.",
    nobody: "لا يصل هذا إلى أحد",
    reaches: (who) => `يصل هذا إلى ${who}`,
    nobodyHint:
      "لا يمكن إعطاء هذه الاختبارات لأي شخص هنا. قد يكونون مؤرشفين أو لم يُوظَّفوا أو خارج فرقك.",
    see: "عرض القائمة",
    hide: "إخفاء القائمة",
    noTeam: "بدون فريق",
    more: (shown, more) => `المعروض أول ${shown}، ويتبقى ${more}.`,
    nothing: "لا يمكن تعيين أي من هذه الاختبارات لهؤلاء الأشخاص بوضعها الحالي.",
  },

  lists: {
    assigned: (count) => `تم تعيينها (${count})`,
    added: (count) => `في الجدول (${count})`,
    toPublish: (count) => `تُنشر أولًا (${count})`,
    toPublishHint: "هذه المسودات جاهزة، وتُنشر عند الحفظ.",
    published: (count) => `نُشرت الآن (${count})`,
    skipped: (count) => `تم تخطيها (${count})`,
    skippedHint: "لدى هؤلاء الأشخاص الاختبار نفسه في الفترة نفسها.",
    refused: (count) => `لم تُعيَّن (${count})`,
    notAdded: (count) => `لم تُضَف (${count})`,
    refusedHint: "تُعيَّن بقية الاختبارات كالمعتاد، وتبقى هذه كما هي.",
    aTest: "اختبار",
    careLink: "تسجيل بيانات الرعاية",
  },
  outcomeTitle: "ما الذي حدث",
  outcomeNothing: "لم يُعيَّن أي اختبار",
  outcomeNothingText: "لم يمكن تعيين أي اختبار. الأسباب أدناه.",
  outcomeSome: (assigned) => `تم تعيين ${assigned}. بقي الباقي كما هو، والأسباب أدناه.`,
  addedNothing: "لم يُضَف شيء",
  addedNothingText: "لم يمكن إضافة أي اختبار إلى الجدول. الأسباب أدناه.",
  addedSome: (added) => `أُضيف إلى الجدول ${added}. تُرك الباقي كما هو والأسباب أدناه.`,
  addedAll: (added) => `أُضيف إلى الجدول ${added}.`,
  outcomeAll: (assigned) => `تم تعيين ${assigned}.`,

  refusal: {
    not_found: "لم يُعثر على هذا الاختبار.",
    not_yours: "يمكنك تعيين الاختبارات التي كتبتها فقط.",
    archived: "هذا الاختبار مؤرشف.",
    staff_survey: "استبيان الموظفين يصل دائمًا إلى الجميع.",
    draft_not_ready: "هذه المسودة غير جاهزة للنشر.",
    unpublished: "انشر هذا الاختبار قبل تعيينه.",
    care_missing: "جهة الدعم أو بروتوكول الرعاية الخاص بالرفاه غير مسجل.",
    exam_track: "الاختبارات التي تُؤدى برمز لا تدخل في الجداول. عيّنها مباشرة.",
    already_assigned: "معيَّن بالفعل للأشخاص أنفسهم في الفترة نفسها.",
  },

  errors: {
    HCI_REVISION_CONFLICT: "غيّر شخص آخر هذا في أثناء ذلك. أغلقه وتحقق ثم حاول مرة أخرى.",
    ASSESSMENTS_NOT_FOUND: "لم يعد هذا موجودًا. أعد تحميل الصفحة.",
    ASSESSMENT_RULE_DUPLICATE:
      "الاختبار نفسه يصل بالفعل إلى الأشخاص أنفسهم في الفترة نفسها. لم يُحفظ شيء.",
    ASSESSMENT_BULK_NOTHING: "لا يمكن تعيين أي من هذه الاختبارات.",
    HCI_WINDOW_CLOSED: "اختر أوقاتًا في المستقبل.",
  },

  windowFields: {
    legend: "متى يمكن أداؤه (اختياري، للاختبارات ذات الرمز فقط)",
    from: "متاح من",
    until: "متاح حتى",
    zone: (zone) => `الأوقات بتوقيت الشركة (${zone}). اترك الحقلين فارغين ليبقى متاحًا حتى أدائه.`,
    zoneFailed: "تعذّر تحميل توقيت الشركة، لذلك لا يمكن تحديد الأوقات بعد.",
    zoneRetry: "إعادة المحاولة",
    zoneLoading: "جارٍ تحميل توقيت الشركة…",
    problems: {
      "Enter the start as a full date and time.": "أدخل البداية كتاريخ ووقت كاملين.",
      "Enter the end as a full date and time.": "أدخل النهاية كتاريخ ووقت كاملين.",
      "The end must be after the start.": "يجب أن تكون النهاية بعد البداية.",
      "The end must be in the future.": "يجب أن تكون النهاية في المستقبل.",
    },
  },

  family: {
    title: "فئة الاستبيان",
    hint: "تحدد الفئة أين تظهر النتائج.",
    label: "الفئة",
    none: "ليس استبيانًا",
    company: "عن الشركة",
    profile: "عن الشخص: الملف الشخصي",
    checkin: "عن الشخص: متابعة دورية",
    short: {
      none: "",
      company: "عن الشركة",
      profile: "عن الشخص",
      checkin: "عن الشخص، متابعة دورية",
    },
    help: {
      none: "الاختبارات العادية وغيرها. لا تدخل في التحليلات ولا في النتائج الشخصية.",
      company: "متوسطات الشركة والفرق في تحليلات الشركة. لا ترى الموارد البشرية أسماء هناك.",
      profile: "السمات والاهتمامات والمسار المهني. تظهر في ملف الموظف وللموارد البشرية.",
      checkin: "يتكرر كثيرًا. يظهر كمسار زمني خاص بالموظف وللموارد البشرية.",
    },
    ai: "لا يُرسل أبدًا إلى الذكاء الاصطناعي",
    aiHint: "لا يستلم الذكاء الاصطناعي هذه الدرجات ولا يعلّق عليها.",
    aiLocked: "يبقى هذا مفعّلًا للرفاه ونية ترك العمل، ولا يمكن إيقافه.",
    save: "حفظ الفئة",
    saved: "تم حفظ الفئة.",
    failed: "تعذّر حفظ الفئة.",
    column: "الفئة",
  },
};
