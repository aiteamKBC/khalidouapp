/** Rules the board and "My work" follow. The server decides; these only say it early and in words. */
import type {
  Card,
  Column,
  HouseBadge,
  Meaning,
  Name,
  OwnVersion,
  Priority,
  TaskDetail,
} from "./types.ts";

/** The person doing the work moves a card only between these (backend domain/auction_houses/board.py). */
export const OWN_MOVES: readonly Meaning[] = ["held", "working"];
export const isOwnMove = (meaning: Meaning) => OWN_MOVES.includes(meaning);

const REFUSED: Record<
  "auction" | "submitted" | "review" | "done" | "blocked" | "owner" | "left",
  Name
> = {
  auction: {
    en: "Work goes back to the auction from inside the task, so the reason is recorded.",
    ar: "تعود المهمة إلى المزاد من داخلها حتى يُسجَّل السبب.",
  },
  submitted: {
    en: "Work is handed in from the task by the person doing it, not by dragging the card.",
    ar: "يُسلَّم العمل من داخل المهمة بواسطة من ينفّذه، لا بسحب البطاقة.",
  },
  review: {
    en: "Review starts after the work is handed in.",
    ar: "تبدأ المراجعة بعد تسليم العمل.",
  },
  done: {
    en: "Work is finished when everyone who checks it has accepted it.",
    ar: "تكتمل المهمة عندما يقبلها كل من يراجعها.",
  },
  blocked: {
    en: "This task is blocked. Remove the block first.",
    ar: "هذه المهمة متوقفة. أزل سبب التوقف أولًا.",
  },
  owner: {
    en: "Only the person doing the work can move it, and only after the tasks it waits for are finished.",
    ar: "لا ينقل البطاقة إلا من ينفّذ المهمة، وبعد اكتمال المهام التي تنتظرها.",
  },
  left: {
    en: "This work has already been handed in, so the card moves when it is checked.",
    ar: "سُلّم هذا العمل بالفعل، لذلك تنتقل البطاقة عند مراجعته.",
  },
};

export type Drop = { kind: "same" } | { kind: "move" } | { kind: "refused"; reason: Name };
export function dropOn(card: Card, column: Column, columns: Column[]): Drop {
  if (columnOf(card, columns)?.id === column.id) return { kind: "same" };
  if (!isOwnMove(column.meaning))
    return { kind: "refused", reason: REFUSED[column.meaning as keyof typeof REFUSED] };
  if (card.meaning === "auction")
    return {
      kind: "refused",
      reason: { en: "This task is still open for bids.", ar: "ما زالت هذه المهمة مفتوحة للعروض." },
    };
  if (!isOwnMove(card.meaning)) return { kind: "refused", reason: REFUSED.left };
  if (card.blocked) return { kind: "refused", reason: REFUSED.blocked };
  if (!card.can_move) return { kind: "refused", reason: REFUSED.owner };
  return { kind: "move" };
}

/** Its own column while that still fits, else the first with the same meaning, so no card disappears. */
export const columnOf = (card: Pick<Card, "column_id" | "meaning">, columns: Column[]) =>
  columns.find((column) => column.id === card.column_id && column.meaning === card.meaning) ??
  columns.find((column) => column.meaning === card.meaning);

export const MEANING_NAMES: Record<Meaning, Name> = {
  auction: { en: "Open for bids", ar: "مفتوحة للعروض" },
  held: { en: "Not started", ar: "لم تبدأ" },
  working: { en: "Being worked on", ar: "قيد العمل" },
  submitted: { en: "Handed in", ar: "سُلّمت" },
  review: { en: "Being checked", ar: "قيد المراجعة" },
  done: { en: "Accepted", ar: "مقبولة" },
};
export const PRIORITY_NAMES: Record<Priority, Name> = {
  low: { en: "Low", ar: "منخفضة" },
  medium: { en: "Medium", ar: "متوسطة" },
  high: { en: "High", ar: "عالية" },
  urgent: { en: "Urgent", ar: "عاجلة" },
};

const arabicDays = (n: number) => {
  const rule = new Intl.PluralRules("ar").select(n);
  return rule === "one"
    ? "يوم واحد"
    : rule === "two"
      ? "يومان"
      : `${n} ${rule === "few" ? "أيام" : "يومًا"}`;
};
/** After "by" Arabic changes the word for two: يومان becomes يومين. */
const lateBy = (n: number) => (n === 2 ? "يومين" : arabicDays(n));

/* ---------- versions of a routine task ---------- */
export const versionName = (n: number): Name => ({ en: `Version ${n}`, ar: `النسخة ${n}` });
/** The latest price is the most useful one, whatever order the server sent. */
export const newestVersions = (versions: OwnVersion[]) =>
  [...versions].sort((a, b) => b.number - a.number);
/** `days` has one decimal at most and is shown as it is. */
export function tookDays(days: number): Name {
  if (days < 1) return { en: "Took under a day", ar: "استغرقت أقل من يوم" };
  const ar = days === 1 ? "يومًا واحدًا" : Number.isInteger(days) ? lateBy(days) : `${days} يوم`;
  return { en: `Took ${days} ${days === 1 ? "day" : "days"}`, ar: `استغرقت ${ar}` };
}

export type Due = { tone: "late" | "soon" | "calm"; text: Name };
/** Late and soon matter only while the person can still act; after that it is simply a date. */
export function due(daysLeft: number, meaning: Meaning): Due | null {
  if (meaning === "submitted" || meaning === "review" || meaning === "done") return null;
  if (daysLeft < 0) {
    const n = -daysLeft;
    return {
      tone: "late",
      text: { en: `${n} ${n === 1 ? "day" : "days"} late`, ar: `متأخرة ${lateBy(n)}` },
    };
  }
  if (daysLeft === 0) return { tone: "soon", text: { en: "Due today", ar: "التسليم اليوم" } };
  if (daysLeft === 1) return { tone: "soon", text: { en: "Due tomorrow", ar: "التسليم غدًا" } };
  return {
    tone: "calm",
    text: { en: `${daysLeft} days left`, ar: `باقي ${arabicDays(daysLeft)}` },
  };
}

export function duration(seconds: number): Name {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  if (!h) return { en: `${m} min`, ar: `${m} د` };
  return m ? { en: `${h} h ${m} min`, ar: `${h} س ${m} د` } : { en: `${h} h`, ar: `${h} س` };
}
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const ORDER: Record<Meaning, number> = {
  working: 0,
  held: 1,
  submitted: 2,
  review: 3,
  auction: 4,
  done: 5,
};
/** What someone can act on comes first, then the nearest deadline. */
export const byUrgency = (a: Card, b: Card) =>
  ORDER[a.meaning] - ORDER[b.meaning] ||
  (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") ||
  a.position - b.position;

const OTHER: HouseBadge = {
  id: "other",
  name: { en: "Other houses", ar: "دور أخرى" },
  everyone: true,
  teams: [],
};
/** Houses in the server's order, only those with work. A card is never dropped for a missing house. */
export function groupByHouse(
  houses: HouseBadge[],
  cards: Card[],
): { house: HouseBadge; cards: Card[] }[] {
  const known = new Set(houses.map((house) => house.id));
  return [...houses, OTHER]
    .map((house) => ({
      house,
      cards: cards
        .filter((card) =>
          house === OTHER ? !known.has(card.house_id) : card.house_id === house.id,
        )
        .sort(byUrgency),
    }))
    .filter((group) => group.cards.length > 0);
}

/** The reader's own part, when the points of this work are divided. Null when all of them are theirs, and for managers. */
export const sharedPart = (card: Pick<Card, "mine" | "helpers">) =>
  card.mine && (card.mine.role === "helper" || card.helpers > 0) ? card.mine : null;

/** A task's answer, cut down to its card, so a board updates without another request. */
export const cardFrom = (task: TaskDetail): Card => ({
  id: task.id,
  house_id: task.house_id,
  title: task.title,
  meaning: task.meaning,
  column_id: task.column_id,
  position: task.position,
  priority: task.priority,
  labels: task.labels,
  blocked: task.blocked,
  deadline: task.deadline,
  ...(task.deadline_time && { deadline_time: task.deadline_time }),
  points: task.points,
  checklist: task.checklist,
  holder: task.holder,
  can_move: task.can_move,
  auction: task.auction,
  mine: task.mine,
  helpers: task.helpers,
  open_tickets: task.open_tickets,
  lot: task.lot,
  routine: task.routine,
  points_hidden: task.points_hidden,
  came_back: task.came_back,
  requested: task.requested,
});
export const replaceCard = (cards: Card[], fresh: Card) =>
  cards.map((card) => (card.id === fresh.id ? fresh : card));
