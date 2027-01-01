import assert from "node:assert/strict";
import test from "node:test";
import { columnQuery } from "../../admin-dashboard/src/features/auction-houses/model/column-page.ts";
import { HouseError } from "../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  auctionFailure,
  auctionFilePath,
  auctionShotPath,
  checkAuctionAsk,
  checkAuctionBid,
  checkAuctionCall,
  checkAuctionFile,
  checkAuctionHandIn,
  checkAuctionShot,
  checkAuctionUpload,
  MAX_BID_FILES,
  MAX_UPLOAD_BYTES,
  pictureType,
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
    ["GET", `/houses/${item}/columns/c2`],
    ["GET", `/houses/${item}/columns/c_2-a?start=50`],
    ["GET", `/houses/${item}/columns/c2${columnQuery({ q: "أحمر & (1)", holder: task, label: "a/b", priority: "high", due: "week", blocked: true, kind: "part", sort: "status", descending: true }, 100)}`],
    ["GET", `/houses/${item}/columns/c2?holder=none`],
    ["GET", `/tasks/${task}`],
    ["POST", `/tasks/${task}/move`, { column_id: item }],
    ["POST", `/tasks/${task}/checklist`, { title: "Check" }],
    ["PATCH", `/tasks/${task}/checklist/${item}`, { done: true }],
    ["DELETE", `/tasks/${task}/checklist/${item}`],
    ["POST", `/tasks/${task}/comments`, { body: "Hello" }],
    ["GET", `/tasks/${task}/comments/${item}/history`],
    ["PATCH", `/tasks/${task}/comments/${item}`, { body: "Update", revision: 0 }],
    ["POST", `/tasks/${task}/extension`, { date_requested: "2027-02-02", reason: "Waiting" }],
    ["POST", `/tasks/${task}/block`, { reason: "Waiting" }],
    ["POST", `/tasks/${task}/unblock`, {}],
    ["GET", "/auctions"],
    ["GET", `/auctions/${task}`],
    ["POST", `/auctions/${task}/withdraw`, {}],
    ["GET", `/place/${task}`],
    ["GET", `/shares/${task}`],
    ["POST", `/shares/${task}/offers`, { offers: [{ employee_id: item, percent: 30, job: "Photos" }, { employee_id: task, percent: 0, job: null }] }],
    ["DELETE", `/shares/${task}/offers/${item}`],
    ["POST", `/shares/${task}/plan`, { version: "a".repeat(64), points: 50, crew: null }],
    ["POST", `/shares/${task}/plan`, { version: "a".repeat(64), points: 50, crew: { lead_job: "Build", members: [{ employee_id: item, job: "Test", percent: 40 }] } }],
    ["POST", `/auctions/${task}/invitations/${item}/replace`, { replacement: null }],
    ["POST", `/auctions/${task}/invitations/${item}/replace`, { replacement: task }],
    ["GET", "/offers"],
    ["POST", `/offers/${task}/accept`, { share_id: item, points: 16.5 }],
    ["POST", `/offers/${task}/decline`, { share_id: item, reason: null }],
    ["POST", `/tasks/${task}/tickets/${item}/reply`, { body: "Done", action: "fixed" }],
    ["GET", "/requests"],
    ["GET", `/requests?before=${encodeURIComponent(`2026-12-27T10:00:00Z_${item}`)}`],
    ["GET", "/requests/form"],
    ["GET", `/requests/${task}`],
    ["POST", `/requests/${task}/withdraw`, {}],
    ["POST", `/requests/${task}/accept`, { version: 2 }],
    ["POST", `/requests/${task}/refuse`, { version: 2, reason: "Too few points" }],
    ["GET", "/points"],
    ["GET", `/points/history?before=${encodeURIComponent(`2026-12-27T10:00:00Z_${item}`)}`],
    ["GET", "/leaderboard"],
    ["GET", `/leaderboard?period=2026-12&house_id=${item}`],
    ["GET", `/leaderboard?house_id=${item}`],
    ["GET", "/statistics?period=all"],
    ["GET", "/statistics?everyone=true"],
    ["GET", `/statistics?period=2026-12&house_id=${item}&everyone=true`],
    ["GET", `/statistics/${task}?period=all`],
    ["GET", "/reviews"],
    ["GET", `/reviews/${task}`],
    ["POST", `/reviews/${task}/accept`, { submission_id: item, step_id: task, bonus_percent: 10, bonus_reason: "Fast", creative: true }],
    ["POST", `/reviews/${task}/tickets`, { submission_id: item, title: "Sound", body: "Too quiet" }],
    ["POST", `/reviews/${task}/tickets/${item}/reply`, { body: null, action: "close" }],
    ["GET", `/reviews/${task}/screenshots`],
    ["GET", `/reviews/${task}/screenshots?before=${encodeURIComponent(`2026-12-27T10:00:00.123456Z_${item}`)}`],
    ["GET", "/notices/list"],
    ["GET", `/notices/list?before=${encodeURIComponent(`2026-12-27T10:00:00Z_${item}`)}`],
    ["POST", "/notices/seen", { task_id: task }],
    ["POST", "/notices/seen", { notice_id: item }],
    ["POST", "/notices/seen", { all: true }],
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
    ["GET", "/leaderboard?period=2026"],
    ["GET", "/leaderboard?everyone=true"],
    ["GET", `/statistics/${task}?everyone=true`],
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
    ["DELETE", `/tasks/${task}/comments/${item}`],
    ["GET", `/tasks/${task}/comments/other/history`],
    ["POST", `/tasks/${task}/extension/approve`, { approve:true }],
    // A column's page: its own words only.
    ["GET", `/houses/${item}/columns/../x`],
    ["GET", `/houses/x/columns/c2`],
    ["GET", `/houses/${item}/columns/c2?`],
    ["GET", `/houses/${item}/columns/c2?sort=price`],
    ["GET", `/houses/${item}/columns/c2?q=a#b`],
    ["GET", `/houses/${item}/columns/c2?q=a&house_id=${task}`],
    ["GET", `/houses/${item}/columns/c2?holder=ana`],
    ["POST", `/houses/${item}/columns/c2`, {}],
    // The managers' own.
    ["GET", `/${item}/columns/c2`],
    // A bid and its files have their own channel, and files are saved through the save dialog.
    ["POST", `/auctions/${task}/bid`, { points: 5 }],
    ["GET", `/auctions/${task}/attachments/${item}/file`],
    ["GET", `/auctions/${task}/bid/files/${item}`],
    // A request and its files have their own channel too, and a manager's answer has none here.
    ["POST", "/requests", { title: "x" }],
    ["GET", `/requests/${task}/files/${item}`],
    ["POST", `/requests/${task}/answer`, { version: 1, title: "x", points: 5 }],
    ["POST", `/requests/${task}/decline`, { version: 1, reason: "x" }],
    ["POST", `/requests/${task}/accept`, {}],
    ["POST", `/requests/${task}/accept`, { version: 1.5 }],
    ["POST", `/requests/${task}/refuse`, { version: 1 }],
    ["GET", "/requests?state=waiting"],
    // The managers' side of an auction.
    ["GET", `/tasks/${task}/bids`],
    ["POST", `/tasks/${task}/award`, {}],
    ["POST", `/tasks/${task}/auction/close`, {}],
    ["GET", "/auctions?house_id=1"],
    ["GET", "/place/x"],
    ["GET", `/auctions/${task}/withdraw`],
    ["PUT", `/tasks/${task}/shares`, { shares: [], reason: "x" }],
    ["POST", `/tasks/${task}/shares/${item}/decide`, { approve: true }],
    ["POST", `/tasks/${task}/skip-step`, { step_id: item, reason: "x" }],
    // The work and its files have their own channel, and so do pictures.
    ["POST", `/tasks/${task}/hand-in`, { note: "Done" }],
    ["GET", `/reviews/${task}/screenshots/${item}/file`],
    ["GET", `/reviews/${task}/screenshots?before=a&x=1`],
    ["GET", `/reviews/${task}/screenshots?before=`],
    ["GET", "/notices/list?before=../x"],
    ["GET", "/reviews?all=1"],
    // Bodies that are not what the contract says.
    ["POST", `/shares/${task}/plan`, { version: "", points: 50, crew: null }],
    ["POST", `/shares/${task}/plan`, { version: "0".repeat(64), points: 101, crew: null }],
    ["POST", `/shares/${task}/plan`, { version: "0".repeat(64), points: 50, crew: {} }],
    ["POST", `/auctions/${task}/invitations/${item}/replace`, { replacement: "" }],
    ["POST", `/shares/${task}/offers`, { offers: [] }],
    ["POST", `/shares/${task}/offers`, { offers: [{ employee_id: item, percent: 100, job: null }] }],
    ["POST", `/shares/${task}/offers`, { offers: [{ employee_id: item, percent: 12.5, job: null }] }],
    ["POST", `/offers/${task}/accept`, { share_id: item, points: "16.5" }],
    ["POST", `/tasks/${task}/tickets/${item}/reply`, { body: null, action: null }],
    ["POST", `/tasks/${task}/tickets/${item}/reply`, { body: "x", action: "delete" }],
    ["POST", `/reviews/${task}/accept`, { submission_id: item, bonus_percent: 0, bonus_reason: null, creative: false }],
    ["POST", `/reviews/${task}/tickets`, { submission_id: item, title: "", body: "x" }],
    ["POST", "/notices/seen", { all: false }],
    ["POST", "/notices/seen", { all: true, task_id: task }],
    ["POST", "/notices/seen", {}],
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
  assert.equal(path("request"), `/requests/${task}/files/${item}`);
  assert.equal(path("bid"), `/auctions/${task}/bid/files/${item}`);
  assert.equal(path("review"), `/reviews/${task}/files/${item}`);
  const delivered = (source: string, submissionId?: string) => checkAuctionFile({ source, taskId: task, attachmentId: item, submissionId, name: "a" });
  assert.equal(auctionFilePath(delivered("review", task)!), `/reviews/${task}/submissions/${task}/files/${item}`);
  assert.equal(auctionFilePath(delivered("delivery", task)!), `/tasks/${task}/submissions/${task}/files/${item}`);
  assert.equal(delivered("delivery"), null);
  assert.equal(delivered("review", "../x"), null);
  assert.equal(delivered("task", task), null);
  assert.equal(delivered("constructor"), null);
});

test("answers about points and acceptance carry only their own fields", () => {
  const body = { share_id: item, points: 16.5 };
  assert.deepEqual(checkAuctionCall({ method: "POST", path: `/offers/${task}/accept`, body: { ...body, employee_id: task } })?.body, body);
  const offer = { employee_id: item, percent: 30, job: null };
  assert.deepEqual(checkAuctionCall({ method: "POST", path: `/shares/${task}/offers`, body: { offers: [{ ...offer, state: "accepted" }] } })?.body, { offers: [offer] });
});

test("handing in is bounded like a bid", () => {
  const file = { name: "C:\\work\\film.mp4", type: "video/mp4", bytes: new Uint8Array([1]) };
  const work = { taskId: task, delivery: { note: "Done", creativity: null }, files: [file] };
  assert.deepEqual(checkAuctionHandIn({ ...work, delivery: { ...work.delivery, state: "accepted" } }), { ...work, files: [{ ...file, name: "film.mp4" }] });
  assert.equal(checkAuctionHandIn({ ...work, delivery: { note: "x".repeat(8001), creativity: null } }), null);
  assert.equal(checkAuctionHandIn({ ...work, delivery: { note: "Done" } }), null);
  assert.equal(checkAuctionHandIn({ ...work, files: Array(MAX_BID_FILES + 1).fill(file) }), null);
  assert.equal(checkAuctionHandIn({ ...work, files: [{ ...file, bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) }] }), null);
  assert.equal(checkAuctionHandIn({ ...work, taskId: "x" }), null);
});

test("a screenshot has one route for each size, and only pictures are shown", () => {
  const shot = { taskId: task, shotId: item, size: "thumbnail" };
  assert.equal(auctionShotPath(checkAuctionShot(shot)!), `/reviews/${task}/screenshots/${item}/thumbnail`);
  assert.equal(checkAuctionShot({ ...shot, size: "../file" }), null);
  assert.equal(checkAuctionShot({ ...shot, shotId: "x" }), null);
  assert.equal(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(pictureType(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "image/png");
  assert.equal(pictureType(new TextEncoder().encode("RIFF0000WEBPVP8 ")), "image/webp");
  assert.equal(pictureType(new TextEncoder().encode("<html>")), null);
  assert.equal(pictureType(new Uint8Array()), null);
});

test("a bid is rebuilt from its own fields and its files are bounded", () => {
  const bid = { points: 12.5, units: null, unit_points: null, take_fewer: null, parts: null, proposed_deadline: "2027-01-05", deadline_reason: "Exams", proposal: "I did two of these", link: null };
  const file = { name: "..\\..\\work.pdf", type: "application/pdf", bytes: new Uint8Array([1]) };
  const input = { taskId: task, bid, files: [file] };
  const member = { employee_id: item, percent: 25, job: "Testing" };
  const crew = { lead_job: "Design", members: [{...member, state: "accepted"}] };
  assert.equal(checkAuctionBid({...input,bid:{...bid,crew}}),null);
  assert.deepEqual(checkAuctionBid({...input, bid: {...bid,points:12,crew}})?.bid.crew, {lead_job:"Design", members:[member]});
  assert.equal(checkAuctionBid({...input,bid:{...bid,points:12,crew:{...crew,members:[{...member,percent:120}]}}}),null);
  assert.equal(checkAuctionCall({method:"GET",path:"/task-history?offset=0&employee_id="+item}),null);
  assert.ok(checkAuctionCall({method:"GET",path:"/task-history?offset=25"}));
  assert.ok(checkAuctionCall({method:"GET",path:"/task-history?offset=25&period=2026-12"}));
  for (const period of ["2026-13", "2026-01&employee_id="+item, "2026", "all&house=1"]) {
    assert.equal(checkAuctionCall({method:"GET",path:"/task-history?offset=0&period="+period}),null);
  }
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

test("a request is rebuilt from its own fields, and what was left out stays out", () => {
  const file = { name: "..\\..\\photo.jpg", type: "image/jpeg", bytes: new Uint8Array([1]) };
  const request = {
    house_id: item, title: "Fix the sign", points: 12.5, description: "By the lift", start_date: "2027-01-02", deadline: "2027-01-05", estimated_minutes: 90,
    labels: ["print"], priority: "high", metrics: [{ metric_id: "speed", score: 7 }], checklist: ["One"],
  };
  assert.deepEqual(checkAuctionAsk({ request: { ...request, status: "active", employee_id: task }, files: [file] }), { request, files: [{ ...file, name: "photo.jpg" }] });
  const least = { house_id: item, title: "Fix the sign" };
  assert.deepEqual(checkAuctionAsk({ request: least, files: [] }), { request: least, files: [] });
  const wrong: object[] = [
    { house_id: "x" }, { title: " " }, { title: "x".repeat(256) }, { points: 0 }, { points: "5" }, { description: "x".repeat(1001) }, { deadline: "soon" },
    { estimated_minutes: 1.5 }, { labels: ["x".repeat(41)] }, { labels: "print" }, { priority: "now" }, { metrics: [{ metric_id: "speed", score: 11 }] },
    { checklist: [""] }, { checklist: Array(101).fill("x") },
  ];
  for (const change of wrong) assert.equal(checkAuctionAsk({ request: { ...request, ...change }, files: [] }), null, JSON.stringify(change).slice(0, 80));
  assert.equal(checkAuctionAsk({ request, files: Array(MAX_BID_FILES + 1).fill(file) }), null);
  assert.equal(checkAuctionAsk({ request }), null);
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
  const pictures: unknown[] = [];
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
    auctionAsk: async (asked) =>
      checkAuctionAsk(asked)
        ? { success: true, data: { task_id: task, title: asked.request.title, count: asked.files.length } }
        : { success: false, code: "INVALID_REQUEST", message: "Refused", details: {} },
    async auctionSaveFile(file) {
      saved.push(checkAuctionFile(file)?.source);
      return { success: true, data: null };
    },
    auctionHandIn: async (work) =>
      checkAuctionHandIn(work)
        ? { success: true, data: { id: work.taskId, note: work.delivery.note, count: work.files.length } }
        : { success: false, code: "INVALID_REQUEST", message: "Refused", details: {} },
    async auctionScreenshot(shot) {
      pictures.push(checkAuctionShot(shot)?.size);
      return { success: true, data: shot.size === "file" ? new TextEncoder().encode("<html>") : new Uint8Array([0xff, 0xd8, 0xff]) };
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
  // Each of these throws if the bridge would refuse it.
  await client.shareBoard(task);
  await client.offerShares(task, [{ employee_id: item, percent: 30, job: null }]);
  await client.dropOffer(task, item);
  await client.offers();
  await client.acceptShare(task, { share_id: item, points: 16.5 });
  await client.declineShare(task, { share_id: item, reason: "Busy" });
  await client.replyToTicket(task, item, { body: "Done", action: "fixed" });
  await client.points();
  await client.seen(task);
  await client.notices!();
  await client.notices!(`2026-12-27T10:00:00Z_${item}`);
  await client.noticesSeen!({ notice_id: item });
  await client.noticesSeen!({ all: true });
  await client.reviews();
  await client.review(task);
  await client.acceptWork(task, { submission_id: item, step_id: item, bonus_percent: 0, bonus_reason: null, creative: false });
  await client.openTicket(task, { submission_id: item, title: "Sound", body: "Too quiet" });
  await client.replyAsReviewer(task, item, { body: null, action: "close" });
  await client.reviewShots(task, `2026-12-27T10:00:00Z_${item}`);
  assert.equal(seen.length, 33);
  await client.requests();
  await client.requests(`2026-12-27T10:00:00Z_${item}`);
  await client.requestForm();
  await client.request(task);
  await client.withdrawRequest(task);
  await client.acceptRequest(task, 2);
  await client.refuseRequest(task, 2, null);
  assert.equal(seen.length, 40);
  assert.deepEqual(await client.askForTask({ house_id: item, title: "Fix the sign", estimated_minutes: null }, [new File(["x"], "a.pdf")]), { task_id: task, title: "Fix the sign", count: 1 });
  assert.deepEqual(await client.handIn(task, { note: "Done", creativity: null }, [new File(["x"], "a.pdf")]), { id: task, note: "Done", count: 1 });
  const picture = await client.reviewShot(task, item, "thumbnail");
  assert.match(picture, /^blob:/);
  URL.revokeObjectURL(picture);
  await assert.rejects(client.reviewShot(task, item, "file"), (error) => error instanceof HouseError && error.code === "NOT_A_PICTURE");
  assert.deepEqual(pictures, ["thumbnail", "file"]);
  await client.openFile(task, item, "a.pdf");
  await client.openAuctionFile(task, item, "a.pdf");
  await client.openBidFile(task, item, "a.pdf");
  await client.openDeliveryFile(task, item, item, "a.pdf");
  await client.openReviewFile(task, null, item, "a.pdf");
  await client.openReviewFile(task, item, item, "a.pdf");
  await client.openRequestFile(task, item, "a.pdf");
  assert.deepEqual(saved, ["task", "auction", "bid", "delivery", "review", "review", "request"]);
  const bid = { points: 5, units: null, unit_points: null, take_fewer: null, parts: null, proposed_deadline: null, deadline_reason: null, proposal: null, link: null };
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

test("a bid leaves with exactly one kind of price", () => {
  const rest = { proposed_deadline: null, deadline_reason: null, proposal: null, link: null };
  const none = { points: null, units: null, unit_points: null, take_fewer: null, parts: null };
  const check = (price: object) => checkAuctionBid({ taskId: task, bid: { ...none, ...rest, ...price }, files: [] })?.bid;
  const quantity = { ...none, units: 300, unit_points: 0.15, take_fewer: true };
  const parts = { ...none, parts: [{ part_id: item, points: 20, proposed_deadline: "2027-01-22" }] };
  assert.deepEqual(check(quantity), { ...quantity, ...rest });
  assert.deepEqual(check(parts), { ...parts, ...rest });
  assert.deepEqual(check({ parts: [{ ...parts.parts[0], note: "x" }] }), { ...parts, ...rest }, "nothing extra leaves");
  for (const price of [
    {}, { ...quantity, points: 45 }, { ...parts, units: 3, unit_points: 1 }, { units: 3 }, { units: 1.5, unit_points: 1 }, { units: 0, unit_points: 1 },
    { ...quantity, take_fewer: "yes" }, { points: 5, take_fewer: true }, { parts: [] }, { parts: [{ part_id: "x", points: 5, proposed_deadline: null }] },
    { parts: [{ part_id: item, points: 0, proposed_deadline: null }] }, { parts: [{ part_id: item, points: 5, proposed_deadline: "soon" }] },
  ]) assert.equal(check(price), undefined, JSON.stringify(price));
});
