/** Turns a recorded action into a sentence. An action this list does not know still reads as plain words.
 *  The actions and their details are the ones `auction_tasks` and `auction_task_parts` record. */
import type { Meaning, Name, TaskDetail } from "./types.ts";
import { MEANING_NAMES } from "./work.ts";

type Details = Record<string, unknown>;
const say = (en: string, ar: string): Name => ({ en, ar });
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const about = (en: string, ar: string, value?: unknown): Name => {
  const extra = text(value);
  return extra ? { en: `${en}: ${extra}`, ar: `${ar}: ${extra}` } : { en, ar };
};
const forPoints = (details: Details): Name =>
  typeof details.points === "number"
    ? { en: ` for ${details.points} points`, ar: ` مقابل ${details.points} نقطة` }
    : { en: "", ar: "" };

const ticket = (en: string, ar: string, details: Details): Name => {
  const number = typeof details.number === "number" ? ` ${details.number}` : "";
  return about(`${en} ticket${number}`, `${ar} التذكرة${number}`, details.title);
};
const share = (en: string, ar: string, to: string, arTo: string, details: Details): Name => {
  const who = text(details.employee) ?? text(details.person) ?? text(details.helper);
  const size =
    typeof details.percent === "number" && details.percent > 0 ? `${details.percent}%` : null;
  const arWho = who ? (arTo === "لـ" ? ` لـ ${who}` : arTo ? ` ${arTo} ${who}` : ` ${who}`) : "";
  const why = text(details.reason);
  const end = `${size ? `: ${size}` : ""}${why ? `${size ? ". " : ": "}${why}` : ""}`;
  return { en: `${en}${who ? ` ${to} ${who}` : ""}${end}`, ar: `${ar}${arWho}${end}` };
};

/** "Awarded 600 units to 3 people". A part is recorded by its title, or several by their number. */
const pieces = (en: string, ar: string, details: Details): Name => {
  const { units, parts, people, lots } = details;
  const part = text(details.part);
  const what =
    typeof units === "number"
      ? say(` ${units.toLocaleString("en-GB")} units`, ` ${units.toLocaleString("en-GB")} وحدة`)
      : typeof parts === "number"
        ? say(` ${parts} ${parts === 1 ? "part" : "parts"}`, `: عدد الأجزاء ${parts}`)
        : part
          ? say(` ${part}`, ` ${part}`)
          : say(" the rest", " المتبقي");
  const who =
    typeof people === "number"
      ? say(` to ${people} ${people === 1 ? "person" : "people"}`, `، عدد الأشخاص ${people}`)
      : say("", "");
  const cut =
    typeof lots === "number" && lots > 1
      ? say(`, in ${lots} lots`, `، عدد الحصص ${lots}`)
      : say("", "");
  return say(`${en}${what.en}${who.en}${cut.en}`, `${ar}${what.ar}${who.ar}${cut.ar}`);
};

const FIELDS: Record<string, Name> = {
  title: { en: "title", ar: "العنوان" },
  description: { en: "description", ar: "الوصف" },
  metrics: { en: "metrics", ar: "المقاييس" },
  start_date: { en: "start date", ar: "تاريخ البدء" },
  deadline_time: { en: "delivery time", ar: "ساعة التسليم" },
  deadline: { en: "deadline", ar: "موعد التسليم" },
  priority: { en: "priority", ar: "الأولوية" },
  labels: { en: "labels", ar: "التصنيفات" },
  estimated_minutes: { en: "estimate", ar: "التقدير" },
  rules: { en: "rules", ar: "القواعد" },
};
const CHECKLIST: Record<string, Name> = {
  ticked: { en: "Ticked", ar: "إتمام خطوة" },
  unticked: { en: "Unticked", ar: "إلغاء إتمام خطوة" },
  renamed: { en: "Renamed a checklist item", ar: "إعادة تسمية خطوة" },
  reordered: { en: "Reordered the checklist", ar: "إعادة ترتيب الخطوات" },
};

const SENTENCES: Record<string, (details: Details) => Name> = {
  created: ({ version }) =>
    typeof version === "number"
      ? say(
          `Created version ${version} of a routine task`,
          `إنشاء النسخة ${version} من مهمة متكررة`,
        )
      : about("Created the task", "إنشاء المهمة"),
  routine_made: (details) =>
    about("Made this a routine task", "جعلها مهمة متكررة", details.routine),
  assigned: (details) => {
    const who = text(details.employee),
      points = forPoints(details);
    return {
      en: `Gave the task ${who ? `to ${who}` : "to its holder"}${points.en}`,
      ar: `إسناد المهمة${who ? ` إلى ${who}` : ""}${points.ar}`,
    };
  },
  points_changed: (details) =>
    typeof details.points === "number"
      ? {
          en: `Changed the agreed points to ${details.points}`,
          ar: `تعديل النقاط المتفق عليها إلى ${details.points}`,
        }
      : about("Changed the agreed points", "تعديل النقاط المتفق عليها"),
  updated: (details) => {
    if (details.previous_due || details.due) {
      const diff = String(details.previous_due ?? "—") + " → " + String(details.due ?? "—");
      const reason = text(details.reason);
      return {
        en: "Deadline " + diff + (reason ? " · " + reason : ""),
        ar: "موعد التسليم " + diff + (reason ? " · " + reason : ""),
      };
    }
    const fields = Array.isArray(details.fields)
      ? details.fields.flatMap((key) => FIELDS[String(key)] ?? [])
      : [];
    const why = text(details.reason);
    if (fields.length && why)
      return {
        en: `Changed: ${fields.map((one) => one.en).join(", ")}. Reason: ${why}`,
        ar: `تعديل: ${fields.map((one) => one.ar).join("، ")}. السبب: ${why}`,
      };
    return fields.length
      ? {
          en: `Changed: ${fields.map((one) => one.en).join(", ")}`,
          ar: `تعديل: ${fields.map((one) => one.ar).join("، ")}`,
        }
      : about("Changed the task's details", "تعديل تفاصيل المهمة");
  },
  moved: (details) => {
    const to = text(details.to);
    const place = to && to in MEANING_NAMES ? MEANING_NAMES[to as Meaning] : null;
    return place
      ? { en: `Moved to ${place.en}`, ar: `نقل إلى ${place.ar}` }
      : about("Moved the card", "نقل البطاقة");
  },
  checklist_added: (details) =>
    about("Added to the checklist", "إضافة إلى قائمة الخطوات", details.title),
  checklist_changed: (details) => {
    const change = CHECKLIST[String(details.change)];
    return change
      ? about(change.en, change.ar, details.title)
      : about("Changed the checklist", "تعديل قائمة الخطوات");
  },
  checklist_removed: (details) =>
    about("Removed from the checklist", "حذف من قائمة الخطوات", details.title),
  extension_requested: () => about("Requested more time", "طلب تمديد الموعد"),
  extension_approved: () => about("Approved the extension", "قبول التمديد"),
  extension_declined: () => about("Declined the extension", "رفض التمديد"),
  comment_edited: () => about("Edited a comment", "تعديل تعليق"),
  comment_added: () => about("Added a comment", "إضافة تعليق"),
  attachment_added: (details) => about("Added a file", "إضافة ملف", details.file_name),
  blocked: (details) => about("Marked the task as blocked", "تحديد المهمة كمتوقفة", details.reason),
  unblocked: (details) => about("Removed the block", "إزالة سبب التوقف", details.note),
  dependency_added: () => about("Made this task wait for another", "ربط المهمة بمهمة تسبقها"),
  dependency_removed: () =>
    about("This task no longer waits for another", "إلغاء الربط بمهمة تسبقها"),
  // The rounds of an auction. Only managers receive these entries, and none of them describes a losing bid.
  published: () => about("Published the task for bids", "طرح المهمة في مزاد"),
  auction_closed: () => about("The auction closed", "إغلاق المزاد"),
  auction_extended: () => about("Gave the auction more time", "تمديد المزاد"),
  auction_cancelled: (details) => about("Cancelled the auction", "إلغاء المزاد", details.reason),
  awarded: (details) => {
    const who = text(details.employee),
      points = forPoints(details);
    return {
      en: `Awarded the task${who ? ` to ${who}` : ""}${points.en}`,
      ar: `ترسية المهمة${who ? ` على ${who}` : ""}${points.ar}`,
    };
  },
  // Bulk and split tasks. The bids' points are in none of these.
  units_awarded: (details) => pieces("Awarded", "ترسية", details),
  parts_awarded: (details) => pieces("Awarded", "ترسية", details),
  rest_relisted: (details) => pieces("Put back in auction:", "إعادة إلى المزاد:", details),
  rest_assigned: (details) => pieces("Assigned from what was left:", "إسناد من المتبقي:", details),
  rest_dropped: (details) => pieces("Closed as not needed:", "إغلاق ما لم يعد مطلوبًا:", details),
  // From here on: handing in, accepting, tickets and shares. A ticket's text is never recorded, only its title.
  handed_in: ({ revision }) =>
    typeof revision === "number" && revision > 1
      ? {
          en: `Handed in the work again, version ${revision}`,
          ar: `تسليم العمل من جديد، النسخة ${revision}`,
        }
      : about("Handed in the work", "تسليم العمل"),
  step_accepted: () =>
    about("Accepted the work and passed it on", "قبول العمل وتمريره إلى الخطوة التالية"),
  step_skipped: (details) => {
    const who = text(details.person) ?? text(details.employee) ?? text(details.name);
    return about(
      who ? `Skipped the turn of ${who}` : "Skipped a step of the acceptance",
      who ? `تخطي دور ${who}` : "تخطي إحدى خطوات القبول",
      details.reason,
    );
  },
  ticket_opened: (details) => ticket("Opened", "فتح", details),
  ticket_fixed: (details) => ticket("Fixed", "إصلاح", details),
  ticket_reopened: (details) => ticket("Reopened", "إعادة فتح", details),
  ticket_closed: (details) => ticket("Closed", "إغلاق", details),
  accepted: ({ total, bonus_percent }) => {
    const points = typeof total === "number" ? total.toLocaleString("en-GB") : null;
    if (points === null)
      return about("Accepted the work and posted the points", "قبول العمل وتسجيل النقاط");
    const bonus = typeof bonus_percent === "number" && bonus_percent > 0 ? bonus_percent : null;
    return {
      en: `Accepted the work and posted ${points} points${bonus ? `, with a ${bonus}% bonus` : ""}`,
      ar: `قبول العمل وتسجيل ${points} نقطة${bonus ? `، شاملة مكافأة ${bonus}%` : ""}`,
    };
  },
  shares_changed: (details) => {
    const parts = (Array.isArray(details.shares) ? details.shares : []).flatMap(
      (one: Details | null) => {
        const who = text(one?.employee);
        return who && typeof one?.percent === "number" ? [`${who} ${one.percent}%`] : [];
      },
    );
    const list = Array.isArray(details.shares) && details.shares.length === 0;
    const en = list
      ? "Ended every helper's share"
      : `Changed the shares${parts.length ? ` to ${parts.join(", ")}` : ""}`;
    const ar = list
      ? "إنهاء حصص كل المساعدين"
      : `تعديل الحصص${parts.length ? ` إلى ${parts.join("، ")}` : ""}`;
    return about(en, ar, details.reason);
  },
  share_offered: (details) => share("Offered a share", "عرض حصة", "to", "على", details),
  share_accepted: (details) => share("Accepted a share", "قبول حصة", "for", "لـ", details),
  share_declined: (details) => share("Declined a share", "رفض حصة", "for", "لـ", details),
  share_taken_back: (details) => share("Took back the offer", "سحب عرض الحصة", "to", "من", details),
  share_approved: (details) => share("Approved the share", "الموافقة على حصة", "of", "", details),
  share_refused: (details) => share("Refused the share", "عدم الموافقة على حصة", "of", "", details),
  bids_read: () =>
    about(
      "Read the bids, and can no longer bid on this task",
      "الاطلاع على العروض مع فقدان حق التقديم على هذه المهمة",
    ),
  work_failed: (details) => {
    const who = text(details.employee),
      why = text(details.reason);
    return about(
      who ? `Took the work back from ${who}` : "Took the work back",
      who ? `استرجاع العمل من ${who}` : "استرجاع العمل",
      why,
    );
  },
  // Work somebody asked for, before it became a task.
  requested: () => about("Asked to do this task", "طلب تنفيذ هذه المهمة"),
  request_withdrawn: () => about("Took the request back", "سحب الطلب"),
  request_offered: (details) => {
    const points = forPoints(details);
    return about(
      `Answered the request${points.en}, and waits for a yes`,
      `الرد على الطلب${points.ar} بانتظار الموافقة`,
    );
  },
  request_accepted: () => about("Accepted the manager's terms", "قبول شروط المدير"),
  request_refused: (details) =>
    about("Said no to the manager's terms", "رفض شروط المدير", details.reason),
  request_agreed: (details) => {
    const points = forPoints(details);
    return about(`Agreed to the request${points.en}`, `الموافقة على الطلب${points.ar}`);
  },
  request_declined: (details) => about("Declined the request", "رفض الطلب", details.reason),
  archived: (details) => about("Archived the task", "أرشفة المهمة", details.reason),
};

export function activitySentence(entry: TaskDetail["activity"][number]): Name {
  const known = Object.hasOwn(SENTENCES, entry.action) ? SENTENCES[entry.action] : undefined;
  return known ? known(entry.details ?? {}) : about("Updated the task", "تحديث المهمة");
}
