// Spec 022: Arabic labels of the job description document (same keys as document-en.ts).
import type { DocumentStrings } from "./document-en.ts";

export const documentAr: DocumentStrings = {
  dir: "rtl",
  lang: "ar",
  heading: "الوصف الوظيفي",
  department: "القسم",
  effectiveDate: "تاريخ السريان",
  details: {
    programme: "البرنامج",
    line_manager: "المدير المباشر",
    job_level: "المستوى الوظيفي",
    job_title_translated: "المسمى الوظيفي (باللغة الأخرى)",
    department_stated: "القسم كما ورد",
  },
  note: "ملاحظة",
  role_purpose: "الغرض من الوظيفة",
  outputs_and_performance_indicators: "المخرجات ومؤشرات الأداء",
  skills: "المهارات",
  effective_date_text: "تاريخ السريان",
  acknowledgement_text: "الإقرار",
  version: (number: number) => `الإصدار ${number}`,
  added: "مضاف",
  removed: "محذوف",
  changedSection: "معدّل",
  empty: "لم يُكتب شيء بعد.",
};
