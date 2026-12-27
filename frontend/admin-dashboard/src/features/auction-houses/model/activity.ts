/** Turns a recorded action into a sentence. An action this list does not know still reads as plain words.
 *  The actions and their details are the ones `auction_tasks` and `auction_task_parts` record. */
import type { Meaning, Name, TaskDetail } from "./types.ts";
import { MEANING_NAMES } from "./work.ts";

type Details = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const about = (en: string, ar: string, value?: unknown): Name => {
  const extra = text(value);
  return extra ? { en: `${en}: ${extra}`, ar: `${ar}: ${extra}` } : { en, ar };
};
const forPoints = (details: Details): Name =>
  typeof details.points === "number"
    ? { en: ` for ${details.points} points`, ar: ` مقابل ${details.points} نقطة` }
    : { en: "", ar: "" };

const FIELDS: Record<string, Name> = {
  title: { en: "title", ar: "العنوان" },
  description: { en: "description", ar: "الوصف" },
  metrics: { en: "metrics", ar: "المقاييس" },
  start_date: { en: "start date", ar: "تاريخ البدء" },
  deadline: { en: "deadline", ar: "موعد التسليم" },
  priority: { en: "priority", ar: "الأولوية" },
  labels: { en: "labels", ar: "التصنيفات" },
  estimated_minutes: { en: "estimate", ar: "التقدير" },
};
const CHECKLIST: Record<string, Name> = {
  ticked: { en: "Ticked", ar: "إتمام خطوة" },
  unticked: { en: "Unticked", ar: "إلغاء إتمام خطوة" },
  renamed: { en: "Renamed a checklist item", ar: "إعادة تسمية خطوة" },
  reordered: { en: "Reordered the checklist", ar: "إعادة ترتيب الخطوات" },
};

const SENTENCES: Record<string, (details: Details) => Name> = {
  created: () => about("Created the task", "إنشاء المهمة"),
  assigned: (details) => {
    const who = text(details.employee), points = forPoints(details);
    return {
      en: `Gave the task ${who ? `to ${who}` : "to its holder"}${points.en}`,
      ar: `إسناد المهمة${who ? ` إلى ${who}` : ""}${points.ar}`,
    };
  },
  points_changed: (details) =>
    typeof details.points === "number"
      ? { en: `Changed the agreed points to ${details.points}`, ar: `تعديل النقاط المتفق عليها إلى ${details.points}` }
      : about("Changed the agreed points", "تعديل النقاط المتفق عليها"),
  updated: (details) => {
    const fields = Array.isArray(details.fields) ? details.fields.flatMap((key) => FIELDS[String(key)] ?? []) : [];
    return fields.length
      ? { en: `Changed: ${fields.map((one) => one.en).join(", ")}`, ar: `تعديل: ${fields.map((one) => one.ar).join("، ")}` }
      : about("Changed the task's details", "تعديل تفاصيل المهمة");
  },
  moved: (details) => {
    const to = text(details.to);
    const place = to && to in MEANING_NAMES ? MEANING_NAMES[to as Meaning] : null;
    return place ? { en: `Moved to ${place.en}`, ar: `نقل إلى ${place.ar}` } : about("Moved the card", "نقل البطاقة");
  },
  checklist_added: (details) => about("Added to the checklist", "إضافة إلى قائمة الخطوات", details.title),
  checklist_changed: (details) => {
    const change = CHECKLIST[String(details.change)];
    return change ? about(change.en, change.ar, details.title) : about("Changed the checklist", "تعديل قائمة الخطوات");
  },
  checklist_removed: (details) => about("Removed from the checklist", "حذف من قائمة الخطوات", details.title),
  comment_added: () => about("Added a comment", "إضافة تعليق"),
  attachment_added: (details) => about("Added a file", "إضافة ملف", details.file_name),
  blocked: (details) => about("Marked the task as blocked", "تحديد المهمة كمتوقفة", details.reason),
  unblocked: (details) => about("Removed the block", "إزالة سبب التوقف", details.note),
  dependency_added: () => about("Made this task wait for another", "ربط المهمة بمهمة تسبقها"),
  dependency_removed: () => about("This task no longer waits for another", "إلغاء الربط بمهمة تسبقها"),
  // The rounds of an auction. Only managers receive these entries, and none of them describes a losing bid.
  published: () => about("Published the task for bids", "طرح المهمة في مزاد"),
  auction_closed: () => about("The auction closed", "إغلاق المزاد"),
  auction_extended: () => about("Gave the auction more time", "تمديد المزاد"),
  auction_cancelled: (details) => about("Cancelled the auction", "إلغاء المزاد", details.reason),
  awarded: (details) => {
    const who = text(details.employee), points = forPoints(details);
    return {
      en: `Awarded the task${who ? ` to ${who}` : ""}${points.en}`,
      ar: `ترسية المهمة${who ? ` على ${who}` : ""}${points.ar}`,
    };
  },
  archived: (details) => about("Archived the task", "أرشفة المهمة", details.reason),
};

export function activitySentence(entry: TaskDetail["activity"][number]): Name {
  const known = Object.hasOwn(SENTENCES, entry.action) ? SENTENCES[entry.action] : undefined;
  return known ? known(entry.details ?? {}) : about("Updated the task", "تحديث المهمة");
}
