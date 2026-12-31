import { test } from "node:test";
import assert from "node:assert/strict";
import type { Draft } from "./model/auctions.ts";
import { bidKeeper, isOld, type BidStore, type SavedBid } from "./model/bid-drafts.ts";

const person = (id: string) => ({
  kind: "employee" as const,
  id,
  name: id,
  avatar_url: null,
  team_id: null,
  arms: null,
});
const lot = { me: person("ann"), task_id: "t1", closes_at: "2027-01-01T00:00:00Z" };
const draft = (points: string): Draft => ({
  kind: "single",
  units: null,
  unit_points: null,
  take_fewer: true,
  whole: false,
  parts: {},
  points,
  deadline: "",
  reason: "",
  proposal: "",
  link: "",
  files: [],
});
function memory() {
  const rows = new Map<string, SavedBid>();
  const writes: string[] = [];
  const store: BidStore = {
    get: async (key) => rows.get(key),
    put: async (record) => {
      writes.push(record.draft.points);
      rows.set(record.key, record);
    },
    remove: async (key) => {
      rows.delete(key);
    },
    sweep: async (gone) => {
      for (const row of [...rows.values()]) if (gone(row)) rows.delete(row.key);
    },
  };
  return { rows, writes, store };
}

test("only the last of quick changes is written, and it comes back with its files", async () => {
  const { store, writes } = memory();
  const keeper = bidKeeper(store);
  const file = new File(["x"], "plan.pdf");
  keeper.save(lot, draft("5"));
  keeper.save(lot, { ...draft("6"), files: [file] });
  await keeper.flush();
  assert.deepEqual(writes, ["6"]);
  assert.equal((await bidKeeper(store).load(lot))?.files[0], file);
});

test("another person on the same computer never sees it", async () => {
  const { store } = memory();
  const keeper = bidKeeper(store);
  keeper.save(lot, draft("5"));
  await keeper.flush();
  assert.equal(await keeper.load({ ...lot, me: person("ben") }), null);
  assert.equal(await keeper.load({ ...lot, task_id: "t2" }), null);
});

test("a dropped draft stays gone, also when a save was waiting", async () => {
  const { store, rows } = memory();
  const keeper = bidKeeper(store);
  keeper.save(lot, draft("5"));
  await keeper.drop("ann", "t1");
  await keeper.flush();
  assert.equal(rows.size, 0);
});

test("a store that fails never disturbs the form", async () => {
  const broken = () => Promise.reject(new Error("no storage"));
  const keeper = bidKeeper({ get: broken, put: broken, remove: broken, sweep: broken });
  keeper.save(lot, draft("5"));
  await keeper.flush();
  assert.equal(await keeper.load(lot), null);
  await keeper.drop("ann", "t1");
  await keeper.sweep();
});

test("old drafts are swept two weeks after the auction closed or they were written", async () => {
  const now = Date.parse("2027-01-10T00:00:00Z"),
    day = 86_400_000;
  assert.equal(isOld({ saved_at: now - 30 * day, closes_at: "2027-01-01T00:00:00Z" }, now), false);
  assert.equal(isOld({ saved_at: now - 30 * day, closes_at: "2026-12-20T00:00:00Z" }, now), true);
  assert.equal(isOld({ saved_at: now - day, closes_at: "2026-12-01T00:00:00Z" }, now), false);
});
