import assert from "node:assert/strict";
import test from "node:test";
import {
  LiveNotices, OpenWorkRequest, isHouseNotice, noticeText, pickHouseNotices, seenBody,
} from "../electron/services/houseNotices.ts";
import { TaskNotificationMonitor } from "../electron/services/taskNotifications.ts";
import type { TaskNotice } from "../electron/services/taskDeliveryTypes.ts";

const notice = (id: string, type = "house_assigned"): TaskNotice => ({
  id, task_id: `task-${id}`, type, title: `T${id}`, message: `M${id}`, created_at: "2026-12-27T10:00:00Z",
});

test("the language of the moment is used, and English when there is no Arabic", () => {
  const both = { ...notice("1"), title_ar: "عنوان", message_ar: "نص" };
  assert.deepEqual(noticeText(both, "ar"), { title: "عنوان", body: "نص" });
  assert.deepEqual(noticeText(both, "en"), { title: "T1", body: "M1" });
  assert.deepEqual(noticeText(notice("1"), "ar"), { title: "T1", body: "M1" });
});

test("at most three house notices, comments last, then one summary", () => {
  assert.deepEqual(pickHouseNotices([]), []);
  assert.equal(pickHouseNotices(["1", "2", "3"].map((id) => notice(id))).length, 3);
  const many = pickHouseNotices([
    notice("c", "house_comment"), notice("1"), notice("2", "house_bid_won"), notice("3"), notice("4"),
  ]);
  assert.deepEqual(many.slice(0, 3).map((one) => one.id), ["1", "2", "3"]);
  assert.equal(many.length, 4);
  assert.match(many[3].title, /^2 more/);
  assert.match(many[3].title_ar ?? "", /2/);
  assert.equal(many[3].task_id, null);
  assert.ok(isHouseNotice(many[3]));
});

test("the monitor shows what was picked; other feeds still show only the newest", async () => {
  const run = async (pick?: typeof pickHouseNotices) => {
    const shown: string[] = [];
    await new TaskNotificationMonitor({
      capture: () => ({ owner: { companyId: "c", employeeId: "e", deviceId: "d" }, token: "t" }),
      current: () => true,
      ownerKey: () => "e",
      now: () => Date.parse("2026-12-27T10:00:00Z"),
      load: async () => ({ enabled: true, unread_count: 2, items: [notice("1"), notice("2")] }),
      update: () => {},
      notify: (one) => shown.push(one.id),
      ...(pick && { pick }),
    }).poll();
    return shown;
  };
  assert.deepEqual(await run(), ["1"]);
  assert.deepEqual(await run(pickHouseNotices), ["1", "2"]);
});

test("a click waits for the window, is handed out once, and only to its owner", () => {
  const request = new OpenWorkRequest();
  request.ask("ann", "first", 1);
  request.ask("ann", "second", 2);
  assert.deepEqual(request.take("ann"), { taskId: "second", at: 2 });
  assert.equal(request.take("ann"), null);
  request.ask("ann", "third", 3);
  assert.equal(request.take("ben"), null);
  assert.equal(request.take("ann"), null);
});

test("a click carries the kind of notice, and marks only a real notice as read", () => {
  const request = new OpenWorkRequest();
  request.ask("ann", "first", 1, "house_share_answered");
  assert.deepEqual(request.take("ann"), { taskId: "first", at: 1, type: "house_share_answered" });
  assert.deepEqual(seenBody(notice("1")), { notice_id: "1" });
  assert.equal(seenBody(notice("1", "auction_invited")), null);
  const [, , , summary] = pickHouseNotices(["1", "2", "3", "4"].map((id) => notice(id)));
  assert.equal(seenBody(summary), null);
});

test("notifications stay alive until clicked, up to a limit", () => {
  const live = new LiveNotices<string>(2);
  live.keep("a");
  live.keep("b");
  live.keep("c");
  assert.equal(live.size, 2);
  live.drop("c");
  assert.equal(live.size, 1);
});

test("a click on news without a task keeps its kind, and marks that one notice as read", () => {
  const request = new OpenWorkRequest();
  for (const type of ["house_strike", "house_ban", "house_ban_lifted", "house_work_returned"]) {
    const news = { ...notice("1", type), task_id: null };
    request.ask("ann", news.task_id, 4, news.type);
    assert.deepEqual(request.take("ann"), { taskId: null, at: 4, type });
    assert.deepEqual(seenBody(news), { notice_id: "1" });
    assert.deepEqual(pickHouseNotices([news]), [news]);
  }
});
