import type { Meaning } from "./catalogue";
import type { HouseId } from "./data";
import type { Text } from "./i18n";
import type { Name } from "./kit";

// Synthetic sample data only.
const T = (en: string, ar: string): Text => ({ en, ar });
export type Version = {
  n: number; state: Meaning; /** Days since it was published. */ ago: number;
  /** Agreed points and any bonus, as posted. */ points: number; each?: number; bids: number; days: number; hours: number; late: number; back: number; tickets: number; who: string[];
  changes: { name: Text; from: Text; to: Text }[];
};
export type Copy = { title: Text; detail: Text; min: number; max: number; days: number; hours: string; scores: number[]; files: string[]; units?: number; unit?: Text; least?: number; most?: number };
export type Routine = { id: string; house: HouseId; name: Name; unit?: Text; stopped?: boolean; versions: Version[]; last: Copy };
const V = (n: number, ago: number, points: number, bids: number, days: number, hours: number, who: string[], more: Partial<Version> = {}): Version =>
  ({ n, ago, points, bids, days, hours, who, state: "done", late: 0, back: 0, tickets: 0, changes: [], ...more });
const change = (name: Text, from: string, to: string, arFrom = from, arTo = to) => ({ name, from: T(from, arFrom), to: T(to, arTo) });
const MAX = T("Highest points", "الحد الأقصى"), LENGTH = T("Auction length", "مدة المزاد"), DUE = T("Days to deliver", "أيام التنفيذ"), COUNT = T("Quantity", "الكمية");

export const ROUTINES: Routine[] = [
  { id: "news", house: "studio", name: { en: "Weekly newsletter", ar: "النشرة الأسبوعية" },
    versions: [
      V(1, 41, 58, 2, 6, 9.5, ["lina"], { late: 2, back: 1, tickets: 3 }),
      V(2, 34, 52, 3, 5, 8, ["nour"], { tickets: 1, changes: [change(DUE, "4", "5")] }),
      V(3, 27, 47.5, 4, 5, 7.5, ["yusuf", "lina"], { back: 1, tickets: 2 }),
      V(4, 20, 44, 5, 4, 6, ["nour"], { changes: [change(MAX, "70", "60"), change(LENGTH, "48 hours", "24 hours", "48 ساعة", "24 ساعة")] }),
      V(5, 13, 46, 5, 6, 7, ["salma"], { late: 1, tickets: 1 }),
      V(6, 0, 0, 3, 0, 0, [], { state: "auction" }),
    ],
    last: { title: T("Weekly newsletter", "النشرة الأسبوعية"), detail: T("Layout, two illustrations and the send test. The text arrives on Sunday morning.", "التصميم ورسمان واختبار الإرسال. يصل النص صباح الأحد."), min: 30, max: 60, days: 5, hours: "24", scores: [4, 7, 6, 2], files: ["newsletter-template.fig"] } },
  { id: "photos", house: "studio", name: { en: "Monthly event photos", ar: "صور الفعاليات الشهرية" }, unit: T("photos", "صورة"),
    versions: [
      V(1, 96, 90, 3, 11, 31, ["lina", "ziad"], { each: 0.18, late: 1, tickets: 2 }),
      V(2, 65, 96, 5, 9, 29, ["lina", "salma", "ziad"], { each: 0.16, changes: [change(COUNT, "500 photos", "600 photos", "500 صورة", "600 صورة")] }),
      V(3, 36, 78.4, 6, 8, 24.5, ["salma", "yusuf"], { each: 0.14, back: 1, changes: [change(COUNT, "600 photos", "560 photos", "600 صورة", "560 صورة")] }),
      V(4, 12, 84, 6, 7, 22, ["salma", "lina"], { each: 0.14, tickets: 1, changes: [change(COUNT, "560 photos", "600 photos", "560 صورة", "600 صورة")] }),
    ],
    last: { title: T("Retouch this month's event photos", "تنقيح صور فعاليات هذا الشهر"), detail: T("Straighten, correct the colour and remove dust.", "ضبط الميل وتصحيح الألوان وإزالة الشوائب."), min: 0.1, max: 0.25, days: 9, hours: "48", scores: [3, 5, 4, 1], files: [], units: 600, unit: T("photos", "صورة"), least: 50, most: 400 } },
  { id: "report", house: "studio", name: { en: "Monthly support report", ar: "تقرير الدعم الشهري" },
    versions: [V(1, 9, 38, 2, 6, 11, ["rami"])],
    last: { title: T("Monthly support report", "تقرير الدعم الشهري"), detail: T("What learners asked about most, and what changed since last month.", "أكثر ما سأل عنه المتعلمون وما تغيّر عن الشهر الماضي."), min: 25, max: 50, days: 6, hours: "24", scores: [5, 4, 2, 8], files: [] } },
];
