/** One column of a board on a page of its own: what its address says, and what is asked of the server. */
import type {
  Card,
  CardAuction,
  ColumnKind,
  ColumnLook,
  ColumnPage,
  ColumnSearch,
  ColumnSort,
  ColumnWanted,
  Name,
  Priority,
} from "./types.ts";
import { MEANING_NAMES, sharedPart } from "./work.ts";

export const SORTS: readonly ColumnSort[] = [
  "task",
  "holder",
  "points",
  "deadline",
  "priority",
  "labels",
  "kind",
  "status",
];
export const KINDS: readonly ColumnKind[] = ["single", "bulk", "part", "routine"];
export const PRIORITIES: readonly Priority[] = ["urgent", "high", "medium", "low"];
/** The holder filter's answer for work that nobody has. */
export const NOBODY = "none";

export const SORT_NAMES: Record<ColumnSort, Name> = {
  task: { en: "Task", ar: "المهمة" },
  holder: { en: "Holder", ar: "المنفّذ" },
  points: { en: "Points", ar: "النقاط" },
  deadline: { en: "Deadline", ar: "موعد التسليم" },
  priority: { en: "Priority", ar: "الأولوية" },
  labels: { en: "Labels", ar: "التصنيفات" },
  kind: { en: "Kind", ar: "النوع" },
  status: { en: "Status", ar: "الحالة" },
};
export const KIND_NAMES: Record<ColumnKind, Name> = {
  single: { en: "Single", ar: "مفردة" },
  bulk: { en: "Bulk", ar: "بالكمية" },
  part: { en: "Parts", ar: "أجزاء" },
  routine: { en: "Routine", ar: "متكررة" },
};

/* ---------- the address ---------- */

const oneOf = <T extends string>(all: readonly T[], value: unknown): T | undefined =>
  all.find((one) => one === value);
/** The dashboard's router turns `q=12` into a number. */
const words = (value: unknown, max: number): string | undefined => {
  const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
  return text.trim() ? text.slice(0, max) : undefined;
};
const isYes = (value: unknown) => value === true || value === "true";

/** Reads the page's part of an address and drops anything it does not know. */
export function parseColumnSearch(search: Record<string, unknown>): ColumnSearch {
  const found: ColumnSearch = {};
  const show = oneOf<ColumnLook>(["cards", "list"], search.show),
    q = words(search.q, 200),
    holder = words(search.holder, 36),
    label = words(search.label, 40),
    priority = oneOf(PRIORITIES, search.priority),
    due = oneOf(["overdue", "week"] as const, search.due),
    kind = oneOf(KINDS, search.kind),
    sort = oneOf(SORTS, search.sort);
  if (show) found.show = show;
  if (q) found.q = q;
  if (holder && (holder === NOBODY || /^[0-9a-f-]{36}$/i.test(holder))) found.holder = holder;
  if (label) found.label = label;
  if (priority) found.priority = priority;
  if (due) found.due = due;
  if (isYes(search.blocked)) found.blocked = true;
  if (kind) found.kind = kind;
  if (sort) found.sort = sort;
  if (sort && isYes(search.descending)) found.descending = true;
  return found;
}

const FIELDS = [
  "q",
  "holder",
  "label",
  "priority",
  "due",
  "blocked",
  "kind",
  "sort",
  "descending",
] as const;
/** What the server is asked, always in the same order. The view is nobody's business but the page's. */
export function columnQuery(wanted: ColumnWanted, start = 0): string {
  const asked = FIELDS.flatMap((key) => {
    const value = wanted[key];
    return value === undefined ? [] : [`${key}=${encodeURIComponent(String(value))}`];
  });
  if (start) asked.push(`start=${start}`);
  return asked.length ? `?${asked.join("&")}` : "";
}
/** Something is left out of the list. The order leaves nothing out. */
export const isFiltered = (search: ColumnSearch) =>
  Boolean(
    search.q ||
    search.holder ||
    search.label ||
    search.priority ||
    search.due ||
    search.blocked ||
    search.kind,
  );
export const withoutFilters = ({ show, sort, descending }: ColumnSearch): ColumnSearch =>
  parseColumnSearch({ show, sort, descending });

/** Which way a column is worth reading first. */
const DOWN_FIRST: readonly ColumnSort[] = ["points", "priority"];
/** A press on a heading: this order, then the other way round, then the order of the board again. */
export function nextSort(search: ColumnSearch, sort: ColumnSort): ColumnSearch {
  const first = DOWN_FIRST.includes(sort),
    down = search.descending ?? false;
  const { sort: _sort, descending: _descending, ...rest } = search;
  if (search.sort !== sort) return parseColumnSearch({ ...rest, sort, descending: first });
  return down === first ? parseColumnSearch({ ...rest, sort, descending: !first }) : rest;
}

/* ---------- the address in the portal and in the tracker, which have no address of their own for a house ---------- */

export type ColumnPlace = { houseId: string; columnId: string; search: ColumnSearch };
const PLACE_KEYS = ["house", "column", "show", ...FIELDS];
export function readPlace(params: URLSearchParams): ColumnPlace | null {
  const houseId = params.get("house"),
    columnId = params.get("column");
  if (!houseId || !/^[0-9a-f-]{36}$/i.test(houseId) || !columnId) return null;
  return { houseId, columnId, search: parseColumnSearch(Object.fromEntries(params)) };
}
/** Everything else in the address stays as it is. */
export function writePlace(params: URLSearchParams, place: ColumnPlace | null): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of PLACE_KEYS) next.delete(key);
  if (!place) return next;
  next.set("house", place.houseId);
  next.set("column", place.columnId);
  for (const [key, value] of Object.entries(place.search)) next.set(key, String(value));
  return next;
}

/* ---------- what a row says ---------- */

/** The pages read so far as one list. Work that moved between two reads is shown once. */
export function joinPages(pages: Pick<ColumnPage, "cards">[]): Card[] {
  const seen = new Set<string>();
  return pages
    .flatMap((page) => page.cards)
    .filter((card) => !seen.has(card.id) && Boolean(seen.add(card.id)));
}
/** Someone's share of a quantity is bulk, like the task it was cut from. */
export function kindOf({ lot }: Pick<Card, "lot">): Exclude<ColumnKind, "routine"> {
  if (!lot) return "single";
  if (lot.kind === "bulk" || (lot.from && lot.from.units !== null)) return "bulk";
  return lot.kind === "split" || lot.from ? "part" : "single";
}
export type RowStatus = { tone: "bad" | "warn" | "good" | "calm"; text: Name };
export function rowStatus(
  card: Pick<Card, "blocked" | "meaning" | "came_back"> & {
    auction: Pick<CardAuction, "state"> | null;
  },
): RowStatus {
  if (card.blocked) return { tone: "bad", text: { en: "Blocked", ar: "متوقفة" } };
  if (card.meaning !== "auction")
    return { tone: card.meaning === "done" ? "good" : "calm", text: MEANING_NAMES[card.meaning] };
  if (card.auction?.state === "open") return { tone: "good", text: MEANING_NAMES.auction };
  if (card.auction) return { tone: "warn", text: { en: "Bids closed", ar: "أُغلقت العروض" } };
  if (card.came_back) return { tone: "warn", text: { en: "Came back to you", ar: "عادت إليك" } };
  return { tone: "calm", text: { en: "Not open for bids", ar: "غير مطروحة للعروض" } };
}
/** The figure on the card: the reader's own part where the points are divided. */
export const worthOf = (card: Pick<Card, "mine" | "helpers" | "points">) =>
  sharedPart(card)?.points ?? card.points;

/** The full number of each column after a card moved, before the server says so. */
export function countsAfter(
  counts: Record<string, number>,
  from: string | undefined,
  to: string | undefined,
): Record<string, number> {
  if (!from || !to || from === to) return counts;
  return {
    ...counts,
    [from]: Math.max(0, (counts[from] ?? 1) - 1),
    [to]: (counts[to] ?? 0) + 1,
  };
}
