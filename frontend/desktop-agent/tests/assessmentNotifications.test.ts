import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ASSESSMENT_NOTICE_POLL_MS,
  MAX_NOTICES_PER_POLL,
  createAssessmentNoticeMonitor,
  createJsonFileStore,
  freshState,
  identityKey,
  isRejectedCursor,
  parseFeed,
  planNotices,
  stateForIdentity,
  withState,
  type DesktopNotice,
} from "../electron/services/assessmentNotifications.ts";

const item = (id: string, title = `Title ${id}`) => ({
  id,
  notification_type: "assessment.survey_open",
  title,
  message: `Message ${id}`,
  created_at: "2030-03-12T12:00:00+00:00",
});

test("polls at most every five minutes and shows at most three notifications a poll", () => {
  assert.equal(ASSESSMENT_NOTICE_POLL_MS, 300_000);
  assert.equal(MAX_NOTICES_PER_POLL, 3);
});

test("malformed answers show nothing; non-assessment rows are dropped", () => {
  for (const raw of [null, "x", {}, { items: "no" }, { items: [], cursor: 5 }]) {
    assert.equal(parseFeed(raw), null, JSON.stringify(raw));
  }
  const feed = parseFeed({
    items: [item("a"), { ...item("b"), notification_type: "task.assigned" }, { id: "c" }, 7],
    cursor: "c1",
  });
  assert.deepEqual(feed?.items.map((entry) => entry.id), ["a"]);
  assert.equal(feed?.cursor, "c1");
});

test("new notices are shown once, the cursor advances and a repeat is never shown", () => {
  const first = planNotices(freshState("me"), { items: [item("a"), item("b")], cursor: "c2" });
  assert.deepEqual(first.show, [
    { title: "Title a", body: "Message a" },
    { title: "Title b", body: "Message b" },
  ]);
  assert.deepEqual(first.next, { identity: "me", cursor: "c2", seen: ["a", "b"] });
  // The same rows again (for example a cursor the server could not honour): nothing.
  const again = planNotices(first.next, { items: [item("a"), item("b")], cursor: "c2" });
  assert.deepEqual(again.show, []);
  // An empty answer keeps the cursor.
  assert.equal(planNotices(first.next, { items: [], cursor: null }).next.cursor, "c2");
});

test("more than three new notices: two individual and one summary", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => item(id));
  const { show, next } = planNotices(freshState("me"), { items, cursor: "c5" });
  assert.equal(show.length, 3);
  assert.deepEqual(show.slice(0, 2).map((notice) => notice.title), ["Title a", "Title b"]);
  assert.equal(show[2].title, "New assessment updates");
  assert.match(show[2].body, /3 more assessment updates/);
  assert.deepEqual(next.seen, ["a", "b", "c", "d", "e"]);
});

test("stored state belongs to one identity, the file holds only a hash, and keeps 5 identities", () => {
  let file: unknown = null;
  for (const name of ["one", "two", "three", "four", "five", "six"]) {
    file = withState(file, { identity: name, cursor: `cursor-${name}`, seen: [name] });
  }
  const text = JSON.stringify(file);
  assert.equal(text.includes("six"), true); // the cursor and seen id, not the identity
  assert.equal(text.includes(identityKey("six")), true);
  assert.equal(Object.keys((file as { states: object }).states).length, 5);
  assert.deepEqual(stateForIdentity(file, "one"), freshState("one")); // dropped (oldest)
  assert.deepEqual(stateForIdentity(file, "six"), {
    identity: "six",
    cursor: "cursor-six",
    seen: ["six"],
  });
  assert.deepEqual(stateForIdentity(file, "someone else"), freshState("someone else"));
  assert.deepEqual(stateForIdentity("corrupt", "six"), freshState("six"));
});

test("only an HTTP 422 counts as a rejected cursor", () => {
  assert.equal(isRejectedCursor({ response: { status: 422 } }), true);
  assert.equal(isRejectedCursor({ response: { status: 404 } }), false);
  assert.equal(isRejectedCursor(new Error("offline")), false);
  assert.equal(isRejectedCursor(null), false);
});

test("the JSON file store survives a missing or corrupt file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "khaliduo-notices-"));
  try {
    const file = path.join(dir, "nested", "assessment-notifications.json");
    const store = createJsonFileStore(() => file);
    assert.equal(store.load(), null);
    store.save({ states: { k: { cursor: "c", seen: ["a"] } } });
    assert.deepEqual(store.load(), { states: { k: { cursor: "c", seen: ["a"] } } });
    fs.writeFileSync(file, "{not json", "utf-8");
    assert.equal(store.load(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function harness(fetchFeed: (cursor: string | null) => Promise<unknown>) {
  let identity: string | null = "device-1|a@company";
  let file: unknown = null;
  const shown: DesktopNotice[] = [];
  const cursors: Array<string | null> = [];
  const delays: number[] = [];
  const monitor = createAssessmentNoticeMonitor({
    identity: () => identity,
    fetchFeed: (cursor) => {
      cursors.push(cursor);
      return fetchFeed(cursor);
    },
    store: { load: () => file, save: (content) => (file = JSON.parse(JSON.stringify(content))) },
    show: (notice) => shown.push(notice),
    setTimer: (_callback, delayMs) => {
      delays.push(delayMs);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {},
  });
  return {
    monitor,
    shown,
    cursors,
    delays,
    setIdentity: (value: string | null) => (identity = value),
    file: () => file,
  };
}

test("the monitor shows each notice once across polls and restarts, sending the stored cursor", async () => {
  const answers = [
    { items: [item("a")], cursor: "c1" },
    { items: [], cursor: "c1" },
  ];
  const h = harness(async () => answers.shift() ?? { items: [], cursor: "c1" });
  await h.monitor.poll();
  await h.monitor.poll();
  assert.deepEqual(h.shown.map((notice) => notice.title), ["Title a"]);
  assert.deepEqual(h.cursors, [null, "c1"]);
  assert.equal(JSON.stringify(h.file()).includes("a@company"), false); // only a hash is stored
  // A new app run reads the same file: the cursor is reused, "a" is not repeated.
  const file = h.file();
  const store = { load: () => file, save: () => {} };
  const shown: DesktopNotice[] = [];
  const cursors: Array<string | null> = [];
  const again = createAssessmentNoticeMonitor({
    identity: () => "device-1|a@company",
    fetchFeed: async (cursor) => {
      cursors.push(cursor);
      return { items: [item("a")], cursor: "c1" };
    },
    store,
    show: (notice) => shown.push(notice),
    setTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
  });
  await again.poll();
  assert.deepEqual(cursors, ["c1"]);
  assert.deepEqual(shown, []);
});

test("failures are silent and keep the cursor; the next poll is five minutes later", async () => {
  const h = harness(async () => {
    throw new Error("offline");
  });
  h.monitor.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.delays, [ASSESSMENT_NOTICE_POLL_MS]);
  h.monitor.stop();
});

test("nothing is fetched while not enrolled", async () => {
  const h = harness(async () => ({ items: [item("a")], cursor: "c1" }));
  h.setIdentity(null);
  await h.monitor.poll();
  assert.deepEqual(h.cursors, []);
  assert.deepEqual(h.shown, []);
});

test("an answer that arrives after an account change is dropped, and the new identity starts fresh", async () => {
  let release: (value: unknown) => void = () => {};
  const h = harness(() => new Promise((resolve) => (release = resolve)));
  const pending = h.monitor.poll();
  h.setIdentity("device-2|b@company");
  release({ items: [item("a")], cursor: "c1" });
  await pending;
  assert.deepEqual(h.shown, []);
  assert.equal(h.file(), null); // nothing stored for either identity
});

test("a different identity never reuses the previous identity's cursor", async () => {
  const h = harness(async () => ({ items: [item("a")], cursor: "c1" }));
  await h.monitor.poll();
  h.setIdentity("device-2|b@company");
  await h.monitor.poll();
  assert.deepEqual(h.cursors, [null, null]);
});

test("a cursor the server rejects (422) is dropped so the next poll starts fresh", async () => {
  let reject = true;
  const answers: Array<() => Promise<unknown>> = [
    async () => ({ items: [], cursor: "bad" }),
  ];
  const h = harness(async () => {
    const next = answers.shift();
    if (next) return next();
    if (reject) {
      reject = false;
      throw { response: { status: 422 } };
    }
    return { items: [], cursor: null };
  });
  await h.monitor.poll();
  await h.monitor.poll();
  await h.monitor.poll();
  assert.deepEqual(h.cursors, [null, "bad", null]);
});
