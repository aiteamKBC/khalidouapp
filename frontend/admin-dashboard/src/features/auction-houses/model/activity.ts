/** Turns a recorded action into a sentence. An action this list does not know still reads as plain words. */
import type { Column, Meaning, Name, TaskDetail } from "./types.ts";
import { MEANING_NAMES } from "./work.ts";

type Details = Record<string, unknown>;
const text = (details: Details, ...keys: string[]) => {
  for (const key of keys) {
    const value = details[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
};
const about = (name: Name, value: string | null): Name =>
  value ? { en: `${name.en}: ${value}`, ar: `${name.ar}: ${value}` } : name;

const either = (name: Name): Name => ({ en: name.en || name.ar, ar: name.ar || name.en });
/** A place is a column id, a meaning or an old stage. Anything else is a code nobody should read. */
function place(value: string | null, columns: Column[]): Name | null {
  if (!value) return null;
  const column = columns.find((one) => one.id === value);
  if (column) return either(column.name);
  return value in MEANING_NAMES ? MEANING_NAMES[value as Meaning] : null;
}

const PLAIN: Record<string, Name> = {
  task_created: { en: "Created the task", ar: "إنشاء المهمة" },
  task_updated: { en: "Changed the task's details", ar: "تعديل تفاصيل المهمة" },
  task_assigned: { en: "Gave the task to someone", ar: "إسناد المهمة" },
  assigned: { en: "Gave the task to someone", ar: "إسناد المهمة" },
  task_reassigned: { en: "Gave the task to someone else", ar: "إسناد المهمة إلى شخص آخر" },
  reassigned: { en: "Gave the task to someone else", ar: "إسناد المهمة إلى شخص آخر" },
  auction_awarded: { en: "Awarded the task", ar: "ترسية المهمة" },
  auction_assigned_directly: { en: "Gave the task without an auction", ar: "إسناد المهمة دون مزاد" },
  comment_added: { en: "Added a comment", ar: "إضافة تعليق" },
  completed: { en: "Finished the task", ar: "إكمال المهمة" },
  archived: { en: "Archived the task", ar: "أرشفة المهمة" },
  task_archived: { en: "Archived the task", ar: "أرشفة المهمة" },
  deleted: { en: "Archived the task", ar: "أرشفة المهمة" },
};
const NAMED: Record<string, { name: Name; keys: string[] }> = {
  checklist_item_added: { name: { en: "Added to the checklist", ar: "إضافة إلى قائمة الخطوات" }, keys: ["item", "title"] },
  checklist_item_deleted: { name: { en: "Removed from the checklist", ar: "حذف من قائمة الخطوات" }, keys: ["item", "title"] },
  checklist_item_removed: { name: { en: "Removed from the checklist", ar: "حذف من قائمة الخطوات" }, keys: ["item", "title"] },
  attachment_added: { name: { en: "Added a file", ar: "إضافة ملف" }, keys: ["file_name"] },
  dependency_added: { name: { en: "Made this task wait for another", ar: "ربط المهمة بمهمة تسبقها" }, keys: ["title", "task"] },
  dependency_removed: { name: { en: "This task no longer waits for another", ar: "إلغاء الربط بمهمة تسبقها" }, keys: ["title", "task"] },
  blocked: { name: { en: "Marked the task as blocked", ar: "تحديد المهمة كمتوقفة" }, keys: ["reason"] },
  task_blocked: { name: { en: "Marked the task as blocked", ar: "تحديد المهمة كمتوقفة" }, keys: ["reason"] },
  unblocked: { name: { en: "Removed the block", ar: "إزالة سبب التوقف" }, keys: ["note"] },
  task_unblocked: { name: { en: "Removed the block", ar: "إزالة سبب التوقف" }, keys: ["note"] },
};
const MOVES = new Set(["stage_changed", "task_moved", "moved", "column_changed"]);
const CHECKLIST = new Set(["checklist_item_completed", "checklist_item_changed", "checklist_item_updated"]);

function checklistChange(details: Details): Name {
  const item = text(details, "item", "title");
  if (typeof details.completed === "boolean")
    return details.completed
      ? about({ en: "Ticked", ar: "إتمام خطوة" }, item)
      : about({ en: "Unticked", ar: "إلغاء إتمام خطوة" }, item);
  if (typeof details.title === "string") return about({ en: "Renamed a checklist item", ar: "إعادة تسمية خطوة" }, text(details, "title"));
  if (typeof details.position === "number") return about({ en: "Reordered the checklist", ar: "إعادة ترتيب الخطوات" }, item);
  return about({ en: "Changed the checklist", ar: "تعديل قائمة الخطوات" }, item);
}

export function activitySentence(entry: TaskDetail["activity"][number], columns: Column[] = []): Name {
  const details = entry.details ?? {};
  if (CHECKLIST.has(entry.action)) return checklistChange(details);
  if (MOVES.has(entry.action)) {
    const to = place(text(details, "to_column", "to_column_id", "column_id", "to", "to_stage", "stage"), columns);
    return to ? { en: `Moved to ${to.en}`, ar: `نقل إلى ${to.ar}` } : { en: "Moved the card", ar: "نقل البطاقة" };
  }
  const named = NAMED[entry.action];
  if (named) return about(named.name, text(details, ...named.keys));
  return PLAIN[entry.action] ?? { en: "Updated the task", ar: "تحديث المهمة" };
}
