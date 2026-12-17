// Spec 020 part 4: Employees list strings, in Arabic. Same keys as
// admin-employees-en.ts. Numbers stay Western digits.
import type { EmployeesStrings } from "./admin-employees-en.ts";

export const employeesAr: EmployeesStrings = {
  lang: "ar",
  title: "الموظفون",
  descriptionHr:
    "كل الموظفين الحاليين مع الامتحانات التي أدّوها وما زال بانتظارهم، ومنهم من لم يُقيَّم أبدًا.",
  descriptionLeader: "أعضاء فرقك مع الامتحانات التي أدّوها وما زال بانتظارهم.",
  subject: "الموظفين",
  count: (total) => (total === 1 ? "موظف واحد" : `${total} موظف`),
  caption: "الموظفون وامتحاناتهم",

  filters: {
    status: "الامتحانات",
    anyStatus: "الجميع",
    waiting: "لديه امتحان منتظر",
    allDone: "أنهى الكل",
    never: "لم يُقيَّم أبدًا",
    from: "الامتحانات من",
    to: "الامتحانات إلى",
    examDevice: "جهاز الاختبار",
    anyExamDevice: "الجميع",
    unchosen: "عدة أجهزة، لم يُحدَّد جهاز الاختبار",
  },

  filterWords: {
    status: (status) => status,
    from: (day) => `الامتحانات من ${day}`,
    to: (day) => `الامتحانات إلى ${day}`,
    exam: "عدة أجهزة، لم يُحدَّد جهاز الاختبار",
  },

  columns: {
    name: "الاسم",
    team: "الفريق",
    jobTitle: "المسمى الوظيفي",
    device: "الجهاز المخصّص",
    done: "الامتحانات المنجزة",
    passed: "ناجح",
    average: "المتوسط / 10",
    lastExam: "آخر امتحان",
    waiting: "منتظر",
  },

  row: {
    noDevice: "لا يوجد جهاز مخصّص",
    unchosen: (count) => `عدة أجهزة، لم يُحدَّد جهاز الاختبار (${count})`,
    chooseDevice: (name) => `حدِّد جهاز الاختبار لـ ${name} من صفحة الأجهزة`,
    open: (name) => `فتح نتائج ${name}`,
    doneOf: (done, total) => `${done} من ${total}`,
    doneSr: (done, total) => `${done} من ${total} امتحانات منجزة`,
    nothing: "لا امتحانات",
    noAverage: "لا متوسط",
    waitingSr: (count) => (count === 1 ? "امتحان واحد منتظر" : `${count} امتحانات منتظرة`),
    never: "لم يُقيَّم أبدًا",
  },

  empty: {
    title: "لا يوجد موظفون هنا",
    body: "يظهر هنا الموظفون الحاليون، أدّوا امتحانات أم لا.",
    filteredTitle: "لا يوجد موظفون يطابقون هذه المرشحات",
  },

  actions: {
    assign: "تعيين امتحانات",
    assignSelected: (count) => `تعيين امتحانات لـ ${count}`,
    assignTooMany: (limit) => `حدّد ${limit} أشخاص على الأكثر.`,
    who: (count) => (count === 1 ? "شخص واحد" : `${count} أشخاص`),
    export: "تصدير",
    exportSelected: (count) => `تصدير ${count} محددين`,
    openProfile: "فتح الملف الشخصي",
    employeeProfile: "ملف الموظف",
  },

  overviewLine: (assessed, total) => `الموظفون الذين قُيِّموا: ${assessed} من ${total}`,
  overviewLink: (missing) =>
    missing === 1 ? "عرض الشخص الذي لم يُقيَّم" : `عرض ${missing} لم يُقيَّموا`,
};
