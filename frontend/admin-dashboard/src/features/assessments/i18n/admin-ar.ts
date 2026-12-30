// Spec 019: strings for the admin Assessments navigation, in Arabic.
// Same keys as admin-en.ts; numbers stay Western digits.
import type { AdminStrings } from "./admin-en.ts";

export const adminAr: AdminStrings = {
  dir: "rtl",
  lang: "ar",

  navLabel: "التقييمات",
  groupNavLabel: "أقسام التقييمات",
  itemNavLabel: (group: string) => `صفحات ${group}`,

  group: {
    overview: "نظرة عامة",
    exams: "الامتحانات",
    tests: "بنك الاختبارات",
    results: "النتائج",
    employees: "الموظفون",
    candidates: "المرشحون",
  },
  item: {
    overview: "نظرة عامة",
    requests: "الطلبات",
    sessions: "الرموز والجلسات",
    assignments: "التكليفات",
    schedule: "الجدول",
    bank: "بنك الاختبارات",
    import: "استيراد",
    settings: "الصلاحيات والاختبارات حسب الفريق",
    results: "كل النتائج",
    grid: "شبكة الفريق",
    marking: "التصحيح",
    plans: "خطط التطوير",
    insights: "نتائج الاستبيانات",
    team_analysis: "تحليل الفرق",
    logs: "السجل",
    employees: "الموظفون",
    candidates: "المرشحون",
  },

  badgeWaiting: (count: number) => `${count} بانتظارك`,
  badgeToMark: (count: number) => `${count} للتصحيح`,

  languageSwitch: "اللغة",
  languageEnglish: "EN",
  languageArabic: "عربي",
  languageEnglishName: "الإنجليزية",
  languageArabicName: "العربية",
};
