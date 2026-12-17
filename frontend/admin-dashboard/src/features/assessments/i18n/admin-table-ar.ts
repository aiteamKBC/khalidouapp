// Spec 019 part C: strings of the shared list pieces, in Arabic. Same keys as
// admin-table-en.ts. Numbers stay Western digits.
import type { TableStrings } from "./admin-table-en.ts";

export const tableAr: TableStrings = {
  lang: "ar",
  filters: "عوامل التصفية",
  search: "بحث",
  from: "من",
  to: "إلى",
  dateFormat: "يوم/شهر/سنة",
  maxRange: (days) => `حتى ${days} يومًا.`,
  reset: "إعادة ضبط التصفية",
  updating: "جارٍ التحديث…",
  loading: "جارٍ التحميل…",

  sortHint: "اختر للترتيب",

  selected: (count) => `تم تحديد ${count}`,
  clearSelection: "إلغاء التحديد",
  selectPage: "تحديد كل صفوف هذه الصفحة",
  selectRow: (name) => `تحديد ${name}`,

  pageOf: (page, pages, total) => `الصفحة ${page} من ${pages} (${total} إجمالًا)`,
  previousPage: "الصفحة السابقة",
  nextPage: "الصفحة التالية",
  pagination: "الصفحات",

  filteredBy: (filters) => `التصفية حسب: ${filters}.`,
  tryOtherFilters: "جرّب عوامل تصفية أخرى، أو أعد ضبطها لعرض كل شيء.",
  loadFailed: (subject) => `تعذّر تحميل ${subject}.`,
  refreshFailed: (subject) => `تعذّر تحديث ${subject}. نعرض آخر نسخة تم تحميلها.`,
  serverSilent: "لم يستجب الخادم. تحقّق من الاتصال ثم حاول مرة أخرى.",
  tryAgain: "حاول مرة أخرى",
  close: "إغلاق",
};
