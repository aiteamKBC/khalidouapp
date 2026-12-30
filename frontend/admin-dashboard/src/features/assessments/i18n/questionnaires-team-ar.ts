// Spec 024 phase 5: team analysis strings (Arabic).
import { arabicCount } from "../model/arabic-count.ts";
import type { TeamStrings } from "./questionnaires-team-en.ts";

const people = (n: number) => arabicCount(n, "شخص واحد", "شخصان", "أشخاص", "شخصًا", "شخص");

export const teamAr: TeamStrings = {
  lang: "ar",
  title: "تحليل الفرق",
  description: "مزيج السمات والاهتمامات في الفريق، ومتابعاته الدورية حسب الشهر. لا يظهر أي اسم.",
  loading: "جارٍ تحميل تحليل الفريق…",
  updating: "جارٍ التحديث…",
  people,
  team: "الفريق",
  other: "مقارنة مع",
  noOther: "الشركة فقط",
  month: "الشهر",
  company: "الشركة كلها",
  profiles: (n) => `${people(n)} لديهم ملف شخصي`,
  tooSmallTitle: (name) => `فريق ${name} أصغر من أن يوصف`,
  tooSmall: (n) =>
    `يحتاج وصف المزيج إلى 3 أشخاص على الأقل لديهم ملف شخصي، وعددهم في هذا الفريق ${n}. وصف مجموعة أصغر يعني وصف أفراد بعينهم.`,
  empty: {
    title: "لا توجد فرق لوصفها بعد",
    body: "يظهر المزيج عند إرسال استبيانات الملف الشخصي.",
  },
  widest: (name, low, high) => `أكبر اختلاف بين أفراد الفريق في ${name}: من ${low} إلى ${high}.`,
  groups: {
    personality: "سمات الشخصية",
    interests: "الاهتمامات المهنية",
    aspiration: "الطموح المهني",
    orientation: "التوجه المهني",
  },
  mix: {
    note: "يمتد الشريط من أدنى شخص إلى أعلى شخص، والنقطة هي المتوسط.",
    trait: "السمة",
    group: "المجموعة",
    range: "من الأدنى إلى الأعلى",
    average: "المتوسط",
    spread: "منخفض، متوسط، مرتفع",
    count: "الأشخاص",
    scale: (min, max) => `المقياس من ${min} إلى ${max}`,
  },
  checkins: {
    title: "المتابعات الدورية حسب الشهر",
    note: "متوسط من أجابوا في كل شهر.",
    hidden: "نتائج الرفاه غير معروضة لأن حسابك لا يملك هذه الصلاحية.",
    empty: "لا توجد إجابات متابعة لهذا الفريق بعد.",
    month: "الشهر",
    noValue: "لا إجابات",
  },
  reading: {
    title: "ملخص الذكاء الاصطناعي للفريق",
    note: "مكتوب من أرقام الفريق المجمّعة وفق معايير الفرق. لا يصل إلى الذكاء الاصطناعي أي اسم أو نتيجة فردية.",
    strengths: "نقاط القوة في المزيج",
    gaps: "الفجوات",
    watch: "ما ينبغي متابعته",
  },
};
