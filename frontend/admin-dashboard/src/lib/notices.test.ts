import assert from "node:assert/strict";
import test from "node:test";
import { mapNotice, noticeTarget, unreadNotices } from "./notices.ts";

const row = {
  id: "n1",
  task_id: "t1",
  type: "house_awarded",
  title: "Awarded",
  message: "Start when ready",
  title_ar: "رست عليك",
  message_ar: "ابدأ",
  read_at: null,
  created_at: "2026-12-30T10:00:00Z",
};

test("a notice carries its words, its task and nothing about approvals", () => {
  assert.deepEqual(mapNotice(row), {
    id: "n1",
    taskId: "t1",
    type: "house_awarded",
    title: "Awarded",
    message: "Start when ready",
    titleAr: "رست عليك",
    messageAr: "ابدأ",
    readAt: undefined,
    createdAt: "2026-12-30T10:00:00Z",
  });
  // A server that still sends the old request does not bring it back.
  const before = { ...row, workflow_request_id: "w1", workflow_request: { status: "pending" } };
  assert.deepEqual(mapNotice(before), mapNotice(row));
});

test("unread notices are the ones without a reading time", () => {
  const read = { ...row, id: "n2", read_at: "2026-12-30T11:00:00Z" };
  assert.equal(unreadNotices([row, read].map(mapNotice)), 1);
  assert.equal(unreadNotices([]), 0);
});

test("house notices still open the right page", () => {
  const opens = (type: string, taskId: string | undefined = "t1") => noticeTarget({ type, taskId });
  assert.deepEqual(opens("house_auction_closed"), { opens: "bids", taskId: "t1" });
  assert.deepEqual(opens("house_review_waiting"), { opens: "review", taskId: "t1" });
  assert.deepEqual(opens("house_requested"), { opens: "request", taskId: "t1" });
  assert.deepEqual(opens("house_awarded"), { opens: "task", taskId: "t1" });
  assert.deepEqual(opens("house_strike"), { opens: "strikes" });
  assert.deepEqual(noticeTarget({ type: "house_ban_lifted" }), { opens: "strikes" });
  assert.equal(noticeTarget({ type: "house_awarded" }), null);
});

test("profile, job description and old task notices open no task", () => {
  for (const type of ["profile_correction_requested", "job_description_ready", "task_assigned"])
    assert.equal(noticeTarget({ type, taskId: "t1" }), null, type);
});
