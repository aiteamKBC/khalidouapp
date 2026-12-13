import assert from "node:assert/strict";
import test from "node:test";
import { TaskNotificationMonitor } from "../electron/services/taskNotifications.ts";
import { initialThemePreference } from "../src/themePreference.ts";
import type { SyncContext } from "../electron/services/syncIdentity.ts";
import type { TaskNoticeFeed } from "../electron/services/taskDeliveryTypes.ts";

const context = (id: string): SyncContext => ({
  owner: { companyId: "company", employeeId: id, deviceId: "device" },
  token: `private-${id}`,
});
const now = Date.parse("2026-12-12T10:00:00Z");
const feed: TaskNoticeFeed = {
  enabled: true,
  unread_count: 1,
  items: [
    {
      id: "notice",
      task_id: "task",
      type: "task_assigned",
      title: "Assigned",
      message: "Open details",
      created_at: "2026-12-12T10:00:00Z",
    },
  ],
};

test("notification delivery is single-flight and never publishes another account's response", async () => {
  let owner: SyncContext | null = context("a");
  let finish!: (value: TaskNoticeFeed) => void;
  let calls = 0;
  const published: TaskNoticeFeed[] = [];
  const monitor = new TaskNotificationMonitor({
    capture: () => owner,
    current: (value) => value.token === owner?.token,
    ownerKey: (value) => value.owner.employeeId,
    now: () => now,
    load: () => {
      calls++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    update: (value) => published.push(value),
    notify: () => assert.fail("A stale account must not notify"),
  });
  const first = monitor.poll();
  assert.equal(first, monitor.poll());
  assert.equal(calls, 1);
  owner = context("b");
  void monitor.poll();
  finish(feed);
  await first;
  assert.equal(monitor.snapshot().ownerKey, "b");
  assert.equal(monitor.snapshot().items.length, 0);
  assert.equal(
    published.some((value) => value.items.length > 0),
    false,
  );
});

test("native notices are deduplicated and old unread history does not toast", async () => {
  const owner = context("a");
  let notifications = 0;
  const monitor = new TaskNotificationMonitor({
    capture: () => owner,
    current: () => true,
    ownerKey: () => "a",
    now: () => now,
    load: async () => feed,
    update: () => {},
    notify: () => {
      notifications++;
    },
  });
  await monitor.poll();
  await monitor.poll();
  assert.equal(notifications, 1);
  const old = new TaskNotificationMonitor({
    capture: () => owner,
    current: () => true,
    ownerKey: () => "a",
    now: () => now,
    load: async () => ({
      ...feed,
      items: [{ ...feed.items[0], created_at: "2026-12-01T10:00:00Z" }],
    }),
    update: () => {},
    notify: () =>
      assert.fail("Old history is shown in the badge, not as a new toast"),
  });
  await old.poll();
  assert.equal(old.snapshot().unread_count, 1);
});

test("notification retries honor server backpressure", async () => {
  const owner = context("a");
  let time = now;
  let calls = 0;
  const monitor = new TaskNotificationMonitor({
    capture: () => owner,
    current: () => true,
    ownerKey: () => "a",
    now: () => time,
    load: async () => {
      calls++;
      throw { response: { headers: { "retry-after": "120" } } };
    },
    update: () => {},
    notify: () => {},
  });
  await monitor.poll();
  time += 30_000;
  await monitor.poll();
  assert.equal(calls, 1);
  time += 90_000;
  await monitor.poll();
  assert.equal(calls, 2);
});

test("light is the default while an explicit saved dark choice survives", () => {
  assert.equal(initialThemePreference({ getItem: () => null }), "light");
  assert.equal(initialThemePreference({ getItem: () => "dark" }), "dark");
  assert.equal(initialThemePreference({ getItem: () => "light" }), "light");
  assert.equal(
    initialThemePreference({
      getItem: () => {
        throw new Error("storage unavailable");
      },
    }),
    "light",
  );
});
