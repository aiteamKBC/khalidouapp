import { test } from "node:test";
import assert from "node:assert/strict";
import {
  markRead,
  noticeSays,
  opensPoints,
  unreadLabel,
  withNewest,
  withOlder,
} from "./model/house-notices.ts";
import type { HouseNotice, HouseNotices } from "./model/types.ts";

const notice = (id: string, change: Partial<HouseNotice> = {}): HouseNotice => ({
  id,
  task_id: `t${id}`,
  type: "house_ticket",
  title: `T${id}`,
  message: "M",
  title_ar: null,
  message_ar: null,
  created_at: "",
  read: false,
  ...change,
});
const list = (ids: string[], next: string | null = null, unread = ids.length): HouseNotices => ({
  unread_count: unread,
  items: ids.map((id) => notice(id)),
  next,
});
const ids = (all: HouseNotices) => all.items.map((one) => one.id);

test("the reader's language is used, and English when there is no Arabic", () => {
  const both = notice("1", { title_ar: "عنوان", message_ar: "نص" });
  assert.deepEqual(noticeSays(both, "ar"), { title: "عنوان", message: "نص", lang: "ar" });
  assert.equal(noticeSays(both, "en").title, "T1");
  assert.equal(noticeSays(notice("1"), "ar").lang, "en");
});

test("a refresh keeps the older notices already shown", () => {
  const shown = withOlder(list(["5", "4"], "p2", 9), list(["4", "3", "2"], "p3", 9));
  assert.deepEqual(ids(shown), ["5", "4", "3", "2"]);
  const fresh = withNewest(shown, list(["6", "5"], "p2", 10));
  assert.deepEqual(ids(fresh), ["6", "5", "4", "3", "2"]);
  assert.equal(fresh.next, "p3");
  assert.equal(fresh.unread_count, 10);
  // Nothing in common: a gap would be hidden, so the list starts again.
  assert.deepEqual(ids(withNewest(shown, list(["9", "8"], "p2"))), ["9", "8"]);
  assert.deepEqual(ids(withNewest(null, list(["1"]))), ["1"]);
});

test("reading one, a task, or all of them lowers the count at once", () => {
  const all = { ...list(["1", "2", "3"], "p2", 7) };
  assert.equal(markRead(all, { notice_id: "1" }).unread_count, 6);
  const two = {
    ...all,
    items: [
      notice("1", { task_id: "a" }),
      notice("2", { task_id: "a" }),
      notice("3", { task_id: "a", read: true }),
    ],
  };
  const read = markRead(two, { task_id: "a" });
  assert.equal(read.unread_count, 5);
  assert.ok(read.items.every((one) => one.read));
  assert.equal(markRead(read, { task_id: "a" }), read);
  assert.equal(markRead(all, { all: true }).unread_count, 0);
  assert.equal(unreadLabel(120), "99+");
});

test("strikes, bans and work taken back open My points, and nothing else does", () => {
  for (const type of ["house_strike", "house_ban", "house_ban_lifted", "house_work_returned"])
    assert.ok(opensPoints(type), type);
  for (const type of [
    "house_ticket",
    "house_share_answered",
    "house_bid_won",
    "house_summary",
    undefined,
  ])
    assert.equal(opensPoints(type), false);
});

test("a notice without a task is read by its own id, and never by a task", () => {
  const all: HouseNotices = {
    ...list(["1", "2"]),
    items: [notice("1", { task_id: null, type: "house_ban_lifted" }), notice("2")],
  };
  assert.equal(markRead(all, { task_id: "t2" }).items[0]!.read, false);
  const read = markRead(all, { notice_id: "1" });
  assert.deepEqual(
    read.items.map((one) => one.read),
    [true, false],
  );
  assert.equal(read.unread_count, 1);
});
