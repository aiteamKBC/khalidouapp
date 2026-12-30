import { lastLook, rememberLook } from "./kit/column-look.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  columnQuery,
  countsAfter,
  isFiltered,
  joinPages,
  kindOf,
  nextSort,
  parseColumnSearch,
  readPlace,
  rowStatus,
  withoutFilters,
  worthOf,
  writePlace,
} from "./model/column-page.ts";
import { managerEntry } from "./model/access.ts";
import type { Card, ColumnSearch } from "./model/types.ts";

const HOUSE = "11111111-1111-4111-8111-111111111111";
const ANA = "22222222-2222-4222-8222-222222222222";
const full: ColumnSearch = {
  show: "list",
  q: "red box",
  holder: ANA,
  label: "a&b",
  priority: "high",
  due: "week",
  blocked: true,
  kind: "bulk",
  sort: "points",
  descending: true,
};

test("an address gives back the page it was written from, whatever a link adds to it", () => {
  assert.deepEqual(parseColumnSearch({ ...full }), full);
  // As text, which is how the portal and the tracker keep it.
  assert.deepEqual(
    parseColumnSearch(Object.fromEntries(Object.entries(full).map(([k, v]) => [k, String(v)]))),
    full,
  );
  assert.deepEqual(
    parseColumnSearch({
      show: "table",
      q: "  ",
      holder: "ana",
      priority: "x",
      due: "soon",
      blocked: "no",
      kind: "big",
      sort: "price",
      descending: true,
      task: "1",
    }),
    {},
  );
  // The dashboard's router reads a search for 12 as a number.
  assert.deepEqual(parseColumnSearch({ q: 12, holder: "none" }), { q: "12", holder: "none" });
});

test("the server is asked for filters, order and page, never for the view", () => {
  assert.equal(
    columnQuery(full, 50),
    `?q=red%20box&holder=${ANA}&label=a%26b&priority=high&due=week&blocked=true&kind=bulk&sort=points&descending=true&start=50`,
  );
  assert.equal(columnQuery({}), "");
  assert.equal(columnQuery({ q: "صندوق" }), `?q=${encodeURIComponent("صندوق")}`);
});

test("clearing keeps the view and the order", () => {
  assert.equal(isFiltered(full), true);
  assert.equal(isFiltered({ show: "list", sort: "task", descending: true }), false);
  assert.deepEqual(withoutFilters(full), { show: "list", sort: "points", descending: true });
});

test("a heading pressed three times comes back to the order of the board", () => {
  const first = nextSort({ q: "x" }, "task");
  assert.deepEqual(first, { q: "x", sort: "task" });
  const second = nextSort(first, "task");
  assert.deepEqual(second, { q: "x", sort: "task", descending: true });
  assert.deepEqual(nextSort(second, "task"), { q: "x" });
  // The largest number and the most urgent come first.
  assert.deepEqual(nextSort({ sort: "task" }, "points"), { sort: "points", descending: true });
  assert.deepEqual(nextSort({ sort: "points", descending: true }, "points"), { sort: "points" });
  assert.deepEqual(nextSort({ sort: "points" }, "points"), {});
});

test("the portal's address keeps what is not this page's", () => {
  const before = new URLSearchParams("view=house-work&q=old&house=x");
  const place = { houseId: HOUSE, columnId: "c2", search: { q: "red", blocked: true } as const };
  const after = writePlace(before, place);
  assert.equal(after.toString(), `view=house-work&house=${HOUSE}&column=c2&q=red&blocked=true`);
  assert.deepEqual(readPlace(after), place);
  assert.equal(writePlace(after, null).toString(), "view=house-work");
  assert.equal(readPlace(new URLSearchParams("house=x&column=c2")), null);
  assert.equal(readPlace(new URLSearchParams(`house=${HOUSE}`)), null);
});

test("each person's last view stays on the device", () => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
  });
  assert.equal(lastLook("ana"), "cards");
  rememberLook("ana", "list");
  assert.deepEqual([lastLook("ana"), lastLook("ben")], ["list", "cards"]);
  // Brought along by the tracker for a page that has no choice of its own yet.
  rememberLook("brought", "list");
  rememberLook("ana", "cards");
  assert.deepEqual([lastLook("ana"), lastLook("ben")], ["cards", "list"]);
  Reflect.deleteProperty(globalThis, "localStorage");
  assert.equal(lastLook("ana"), "cards");
});

test("a task that moved between two pages is shown once", () => {
  const page = (...ids: string[]) => ({ cards: ids.map((id) => ({ id })) as Card[] });
  assert.deepEqual(
    joinPages([page("a", "b"), page("b", "c")]).map((card) => card.id),
    ["a", "b", "c"],
  );
});

test("kind and status in words", () => {
  const lot = (kind: string | null, units: number | null = null, from = false) =>
    ({ lot: { kind, from: from ? { units } : null } }) as unknown as Card;
  assert.equal(kindOf({ lot: null }), "single");
  assert.equal(kindOf(lot("bulk")), "bulk");
  assert.equal(kindOf(lot(null, 40, true)), "bulk");
  assert.equal(kindOf(lot("split")), "part");
  assert.equal(kindOf(lot(null, null, true)), "part");

  const card = { blocked: false, meaning: "auction", came_back: false, auction: null } as const;
  const says = (change: object) => rowStatus({ ...card, ...change }).text.en;
  assert.equal(says({}), "Not open for bids");
  assert.equal(says({ came_back: true }), "Came back to you");
  assert.equal(says({ auction: { state: "closed" } }), "Bids closed");
  assert.equal(says({ blocked: true, meaning: "held" }), "Blocked");
  assert.equal(says({ meaning: "done" }), says({ meaning: "done", came_back: true }));
});

test("the figure is the reader's own part where the points are divided", () => {
  const mine = { role: "helper", percent: 30, points: 16.5 };
  assert.equal(worthOf({ points: 55, helpers: 1, mine } as unknown as Card), 16.5);
  assert.equal(worthOf({ points: 55, helpers: 0, mine: null } as unknown as Card), 55);
});

test("the counts follow a moved card", () => {
  assert.deepEqual(countsAfter({ a: 12, b: 0 }, "a", "b"), { a: 11, b: 1 });
  const same = { a: 12 };
  assert.equal(countsAfter(same, "a", "a"), same);
  assert.equal(countsAfter(same, undefined, "a"), same);
});

test("the tracker's address for a house manager says the language and the view", () => {
  const read = (address: string) => managerEntry(new URLSearchParams(address));
  assert.deepEqual(read("view=manage-houses&lang=ar&look=list"), { language: "ar", look: "list" });
  assert.deepEqual(read("view=manage-houses&lang=x"), { language: "en", look: "cards" });
  assert.equal(read("view=house-work"), null);
});
