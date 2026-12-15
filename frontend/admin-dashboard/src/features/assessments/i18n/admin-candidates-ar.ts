// Spec 019 part C: Candidates list strings, in Arabic. Same keys as
// admin-candidates-en.ts. Numbers stay Western digits.
import type { CandidatesStrings } from "./admin-candidates-en.ts";

export const candidatesAr: CandidatesStrings = {
  lang: "ar",
  title: "المرشحون",
  descriptionHr:
    "مرشحون للوظائف يؤدون الامتحانات عبر رابط الامتحان أثناء المقابلة. ليسوا من الموظفين ولا يرون أي درجة.",
  descriptionLeader:
    "المرشحون الذين تقدّموا إلى فرقك ونتائج امتحاناتهم. الموارد البشرية وحدها يمكنها التعديل.",
  subject: "المرشحين",
  count: (total) => (total === 1 ? "مرشح واحد" : `${total} مرشح`),

  filters: {
    searchLabel: "البحث في المرشحين",
    searchPlaceholderHr: "الاسم أو البريد أو الوظيفة",
    searchPlaceholderLeader: "الاسم أو الوظيفة",
    status: "الحالة",
    team: "الفريق المتقدَّم إليه",
    allTeams: "كل الفرق",
    chosenTeam: "الفريق المختار",
    teamsFailed: "تعذّر تحميل الفرق.",
    from: "أُضيف من",
    to: "أُضيف إلى",
  },
  status: { open: "مفتوح", hired: "تم التعيين", not_hired: "لم يُعيَّن", all: "الكل" },

  filterWords: {
    q: (value) => `البحث «${value}»`,
    status: (status) => `الحالة ${status}`,
    team: (name) => `الفريق ${name}`,
    from: (day) => `أُضيف من ${day}`,
    to: (day) => `أُضيف إلى ${day}`,
  },

  columns: {
    name: "المرشح",
    position: "الوظيفة",
    team: "الفريق المتقدَّم إليه",
    added: "تاريخ الإضافة",
    interview: "المقابلة",
    exams: "الامتحانات المنجزة",
    daysLeft: "الأيام المتبقية",
    outcome: "القرار",
  },
  caption: "المرشحون",

  row: {
    examsNone: "لم يُعيَّن شيء",
    examsOf: (done, assigned) => `${done} من ${assigned}`,
    days: (days) => (days === 1 ? "يوم واحد" : `${days} يوم`),
    expired: "انتهى",
  },
  outcome: {
    hired: "تم التعيين",
    not_hired: "لم يُعيَّن",
    expired: "انتهى تسجيل الدخول",
    open: "مفتوح",
  },

  empty: {
    open: {
      title: "لا يوجد مرشحون مفتوحون",
      hr: "أضف مرشحًا لتعيين امتحانات يؤديها عبر رابط الامتحان أثناء المقابلة.",
      leader: "يظهر هنا المرشحون المتقدّمون إلى فرقك ما دامت مقابلاتهم مفتوحة.",
    },
    hired: {
      title: "لم يُعيَّن أحد بعد",
      hr: "يصبح المرشحون المعيَّنون موظفين ويُدرجون هنا للرجوع إليهم.",
      leader: "يُدرج هنا المرشحون المعيَّنون في فرقك.",
    },
    not_hired: {
      title: "لا يوجد مرشحون بقرار عدم التعيين",
      hr: "تُحذف بياناتهم بعد ستة أشهر من القرار.",
      leader: "تُحذف بياناتهم بعد ستة أشهر من القرار.",
    },
    all: {
      title: "لا يوجد مرشحون بعد",
      hr: "أضف مرشحًا لبدء اختبارات المقابلات.",
      leader: "لم يتقدّم أحد إلى فرقك بعد.",
    },
    filteredTitle: "لا يوجد مرشح مطابق لعوامل التصفية",
  },

  export: {
    button: "تصدير",
    selected: (count) => `تصدير ${count} محدد`,
    ignoredNote:
      "الحالة والبحث وتواريخ الإضافة تضيّق هذه القائمة فقط. يشمل التصدير كل مرشح لديه نتائج منشورة وما زالت بياناته محفوظة.",
  },
};
