/** Routine tasks: how versions are measured, named and compared. Finished versions only count in an average. */
import type {
  Meaning,
  Name,
  Routine,
  RoutineTotals,
  RoutineVersion,
  TaskDetail,
  VersionChange,
} from "./types";
import { PRIORITY_NAMES } from "./work.ts";

const say = (en: string, ar: string): Name => ({ en, ar });
const round = (n: number) => Math.round(n * 100) / 100;

/* ---------- what a pennant can be as long as ---------- */

export type Measure = "points" | "unit_points" | "bids" | "days" | "hours";
export const MEASURES: Record<Measure, Name> = {
  points: say("Points", "النقاط"),
  unit_points: say("Points each", "نقاط الوحدة"),
  bids: say("Bids", "العروض"),
  days: say("Days to finish", "أيام الإنجاز"),
  hours: say("Hours tracked", "الساعات المسجلة"),
};
type Kinds = { versions: Pick<RoutineVersion, "kind">[] };
export const isBulk = (routine: Kinds): boolean =>
  routine.versions.some((one) => one.kind === "bulk");
/** Versions of different sizes compare by the unit, so that measure exists only when something is counted. */
export const measuresOf = (routine: Kinds): Measure[] =>
  (Object.keys(MEASURES) as Measure[]).filter((one) => one !== "unit_points" || isBulk(routine));

export const isFinished = (version: Pick<RoutineVersion, "state">): boolean =>
  version.state === "done";
export const hoursOf = (seconds: number): number => round(seconds / 3600);
/** Null while it is not known, does not apply or is hidden from this reader. Never 0 instead. */
export function valueOf(version: RoutineVersion, measure: Measure): number | null {
  if (measure === "bids") return version.bids;
  if (!isFinished(version)) return null;
  return measure === "hours" ? hoursOf(version.tracked_seconds) : version[measure];
}
export function averageOf(totals: RoutineTotals, measure: Measure): number | null {
  if (!totals.finished) return null;
  if (measure === "hours") return round(totals.tracked_seconds / totals.finished / 3600);
  return {
    points: totals.average_points,
    unit_points: totals.average_unit_points,
    bids: totals.average_bids,
    days: totals.average_days,
  }[measure];
}
export const eachVersion = (sum: number, totals: RoutineTotals): number | null =>
  totals.finished ? round(sum / totals.finished) : null;
/** Whether this reader may not see some of these points: they may still bid on related work. */
export const hidesPoints = (routine: Pick<Routine, "versions">): boolean =>
  routine.versions.some((one) => one.points_hidden);
const PRICES: Measure[] = ["points", "unit_points"];
export const isHidden = (version: RoutineVersion, measure: Measure): boolean =>
  version.points_hidden && PRICES.includes(measure);

/** Which measure a routine opens on: its price, or the days while the price is hidden. */
export const firstMeasure = (routine: Pick<Routine, "versions">): Measure =>
  hidesPoints(routine) ? "days" : isBulk(routine) ? "unit_points" : "points";
/** How long each pennant hangs, from 0 to 1. The average hangs from the same seam, so it takes part in the scale. */
export function scaleOf(
  routine: Pick<Routine, "versions" | "totals">,
  measure: Measure,
): (value: number) => number {
  const top = Math.max(
    0,
    averageOf(routine.totals, measure) ?? 0,
    ...routine.versions.filter(isFinished).map((one) => valueOf(one, measure) ?? 0),
  );
  return (value) => (top > 0 ? value / top : 0);
}

/** The version to open on: the last finished one, else the newest. */
export const opensOn = (versions: RoutineVersion[]): number =>
  (versions.filter(isFinished).at(-1) ?? versions.at(-1))?.number ?? 1;

export const VERSION_STATES: Record<Meaning | "closed", Name> = {
  auction: say("In auction", "في المزاد"),
  held: say("Given out", "مُسندة"),
  working: say("Being worked on", "قيد التنفيذ"),
  submitted: say("Handed in", "مُسلَّمة"),
  review: say("In review", "قيد المراجعة"),
  done: say("Accepted", "مقبولة"),
  closed: say("Closed without work", "أُغلقت دون عمل"),
};

/* ---------- what is different between two versions ---------- */

/** A value on its way to the screen, which knows the reader's language and how to write a date. */
export type Shown =
  | null
  | { as: "changed" }
  | { as: "text"; text: string }
  | { as: "name"; name: Name }
  | { as: "number" | "days" | "hours"; n: number }
  | { as: "date"; day: string };
export type Difference = { key: string; name: Name; from: Shown; to: Shown };

export const KIND_NAMES: Record<string, Name> = {
  single: say("One task", "مهمة واحدة"),
  bulk: say("Many of the same", "كمية من الشيء نفسه"),
  split: say("Split into parts", "مقسّمة إلى أجزاء"),
};
export const AUDIENCE_NAMES: Record<string, Name> = {
  house: say("Everyone in the house", "كل أعضاء الدار"),
  teams: say("Chosen teams", "فرق محددة"),
  people: say("Chosen people", "أشخاص محددون"),
};
export const YES = say("Yes", "نعم"),
  NO = say("No", "لا");

export const CHANGE_NAMES: Record<VersionChange["field"], Name> = {
  title: say("Title", "العنوان"),
  description: say("Description", "الوصف"),
  kind: say("Kind of task", "نوع المهمة"),
  units: say("Quantity", "الكمية"),
  unit: say("What is counted", "الوحدة"),
  parts: say("Parts", "الأجزاء"),
  min_points: say("Minimum points", "الحد الأدنى للنقاط"),
  max_points: say("Maximum points", "الحد الأقصى للنقاط"),
  days: say("Days to deliver", "أيام التنفيذ"),
  length_hours: say("Auction length", "مدة المزاد"),
  negotiable: say("Another date may be proposed", "إمكانية اقتراح موعد آخر"),
  audience: say("Who may bid", "من يحق له التقديم"),
  priority: say("Priority", "الأولوية"),
  metrics: say("Metrics", "المقاييس"),
};
export const shownText = (value: string | null | undefined): Shown =>
  value?.trim() ? { as: "text", text: value.trim() } : null;
const named = (names: Record<string, Name>, value: unknown): Shown =>
  Object.hasOwn(names, String(value))
    ? { as: "name", name: names[String(value)]! }
    : shownText(value === null ? null : String(value));

function shown(field: VersionChange["field"], value: VersionChange["from"]): Shown {
  if (value === null) return null;
  if (typeof value === "boolean") return { as: "name", name: value ? YES : NO };
  if (field === "days" && typeof value === "number") return { as: "days", n: value };
  if (field === "length_hours" && typeof value === "number") return { as: "hours", n: value };
  if (typeof value === "number") return { as: "number", n: value };
  if (field === "kind") return named(KIND_NAMES, value);
  if (field === "audience") return named(AUDIENCE_NAMES, value);
  if (field === "priority") return named(PRIORITY_NAMES, value);
  return shownText(value);
}
/** One row of "what changed". A long text, or one that reads the same on both sides, only says that it changed. */
export function changeRow({ field, from, to }: VersionChange): Difference {
  const row = { key: field, name: CHANGE_NAMES[field] ?? say(field, field) };
  const same = from === to || field === "description";
  return same
    ? { ...row, from: null, to: { as: "changed" } }
    : { ...row, from: shown(field, from), to: shown(field, to) };
}

/* ---------- the name ---------- */

export const NAME_MOST = 120;
/** The name as it is sent. An empty one follows the task's title, in the language it is written in. */
export function routineName(name: Name, title: string): Name {
  const typed = { en: name.en.trim(), ar: name.ar.trim() };
  if (typed.en || typed.ar) return typed;
  return /[\u0600-\u06ff]/.test(title)
    ? { en: "", ar: title.trim() }
    : { en: title.trim(), ar: "" };
}
/** Null when it is fine. `title` missing: the name itself has to be typed. */
export function nameProblem(name: Name, title = ""): Name | null {
  const { en, ar } = routineName(name, title);
  if (!en && !ar)
    return say("Write a name in English or Arabic.", "اكتب اسمًا بالعربية أو الإنجليزية.");
  if (Math.max(en.length, ar.length) <= NAME_MOST) return null;
  return name.en.trim() || name.ar.trim()
    ? say(`Keep the name under ${NAME_MOST} letters.`, `اجعل الاسم أقل من ${NAME_MOST} حرفًا.`)
    : say(
        `The task's title is too long for a name. Write one of up to ${NAME_MOST} letters.`,
        `عنوان المهمة أطول من أن يكون اسمًا. اكتب اسمًا حتى ${NAME_MOST} حرفًا.`,
      );
}

/* ---------- archiving ---------- */

export type Closes = NonNullable<TaskDetail["archive_closes"]>;
const whole = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);
/** What the server says archiving would close, from its refusal. Null when it says nothing usable. */
export function closesIn(details: Record<string, unknown> | undefined): Closes | null {
  if (!details) return null;
  const waiting = (Array.isArray(details.waiting) ? details.waiting : []).flatMap(
    (one: { id?: unknown; title?: unknown } | null) =>
      typeof one?.id === "string" && typeof one.title === "string"
        ? [{ id: one.id, title: one.title }]
        : [],
  );
  const closes = { units: whole(details.units) || null, parts: whole(details.parts), waiting };
  return closes.units || closes.parts || waiting.length ? closes : null;
}
export const sameCloses = (a: Closes | null, b: Closes | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
