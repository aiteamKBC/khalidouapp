import { columnQuery } from "../../../../admin-dashboard/src/features/auction-houses/model/column-page.ts";
import { HouseError } from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import type {
  Accepted,
  AuctionDetail,
  Auctions,
  ColumnPage,
  EmployeeClient,
  EmployeeStatus,
  HouseNotices,
  Leaderboard,
  MyPoints,
  MyWork,
  Offers,
  OwnRequest,
  OwnRequests,
  PersonStatistics,
  Place,
  PointHistory,
  RequestForm,
  ReviewDetail,
  ReviewQueue,
  ReviewShots,
  ShareBoard,
  Statistics,
  TaskDetail,
} from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  MAX_BID_FILES,
  MAX_UPLOAD_BYTES,
  pictureType,
  type AuctionAsk,
  type AuctionBid,
  type AuctionCall,
  type AuctionFile,
  type AuctionHandIn,
  type AuctionResult,
  type AuctionShot,
  type AuctionUpload,
} from "../../../electron/services/auctionBridge.ts";

/** The part of `window.khaliduo` the shared employee screens need. */
export type AuctionHost = {
  auctionCall: (call: AuctionCall) => Promise<AuctionResult>;
  auctionUpload: (file: AuctionUpload) => Promise<AuctionResult>;
  auctionSendBid: (bid: AuctionBid) => Promise<AuctionResult>;
  auctionAsk: (asked: AuctionAsk) => Promise<AuctionResult>;
  auctionSaveFile: (file: AuctionFile) => Promise<AuctionResult>;
  auctionHandIn: (work: AuctionHandIn) => Promise<AuctionResult>;
  /** The picture's bytes. */
  auctionScreenshot: (shot: AuctionShot) => Promise<AuctionResult>;
  setCurrentTask: (taskId: string | null) => Promise<{ success: boolean; message?: string }>;
};

function open(result: AuctionResult): unknown {
  if (result.success) return result.data;
  throw new HouseError(result.code, result.message, result.details);
}

/** The main process checks again; this only avoids reading a file that would be refused. */
async function bytesOf(file: File) {
  if (file.size > MAX_UPLOAD_BYTES) throw new HouseError("ATTACHMENT_TOO_LARGE", "Attachments must be 20 MB or smaller.");
  if (!file.size) throw new HouseError("EMPTY_ATTACHMENT", "This file is empty.");
  try {
    return { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch {
    throw new HouseError("FILE_UNREADABLE", `${file.name} could not be read. It may have been moved or deleted.`);
  }
}

export function createAuctionClient(host: AuctionHost): EmployeeClient {
  const call = async <T>(method: AuctionCall["method"], path: string, body?: Record<string, unknown>) =>
    open(await host.auctionCall({ method, path, ...(body && { body }) })) as T;
  const change = (method: AuctionCall["method"], id: string, rest: string, body?: Record<string, unknown>) =>
    call<TaskDetail>(method, `/tasks/${id}/${rest}`, body);
  const save = async (source: AuctionFile["source"], taskId: string, attachmentId: string, name: string, submissionId?: string) => {
    open(await host.auctionSaveFile({ source, taskId, ...(submissionId && { submissionId }), attachmentId, name }));
  };
  const readAll = async (files: File[]) => {
    if (files.length > MAX_BID_FILES) throw new HouseError("TOO_MANY_FILES", `Attach ${MAX_BID_FILES} files at most.`);
    const read = [];
    for (const file of files) read.push(await bytesOf(file));
    return read;
  };
  const older = (before?: string) => (before ? `?before=${encodeURIComponent(before)}` : "");
  /** A month and a house, in the order the main process allows. */
  const over = (period: string | null, houseId: string | null, everyone = false) => {
    const asked = [period && `period=${period}`, houseId && `house_id=${houseId}`, everyone && "everyone=true"].filter(Boolean);
    return asked.length ? `?${asked.join("&")}` : "";
  };
  return {
    auctions: () => call<Auctions>("GET", "/auctions"),
    auction: (id) => call<AuctionDetail>("GET", `/auctions/${id}`),
    async sendBid(id, bid, files) {
      return open(await host.auctionSendBid({ taskId: id, bid, files: await readAll(files) })) as AuctionDetail;
    },
    taskBalance:()=>call<{balance:number}>("GET","/task-balance"),
    workHistory: (offset, period)=>call<import("../../../../admin-dashboard/src/features/auction-houses/model/plan").WorkHistory>("GET",`/task-history?offset=${offset}${period && period !== "all" ? "&period=" + encodeURIComponent(period) : ""}`),
    teammates: (id, search) => call<{id:string; name:string}[]>("GET", `/auctions/${id}/teammates?search=${encodeURIComponent(search)}`),
    replaceInvitation: (id, invite, replacement) =>
      call<AuctionDetail>("POST", `/auctions/${id}/invitations/${invite}/replace`, { replacement }),
    respondToTeam: (id, invite, accept) => call<AuctionDetail>("POST", `/auctions/${id}/invitations/${invite}`, { accept }),
    withdrawBid: (id) => call<AuctionDetail>("POST", `/auctions/${id}/withdraw`, {}),
    openAuctionFile: (id, attachmentId, name) => save("auction", id, attachmentId, name),
    openBidFile: (id, fileId, name) => save("bid", id, fileId, name),
    place: (id) => call<Place>("GET", `/place/${id}`),
    work: (houseId) => call<MyWork>("GET", houseId ? `/work?house_id=${houseId}` : "/work"),
    column: (houseId, columnId, wanted, start) =>
      call<ColumnPage>("GET", `/houses/${houseId}/columns/${encodeURIComponent(columnId)}${columnQuery(wanted, start)}`),
    task: (id) => call<TaskDetail>("GET", `/tasks/${id}`),
    move: (id, columnId) => change("POST", id, "move", { column_id: columnId }),
    addItem: (id, title) => change("POST", id, "checklist", { title }),
    changeItem: (id, itemId, fields) => change("PATCH", id, `checklist/${itemId}`, fields),
    removeItem: (id, itemId) => change("DELETE", id, `checklist/${itemId}`),
    comment: (id, body, _shown, reply_to, mention) =>
      change("POST", id, "comments", { body, reply_to, mention }),
    editComment: (id, comment, body, revision) =>
      change("PATCH", id, `comments/${comment}`, { body, revision }),
    revisions: (id, comment) => call("GET", `/tasks/${id}/comments/${comment}/history`),
    extension: (id, body) => change("POST", id, "extension", { ...body }),
    block: (id, reason, waiting_on) => change("POST", id, "block", { reason, waiting_on }),
    unblock: (id, note) => change("POST", id, "unblock", note ? { note } : {}),
    async attach(id, file) {
      return open(await host.auctionUpload({ taskId: id, ...(await bytesOf(file)) })) as TaskDetail;
    },
    openFile: (id, attachmentId, name) => save("task", id, attachmentId, name),
    choosePlan: (id, version, points, crew) =>
      call<ShareBoard>("POST", `/shares/${id}/plan`, { version, points, crew }),
    shareBoard: (id) => call<ShareBoard>("GET", `/shares/${id}`),
    offerShares: (id, offers) => call<ShareBoard>("POST", `/shares/${id}/offers`, { offers }),
    dropOffer: (id, employeeId) => call<ShareBoard>("DELETE", `/shares/${id}/offers/${employeeId}`),
    offers: () => call<Offers>("GET", "/offers"),
    acceptShare: (id, share) => call<Offers>("POST", `/offers/${id}/accept`, share),
    declineShare: (id, share) => call<Offers>("POST", `/offers/${id}/decline`, share),
    async handIn(id, delivery, files) {
      return open(await host.auctionHandIn({ taskId: id, delivery, files: await readAll(files) })) as TaskDetail;
    },
    openDeliveryFile: (id, submissionId, fileId, name) => save("delivery", id, fileId, name, submissionId),
    replyToTicket: (id, ticketId, body) => change("POST", id, `tickets/${ticketId}/reply`, body),
    requests: (before) => call<OwnRequests>("GET", `/requests${older(before)}`),
    requestForm: () => call<RequestForm>("GET", "/requests/form"),
    async askForTask({ estimated_minutes, ...body }, files) {
      const request = { ...body, ...(typeof estimated_minutes === "number" && { estimated_minutes }) };
      return open(await host.auctionAsk({ request, files: await readAll(files) })) as OwnRequest;
    },
    request: (id) => call<OwnRequest>("GET", `/requests/${id}`),
    withdrawRequest: (id) => call<OwnRequest>("POST", `/requests/${id}/withdraw`, {}),
    acceptRequest: (id, version) => call<OwnRequest>("POST", `/requests/${id}/accept`, { version }),
    refuseRequest: (id, version, reason) => call<OwnRequest>("POST", `/requests/${id}/refuse`, { version, reason }),
    openRequestFile: (id, fileId, name) => save("request", id, fileId, name),
    status: () => call<EmployeeStatus>("GET", "/status"),
    points: () => call<MyPoints>("GET", "/points"),
    pointHistory: (before) => call<PointHistory>("GET", `/points/history${older(before)}`),
    leaderboard: (period, houseId) => call<Leaderboard>("GET", `/leaderboard${over(period, houseId)}`),
    statistics: (period, houseId, everyone) => call<Statistics>("GET", `/statistics${over(period, houseId, everyone)}`),
    personStatistics: (id, period, houseId) => call<PersonStatistics>("GET", `/statistics/${id}${over(period, houseId)}`),
    async seen(id) {
      await call("POST", "/notices/seen", { task_id: id });
    },
    notices: (before) => call<HouseNotices>("GET", `/notices/list${older(before)}`),
    async noticesSeen(what) {
      await call("POST", "/notices/seen", what);
    },
    reviews: () => call<ReviewQueue>("GET", "/reviews"),
    review: (id) => call<ReviewDetail>("GET", `/reviews/${id}`),
    acceptWork: (id, body) => call<Accepted>("POST", `/reviews/${id}/accept`, body),
    openTicket: (id, body) => call<ReviewDetail>("POST", `/reviews/${id}/tickets`, body),
    replyAsReviewer: (id, ticketId, body) => call<ReviewDetail>("POST", `/reviews/${id}/tickets/${ticketId}/reply`, body),
    reviewShots: (id, before) => call<ReviewShots>("GET", `/reviews/${id}/screenshots${older(before)}`),
    async reviewShot(id, shotId, size) {
      // Copied, so the picture's memory belongs to this window alone.
      const bytes = new Uint8Array(open(await host.auctionScreenshot({ taskId: id, shotId, size })) as Uint8Array);
      const type = pictureType(bytes);
      if (!type) throw new HouseError("NOT_A_PICTURE", "This screenshot could not be read.");
      return URL.createObjectURL(new Blob([bytes], { type }));
    },
    openReviewFile: (id, submissionId, fileId, name) => save("review", id, fileId, name, submissionId ?? undefined),
    async setFocus(taskId) {
      const result = await host.setCurrentTask(taskId);
      if (!result.success) {
        throw new HouseError("FOCUS_NOT_CHANGED", result.message ?? "The tracker could not switch the task.");
      }
    },
  };
}
