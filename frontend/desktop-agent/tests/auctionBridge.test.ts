import assert from "node:assert/strict";
import test from "node:test";
import { HouseError } from "../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  auctionFailure,
  auctionFilePath,
  checkAuctionBid,
  checkAuctionCall,
  checkAuctionFile,
  checkAuctionUpload,
  MAX_BID_FILES,
  MAX_UPLOAD_BYTES,
  safeFileName,
} from "../electron/services/auctionBridge.ts";
import { createAuctionClient, type AuctionHost } from "../src/ui/auctions/auctionClient.ts";

const task = "11111111-1111-4111-8111-111111111111";
const item = "22222222-2222-4222-8222-222222222222";

test("only the contract's tracker routes are allowed", () => {
  const allowed: [string, string, object?][] = [
    ["GET", "/status"],
    ["GET", "/work"],
    ["GET", `/work?house_id=${item}`],
    ["GET", `/tasks/${task}`],
    ["POST", `/tasks/${task}/move`, { column_id: item }],
    ["POST", `/tasks/${task}/checklist`, { title: "Check" }],
    ["PATCH", `/tasks/${task}/checklist/${item}`, { done: true }],
    ["DELETE", `/tasks/${task}/checklist/${item}`],
    ["POST", `/tasks/${task}/comments`, { body: "Hello" }],
    ["POST", `/tasks/${task}/block`, { reason: "Waiting" }],
    ["POST", `/tasks/${task}/unblock`, {}],
    ["GET", "/auctions"],
    ["GET", `/auctions/${task}`],
    ["POST", `/auctions/${task}/withdraw`, {}],
    ["GET", `/place/${task}`],
  ];
  for (const [method, path, body] of allowed) {
    assert.deepEqual(checkAuctionCall({ method, path, ...(body && { body }) }), { method, path, ...(body && { body }) });
  }
  const refused: [string, string, object?][] = [
    ["POST", "/status", {}],
    ["get", "/status"],
    ["GET", "/status/"],
    ["GET", "/status\n"],
    ["GET", "/focus"],
    ["PUT", "/focus", { task_id: task }],
    ["GET", "/work?house_id=1"],
    ["GET", `/work?house_id=${item}&x=1`],
    ["GET", "/tasks/not-an-id"],
    ["GET", `/tasks/${task}/../../../me/profile`],
    ["GET", `/tasks/${task}/attachments/${item}/file`],
    ["POST", `/tasks/${task}/dependencies`, {}],
    ["DELETE", `/tasks/${task}`],
    ["GET", "https://example.com/status"],
    ["GET", "/status", { a: 1 }],
    ["POST", `/tasks/${task}/comments`],
    // A bid and its files have their own channel, and files are saved through the save dialog.
    ["POST", `/auctions/${task}/bid`, { points: 5 }],
    ["GET", `/auctions/${task}/attachments/${item}/file`],
    ["GET", `/auctions/${task}/bid/files/${item}`],
    // The managers' side of an auction.
    ["GET", `/tasks/${task}/bids`],
    ["POST", `/tasks/${task}/award`, {}],
    ["POST", `/tasks/${task}/auction/close`, {}],
    ["GET", "/auctions?house_id=1"],
    ["GET", "/place/x"],
    ["GET", `/auctions/${task}/withdraw`],
  ];
  for (const [method, path, body] of refused) {
    assert.equal(checkAuctionCall({ method, path, ...(body && { body }) }), null, `${method} ${path}`);
  }
  for (const input of [null, "GET", [], {}, { method: "GET", path: 1 }]) assert.equal(checkAuctionCall(input), null);
  assert.equal(checkAuctionCall({ method: "POST", path: `/tasks/${task}/comments`, body: [] }), null);
  assert.equal(checkAuctionCall({ method: "POST", path: `/tasks/${task}/comments`, body: { body: "x".repeat(40_000) } }), null);
});

test("uploads are bounded and files get a plain name", () => {
  const file = { taskId: task, name: "..\\..\\plan.pdf", type: "application/pdf", bytes: new Uint8Array([1]) };
  assert.equal(checkAuctionUpload(file)?.name, "plan.pdf");
  assert.equal(checkAuctionUpload({ ...file, type: "a\r\nX: y" })?.type, "application/octet-stream");
  assert.equal(checkAuctionUpload({ ...file, taskId: "1" }), null);
  assert.equal(checkAuctionUpload({ ...file, bytes: new Uint8Array() }), null);
  assert.equal(checkAuctionUpload({ ...file, bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) }), null);
  assert.equal(checkAuctionUpload({ ...file, bytes: "text" }), null);
  assert.deepEqual(checkAuctionFile({ source: "task", taskId: task, attachmentId: item, name: "a/b:c.txt" }), {
    source: "task", taskId: task, attachmentId: item, name: "b_c.txt",
  });
  assert.equal(checkAuctionFile({ source: "task", taskId: task, attachmentId: "x", name: "a" }), null);
  assert.equal(checkAuctionFile({ taskId: task, attachmentId: item, name: "a" }), null);
  assert.equal(checkAuctionFile({ source: "../me", taskId: task, attachmentId: item, name: "a" }), null);
  assert.equal(safeFileName("con.txt"), "_con.txt");
  assert.equal(safeFileName("  .. "), "attachment");
  assert.equal(safeFileName("photo\u202egpj.exe"), "photogpj.exe");
  assert.equal(safeFileName("خطة العمل.pdf"), "خطة العمل.pdf");
});

test("each kind of file has its own route", () => {
  const path = (source: string) => auctionFilePath(checkAuctionFile({ source, taskId: task, attachmentId: item, name: "a" })!);
  assert.equal(path("task"), `/tasks/${task}/attachments/${item}/file`);
  assert.equal(path("auction"), `/auctions/${task}/attachments/${item}/file`);
  assert.equal(path("bid"), `/auctions/${task}/bid/files/${item}`);
});

test("a bid is rebuilt from its own fields and its files are bounded", () => {
  const bid = { points: 12.5, proposed_deadline: "2027-01-05", deadline_reason: "Exams", proposal: "I did two of these", link: null };
  const file = { name: "..\\..\\work.pdf", type: "application/pdf", bytes: new Uint8Array([1]) };
  const input = { taskId: task, bid, files: [file] };
  assert.deepEqual(checkAuctionBid({ ...input, bid: { ...bid, employee_id: item } }), { taskId: task, bid, files: [{ ...file, name: "work.pdf" }] });
  assert.deepEqual(checkAuctionBid({ ...input, files: [] })?.files, []);
  assert.equal(checkAuctionBid({ ...input, files: Array(MAX_BID_FILES).fill(file) })?.files.length, MAX_BID_FILES);
  assert.equal(checkAuctionBid({ ...input, files: Array(MAX_BID_FILES + 1).fill(file) }), null);
  assert.equal(checkAuctionBid({ ...input, files: [{ ...file, bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) }] }), null);
  assert.equal(checkAuctionBid({ ...input, files: [file, { ...file, bytes: new Uint8Array() }] }), null);
  assert.equal(checkAuctionBid({ ...input, files: undefined }), null);
  assert.equal(checkAuctionBid({ ...input, taskId: "../x" }), null);
  const wrong: object[] = [
    { points: "12" }, { points: 0 }, { points: -1 }, { points: Number.NaN }, { points: 1_000_001 },
    { proposed_deadline: "tomorrow" }, { proposed_deadline: undefined }, { proposal: "x".repeat(4001) }, { link: 5 },
  ];
  for (const change of wrong) assert.equal(checkAuctionBid({ ...input, bid: { ...bid, ...change } }), null, JSON.stringify(change));
});

test("server errors keep their code and details", () => {
  const error = { code: "WRONG_COLUMN", message: "Not allowed.", details: { column: "Review" } };
  const expected = { success: false, ...error };
  assert.deepEqual(auctionFailure({ response: { data: { error } } }, "Failed."), expected);
  const bytes = new TextEncoder().encode(JSON.stringify({ error }));
  assert.deepEqual(auctionFailure({ response: { data: bytes } }, "Failed."), expected);
  assert.deepEqual(auctionFailure(new Error("private detail"), "Failed."), {
    success: false, code: "NETWORK", message: "Failed.", details: {},
  });
  assert.equal(auctionFailure({ response: { data: "<html>" } }, "Failed.").code, "UNKNOWN");
});

test("the client names routes the bridge allows and rethrows HouseError", async () => {
  const seen: unknown[] = [];
  const focused: unknown[] = [];
  const saved: unknown[] = [];
  const host: AuctionHost = {
    async auctionCall(call) {
      seen.push(call);
      return checkAuctionCall(call)
        ? { success: true, data: { id: task } }
        : { success: false, code: "INVALID_REQUEST", message: "Refused", details: {} };
    },
    auctionUpload: async (file) =>
      checkAuctionUpload(file)
        ? { success: false, code: "ATTACHMENT_TYPE", message: "Not this type", details: { allowed: ["pdf"] } }
        : { success: false, code: "INVALID_REQUEST", message: "Refused", details: {} },
    auctionSendBid: async (bid) =>
      checkAuctionBid(bid)
        ? { success: true, data: { task_id: bid.taskId, count: bid.files.length } }
        : { success: false, code: "INVALID_REQUEST", message: "Refused", details: {} },
    async auctionSaveFile(file) {
      saved.push(checkAuctionFile(file)?.source);
      return { success: true, data: null };
    },
    async setCurrentTask(id) {
      focused.push(id);
      return id ? { success: true } : { success: false, message: "No active session is available." };
    },
  };
  const client = createAuctionClient(host);
  await client.work();
  await client.work(item);
  await client.task(task);
  await client.move(task, item);
  await client.addItem(task, "One");
  await client.changeItem(task, item, {});
  await client.removeItem(task, item);
  await client.comment(task, "Hello");
  await client.block(task, "Waiting");
  await client.unblock(task);
  await client.auctions();
  await client.auction(task);
  await client.withdrawBid(task);
  await client.place(task);
  assert.equal(seen.length, 14);
  await client.openFile(task, item, "a.pdf");
  await client.openAuctionFile(task, item, "a.pdf");
  await client.openBidFile(task, item, "a.pdf");
  assert.deepEqual(saved, ["task", "auction", "bid"]);
  const bid = { points: 5, proposed_deadline: null, deadline_reason: null, proposal: null, link: null };
  assert.deepEqual(await client.sendBid(task, bid, [new File(["x"], "a.pdf")]), { task_id: task, count: 1 });
  await assert.rejects(client.sendBid(task, bid, [new File([], "a.pdf")]), (error) => error instanceof HouseError && error.code === "EMPTY_ATTACHMENT");
  await assert.rejects(
    client.sendBid(task, bid, Array.from({ length: MAX_BID_FILES + 1 }, () => new File(["x"], "a.pdf"))),
    (error) => error instanceof HouseError && error.code === "TOO_MANY_FILES",
  );
  await client.setFocus(task);
  await assert.rejects(client.setFocus(null), (error) => error instanceof HouseError && /No active session/.test(error.message));
  assert.deepEqual(focused, [task, null]);
  await assert.rejects(client.task("nope"), (error) => error instanceof HouseError && error.code === "INVALID_REQUEST");
  await assert.rejects(
    client.attach(task, new File(["x"], "a.exe")),
    (error) => error instanceof HouseError && error.code === "ATTACHMENT_TYPE" && Array.isArray(error.details.allowed),
  );
});
