// Spec 021 part 3: the client error ring buffer and window capture.
import assert from "node:assert/strict";
import test from "node:test";
import {
  captureWindowErrors,
  cleanMessage,
  cleanName,
  cleanSource,
  clientError,
  createClientErrorLog,
  failedStatus,
  sendLimiter,
} from "./model/clientErrors.ts";

const AT = new Date("2026-12-16T09:00:00Z");

test("keeps the newest entries, oldest first, never more than the size", () => {
  const log = createClientErrorLog(3);
  for (let n = 1; n <= 5; n += 1) log.add(clientError("error", `e${n}`, undefined, undefined, AT));
  assert.deepEqual(
    log.list().map((entry) => entry.message),
    ["e3", "e4", "e5"],
  );
  log.list().pop();
  assert.equal(log.list().length, 3, "list is a copy");
  log.clear();
  assert.deepEqual(log.list(), []);
  assert.equal(createClientErrorLog().list().length, 0);
  const big = createClientErrorLog();
  for (let n = 0; n < 25; n += 1) big.add(clientError("fetch", "x"));
  assert.equal(big.list().length, 20);
});

test("entries keep only name, path, status and 80 characters of message", () => {
  assert.equal(cleanSource("https://x.test/exam-station/exams?token=abc#k"), "/exam-station/exams");
  assert.equal(cleanSource("https://x.test"), "/");
  assert.equal(cleanSource("/exam-station/attempt?x=1"), "/exam-station/attempt");
  assert.equal(cleanSource(42), "");
  assert.equal(cleanMessage("  a\n\n b  "), "a b");
  assert.equal(cleanMessage(new Error("boom")), "boom");
  assert.equal(cleanMessage(undefined), "");
  assert.equal(cleanMessage("x".repeat(400)).length, 80);
  assert.equal(cleanName(new TypeError("x")), "TypeError");
  assert.equal(cleanName("Bad <name>!"), "Badname");
  assert.deepEqual(
    clientError("fetch", "NETWORK_ERROR", "/exam-station/exams?a=1", 0, AT, "RequestFailed"),
    {
      at: "2026-12-16T09:00:00.000Z",
      kind: "fetch",
      name: "RequestFailed",
      message: "NETWORK_ERROR",
      source: "/exam-station/exams",
      status: 0,
    },
  );
  // A plain message never becomes the name.
  assert.equal(clientError("error", "Uncaught oops", "", undefined, AT).name, "");
  assert.equal(clientError("error", new RangeError("r"), "", undefined, AT).name, "RangeError");
  assert.equal("status" in clientError("error", "x", "", undefined, AT), false);
});

test("subscribers hear each add; a failing one never breaks the log", () => {
  const log = createClientErrorLog();
  const heard: string[] = [];
  log.subscribe(() => {
    throw new Error("listener");
  });
  const stop = log.subscribe((entry) => heard.push(entry.message));
  log.add(clientError("error", "one"));
  stop();
  log.add(clientError("error", "two"));
  assert.deepEqual(heard, ["one"]);
  assert.equal(log.list().length, 2);
});

test("window capture installs once per target and stops with the last user", () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const target = {
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  const fire = (type: string, event: unknown) => {
    for (const fn of listeners.get(type) ?? []) fn(event);
  };
  const log = createClientErrorLog();
  const stopOne = captureWindowErrors(target, log);
  const stopTwo = captureWindowErrors(target, log);
  assert.equal(listeners.get("error")?.size, 1);
  fire("error", {
    message: "Script error",
    filename: "https://x.test/app.js?v=2",
    error: new TypeError("t"),
  });
  fire("unhandledrejection", { reason: new Error("lost") });
  assert.deepEqual(
    log.list().map((entry) => [entry.kind, entry.name, entry.message, entry.source]),
    [
      ["error", "TypeError", "Script error", "/app.js"],
      ["rejection", "Error", "lost", ""],
    ],
  );
  stopOne();
  stopOne();
  assert.equal(listeners.get("error")?.size, 1, "still used by the second caller");
  stopTwo();
  assert.equal(listeners.get("error")?.size, 0);
  assert.equal(listeners.get("unhandledrejection")?.size, 0);
});

test("failed statuses and the send limit", () => {
  assert.deepEqual([0, 200, 404, 408, 429, 500, 503].map(failedStatus), [
    true,
    false,
    false,
    true,
    true,
    true,
    true,
  ]);
  const allow = sendLimiter(2, 1000);
  assert.deepEqual(
    [allow(0), allow(10), allow(20), allow(1001), allow(1015)],
    [true, true, false, true, true],
  );
});

test("a problem report carries the page facts and the last errors, never more than 20", async () => {
  const { problemBody } = await import("./model/problemReport.ts");
  const errors = Array.from({ length: 25 }, (_, n) => clientError("fetch", `e${n}`, "", 0, AT));
  const body = problemBody({
    where: "exam",
    type: "picture_missing",
    message: `  ${"x".repeat(1200)}  `,
    attemptId: "a1",
    questionNumber: 4,
    language: "ar",
    errors,
    env: { userAgent: "Synthetic", screen: { width: 1280.4, height: 800 }, online: false },
  });
  assert.equal(body.message.length, 1000);
  assert.equal(body.attempt_id, "a1");
  assert.deepEqual(
    { ...body.context, client_errors: body.context.client_errors.length },
    {
      question_number: 4,
      language: "ar",
      browser: "Synthetic",
      screen: "1280x800",
      online: false,
      client_errors: 20,
    },
  );
  assert.equal(body.context.client_errors[0].message, "e5");
  const list = problemBody({
    where: "exam_list",
    type: "other",
    message: "",
    language: "en",
    errors: [],
    env: {},
  });
  assert.equal("attempt_id" in list, false);
  assert.equal("question_number" in list.context, false);
  assert.equal(list.context.online, null);
  assert.equal(list.context.screen, "");
});
