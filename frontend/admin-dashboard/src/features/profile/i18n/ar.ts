// Spec 022 Profile strings, Arabic (right to left). Same keys as en.ts.
import type { ProfileStrings } from "./en.ts";

const days = (count: number) =>
  count === 1
    ? "يوم واحد"
    : count === 2
      ? "يومان"
      : count <= 10
        ? `${count} أيام`
        : `${count} يومًا`;

export const ar: ProfileStrings = {
  lang: "ar",
  dir: "rtl",
  locale: "ar-EG",
  languageSwitch: "لغة الملف الشخصي",
  english: "English",
  arabic: "العربية",
  loading: "جارٍ تحميل الملف الشخصي…",
  loadFailed: "تعذّر تحميل الملف الشخصي.",
  retry: "حاول مرة أخرى",
  notSet: "غير محدد",
  sections: {
    work: "العمل",
    professional: "المهارات المهنية",
    about: "نبذة عني",
    device: "جهاز التتبع",
    jobDescription: "الوصف الوظيفي",
    documents: "المستندات",
    corrections: "طلبات التصحيح",
  },
  identity: {
    photoAlt: (name) => `صورة ${name}`,
    changePhoto: "تغيير الصورة",
    removePhoto: "إزالة الصورة",
    photoHint: "صورة JPEG أو PNG أو WebP، حتى 2 ميجابايت.",
    photoTooBig: "اختر صورة JPEG أو PNG أو WebP أصغر من 2 ميجابايت.",
    photoSaved: "حُفظت الصورة.",
    code: "كود الموظف",
    email: "بريد العمل",
    noTitle: "لا يوجد مسمى وظيفي بعد",
  },
  work: {
    teams: "الفرق",
    leaders: "قادة الفريق",
    joined: "تاريخ الانضمام",
    service: "مدة العمل في الشركة",
    serviceText: (years, months) => {
      const parts = [];
      if (years)
        parts.push(
          years === 1
            ? "سنة"
            : years === 2
              ? "سنتان"
              : years <= 10
                ? `${years} سنوات`
                : `${years} سنة`,
        );
      if (months || !years)
        parts.push(
          months === 1
            ? "شهر"
            : months === 2
              ? "شهران"
              : months <= 10
                ? `${months} أشهر`
                : `${months} شهرًا`,
        );
      return parts.join(" و");
    },
    status: "الحالة",
    statusNames: { active: "نشط", inactive: "غير نشط", archived: "مؤرشف" },
    timeZone: "المنطقة الزمنية",
    schedule: "مواعيد العمل",
    scheduleType: { fixed: "ساعات ثابتة", flexible: "ساعات مرنة" },
    hours: (start, end) => `من ${start} إلى ${end}`,
    anyHour: "أي وقت في اليوم",
    days: "أيام العمل",
    dayNames: ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"],
    weekly: "ساعات الأسبوع",
    weeklyText: (hours, minutes) => (minutes ? `${hours} س ${minutes} د` : `${hours} ساعة`),
    leave: (year) => `الإجازة السنوية ${year}`,
    leaveText: (balance, allowance) => `متبقٍ ${balance} من ${allowance} يومًا`,
  },
  professional: {
    specialisation: "التخصص",
    seniority: "المستوى",
    stack: "الأدوات والتقنيات",
  },
  about: {
    label: "سطور قليلة عنك",
    hint: "يستطيع فريقك وHR قراءتها.",
    empty: "لم تكتب شيئًا بعد.",
    counter: (count, max) => `${count} / ${max.toLocaleString("en")}`,
    tooLong: (over) => `تجاوزت الحد بـ${over} حرفًا. اختصر النص لتحفظه.`,
    save: "حفظ",
    saving: "جارٍ الحفظ…",
    saved: "تم الحفظ.",
    updated: (when) => `آخر تعديل ${when}`,
  },
  device: {
    none: "لا يوجد جهاز تتبع مخصص لك.",
    noneOther: "لا يوجد جهاز تتبع مخصص.",
    version: (version) => `برنامج التتبع ${version}`,
  },
  jd: {
    waiting: "وصفك الوظيفي ينتظر ردك.",
    inForce: (number) => `النسخة ${number} هي المعمول بها`,
    pending: (number) => `أُرسلت النسخة ${number} وتنتظر الرد`,
    none: "لا يوجد وصف وظيفي بعد.",
    open: "فتح الأوصاف الوظيفية",
    openOne: "فتح الوصف الوظيفي",
    waitingForHr: "طُلبت تعديلات، وتكتب الموارد البشرية نسخة جديدة",
  },
  documents: {
    empty: "لا توجد مستندات بعد. يظهر الوصف الوظيفي المعتمد هنا كملف PDF.",
    version: (number) => `النسخة ${number}`,
    approved: (when) => `اعتُمد ${when}`,
    download: (title) => `تنزيل ${title} (PDF)`,
    downloading: "جارٍ تجهيز ملف PDF…",
    failed: "تعذّر تنزيل ملف PDF. حاول مرة أخرى.",
  },
  corrections: {
    request: "طلب تصحيح",
    intro: "هل هناك معلومة غير صحيحة؟ أخبر HR بما يجب أن تكون عليه.",
    empty: "لم تطلب أي تصحيح.",
    emptyOther: "لا توجد طلبات تصحيح.",
    open: "بانتظار HR",
    done: "تمت المعالجة",
    sent: (when) => `أُرسل ${when}`,
  },
  dialog: {
    title: "طلب تصحيح",
    description: "يراجع HR الطلب ويعدّل السجل، وستظهر لك الحالة هنا.",
    field: "ما المعلومة غير الصحيحة",
    choose: "اختر معلومة",
    value: "ما يجب أن تكون عليه",
    valueHint: "حتى 500 حرف.",
    valueMissing: "اكتب ما يجب أن تكون عليه.",
    valueTooLong: "اجعلها أقل من 500 حرف.",
    comment: "تعليق (اختياري)",
    commentTooLong: "اجعل التعليق أقل من 1,000 حرف.",
    cancel: "إلغاء",
    send: "إرسال إلى HR",
    sending: "جارٍ الإرسال…",
    sent: "أُرسل إلى HR.",
  },
  fields: {
    name: "الاسم",
    job_title: "المسمى الوظيفي",
    employee_code: "كود الموظف",
    email: "بريد العمل",
    teams: "الفرق",
    team_leader: "قائد الفريق",
    join_date: "تاريخ الانضمام",
    status: "الحالة",
    time_zone: "المنطقة الزمنية",
    schedule: "مواعيد العمل",
    leave: "الإجازة السنوية",
    specialisation: "التخصص",
    seniority: "المستوى",
    stack: "الأدوات والتقنيات",
    device: "جهاز التتبع",
    other: "شيء آخر",
  },
  admin: {
    title: "ملف الموظف",
    leaderNote: "بصفتك قائد الفريق ترى بيانات العمل فقط. الوصف الوظيفي والمستندات لـHR.",
    back: "العودة إلى الأشخاص",
    notAllowed: "لا يمكنك فتح هذا الملف.",
    notFound: "لم يُعثر على هذا الموظف.",
  },
  queue: {
    title: "طلبات الموظفين بالانتظار",
    description: "طلبات تصحيح الملف الشخصي وطلبات الوصف الوظيفي، الأقدم أولًا.",
    show: "عرض",
    filters: { open: "بالانتظار", done: "تمت المعالجة", all: "الكل" },
    kind: "النوع",
    anyKind: "كل الأنواع",
    kinds: {
      profile_correction: "تصحيح الملف الشخصي",
      jd_changes: "تعديلات على الوصف الوظيفي",
      jd_edit: "طلب تعديل الوصف الوظيفي",
    },
    employee: "الموظف",
    request: "الطلب",
    waited: "مدة الانتظار",
    daysText: (count) => (count === 0 ? "اليوم" : days(count)),
    handledOn: (when) => `عولج ${when}`,
    action: "الإجراء",
    open: "فتح",
    markDone: "تمت المعالجة",
    note: "ملاحظة للسجل (اختياري)",
    confirmDone: "تأكيد المعالجة",
    doneTitle: (name) => `إنهاء طلب تصحيح ${name}`,
    doneDescription: "عدّل السجل أولًا ثم أنهِ الطلب. سيراه الموظف كطلب تمت معالجته.",
    marked: "تم إنهاء الطلب.",
    empty: "لا شيء بالانتظار. تظهر هنا الطلبات الجديدة من الموظفين.",
    emptyFiltered: "لا يوجد طلب يطابق هذه الفلاتر.",
    caption: "طلبات الموظفين",
    jdHandledThere: "يُعالج من صفحة الوصف الوظيفي",
    count: (count) => (count === 1 ? "طلب واحد" : count === 2 ? "طلبان" : `${count} طلبات`),
  },
  errors: {
    save: "لم يُحفظ. تحقق من الاتصال وحاول مرة أخرى.",
  },
};
