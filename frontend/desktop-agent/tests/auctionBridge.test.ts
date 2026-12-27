import assert from "node:assert/strict";
import test from "node:test";
import { HouseError } from "../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  auctionFailure,
  checkAuctionCall,
  checkAuctionFile,
  checkAuctionUpload,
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
  assert.deepEqual(checkAuctionFile({ taskId: task, attachmentId: item, name: "a/b:c.txt" }), {
    taskId: task, attachmentId: item, name: "b_c.txt",
  });
  assert.equal(checkAuctionFile({ taskId: task, attachmentId: "x", name: "a" }), null);
  assert.equal(safeFileName("con.txt"), "_con.txt");
  assert.equal(safeFileName("  .. "), "attachment");
  assert.equal(safeFileName("photo\u202egpj.exe"), "photogpj.exe");
  assert.equal(safeFileName("خطة العمل.pdf"), "خطة العمل.pdf");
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
    auctionSaveFile: async () => ({ success: true, data: null }),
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
  assert.equal(seen.length, 10);
  await client.openFile(task, item, "a.pdf");
  await client.setFocus(task);
  await assert.rejects(client.setFocus(null), (error) => error instanceof HouseError && /No active session/.test(error.message));
  assert.deepEqual(focused, [task, null]);
  await assert.rejects(client.task("nope"), (error) => error instanceof HouseError && error.code === "INVALID_REQUEST");
  await assert.rejects(
    client.attach(task, new File(["x"], "a.exe")),
    (error) => error instanceof HouseError && error.code === "ATTACHMENT_TYPE" && Array.isArray(error.details.allowed),
  );
});
