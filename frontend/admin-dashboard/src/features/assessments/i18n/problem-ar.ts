// Spec 021 part 3: "Report a problem" strings, in Arabic (same keys as English).
import type { ProblemStrings } from "./problem-en";

export const problemAr: ProblemStrings = {
  dir: "rtl",
  lang: "ar",
  open: "الإبلاغ عن مشكلة",
  title: "الإبلاغ عن مشكلة",
  intro: "أخبر الموارد البشرية بما حدث. يستمر المؤقت وتبقى إجاباتك كما هي أثناء الكتابة.",
  type: "ما المشكلة؟",
  chooseType: "اختر نوع المشكلة.",
  types: {
    page_not_loading: "الصفحة لا تفتح",
    cannot_answer: "لا أستطيع الإجابة عن سؤال",
    picture_missing: "صورة لا تظهر",
    timer_wrong: "المؤقت يبدو غير صحيح",
    other: "شيء آخر",
  },
  message: "ماذا حدث؟ (اختياري)",
  messageHint: "مثلًا: أي سؤال، وماذا ظهر على الشاشة.",
  count: (used, max) => `${used} من ${max} حرفًا`,
  attached:
    "نرسل أيضًا رقم السؤال ولغة الصفحة والمتصفح وحجم الشاشة وحالة الاتصال وآخر الأخطاء التي ظهرت في هذه الصفحة. لا نرسل إجاباتك أبدًا.",
  send: "إرسال البلاغ",
  sending: "جارٍ الإرسال…",
  cancel: "إلغاء",
  sent: "أُرسل البلاغ. ستتابعه الموارد البشرية. يمكنك المتابعة.",
  failed: "لم يُرسل البلاغ. تحقق من الاتصال وحاول مرة أخرى.",
  tooMany: "بلاغات كثيرة خلال دقيقة. انتظر قليلًا ثم حاول مرة أخرى.",
  close: "إغلاق",
};
