// Spec 022: Arabic strings of the employee's job description section (same keys as en.ts).
import type { EmployeeJdStrings } from "./en.ts";

export const ar: EmployeeJdStrings = {
  dir: "rtl",
  lang: "ar",
  heading: "وصفي الوظيفي",
  loading: "جارٍ تحميل وصفك الوظيفي…",
  loadFailed: "لم يُحمَّل وصفك الوظيفي.",
  tryAgain: "إعادة المحاولة",
  none: "ليس لديك وصف وظيفي في Khaliduo بعد. سترسله لك الموارد البشرية هنا.",

  pendingBanner: "أرسلت لك الموارد البشرية وصفًا وظيفيًا لتقرأه. وافق عليه أو اطلب تعديلات.",
  pendingBannerNew: (number: number) =>
    `أرسلت لك الموارد البشرية الإصدار ${number} من وصفك الوظيفي. اقرأ ما تغيّر ثم وافق عليه أو اطلب تعديلات.`,
  sentOn: (day: string) => `أُرسل في ${day}`,
  whatChanged: "ما الذي تغيّر",
  compare: "إبراز التغييرات منذ آخر إصدار اطلعت عليه",
  compareLegend: "النص المضاف تحته خط أخضر، والنص المحذوف عليه خط أحمر.",
  noChanges: "النص مطابق لآخر إصدار اطلعت عليه.",
  approve: "موافقة",
  requestChanges: "طلب تعديلات",

  approveTitle: "أنت توافق على هذا الوصف الوظيفي",
  approveBody: (title: string, number: number) =>
    `تؤكد أن «${title}»، الإصدار ${number}، يصف وظيفتك. ستُبلَّغ الموارد البشرية، وتُحفظ لك نسخة PDF.`,
  approveConfirm: "موافقة",
  approving: "جارٍ تسجيل الموافقة…",
  approved: "سُجّلت موافقتك. شكرًا لك.",
  changedSinceOpened:
    "عدّلت الموارد البشرية هذا الوصف الوظيفي بعد أن فتحته. يظهر الآن النص الجديد؛ اقرأه قبل الموافقة.",
  approveFailed: "تعذّر تسجيل الموافقة.",
  cancel: "إلغاء",

  changesTitle: "طلب تعديلات",
  editTitle: "طلب تعديل",
  changesBody: "أخبر الموارد البشرية بما يجب تغييره، وسترسل لك إصدارًا جديدًا.",
  editBody:
    "يبقى وصفك الوظيفي الموافق عليه ساريًا. أخبر الموارد البشرية بما يجب تغييره وسترسل لك إصدارًا جديدًا.",
  comment: "تعليقك",
  commentHint: (min: number, max: number) => `بين ${min} و${max} حرف.`,
  commentCount: (count: number, max: number) => `${count} من ${max} حرف`,
  commentShort: (min: number) => `اكتب ${min} أحرف على الأقل.`,
  commentLong: (max: number) => `بحد أقصى ${max} حرف.`,
  section: "أي قسم (اختياري)",
  anySection: "الوصف الوظيفي كله",
  send: "إرسال إلى الموارد البشرية",
  sending: "جارٍ الإرسال…",
  sentToHr: "أُرسل إلى الموارد البشرية.",
  sendFailed: "تعذّر الإرسال.",

  waitingBanner: (day: string) =>
    `طلبت تعديلات في ${day}. سترسل لك الموارد البشرية إصدارًا جديدًا.`,
  editWaitingBanner: (day: string) =>
    `طلبت تعديلًا في ${day}. يبقى وصفك الوظيفي الموافق عليه ساريًا حتى ترسل الموارد البشرية إصدارًا جديدًا.`,
  yourComment: "تعليقك",

  inForce: "ساري",
  approvedOn: (day: string) => `وافقت عليه في ${day}`,
  version: (number: number) => `الإصدار ${number}`,
  downloadPdf: "تنزيل PDF",
  downloading: "جارٍ تجهيز ملف PDF…",
  downloadFailed: "تعذّر تنزيل ملف PDF.",
  requestEdit: "طلب تعديل",
};
