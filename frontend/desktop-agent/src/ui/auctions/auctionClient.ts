import { HouseError } from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import type {
  AuctionDetail,
  Auctions,
  EmployeeClient,
  MyWork,
  Place,
  TaskDetail,
} from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  MAX_BID_FILES,
  MAX_UPLOAD_BYTES,
  type AuctionBid,
  type AuctionCall,
  type AuctionFile,
  type AuctionResult,
  type AuctionUpload,
} from "../../../electron/services/auctionBridge.ts";

/** The part of `window.khaliduo` the shared employee screens need. */
export type AuctionHost = {
  auctionCall: (call: AuctionCall) => Promise<AuctionResult>;
  auctionUpload: (file: AuctionUpload) => Promise<AuctionResult>;
  auctionSendBid: (bid: AuctionBid) => Promise<AuctionResult>;
  auctionSaveFile: (file: AuctionFile) => Promise<AuctionResult>;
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
  const save = async (source: AuctionFile["source"], taskId: string, attachmentId: string, name: string) => {
    open(await host.auctionSaveFile({ source, taskId, attachmentId, name }));
  };
  return {
    auctions: () => call<Auctions>("GET", "/auctions"),
    auction: (id) => call<AuctionDetail>("GET", `/auctions/${id}`),
    async sendBid(id, bid, files) {
      if (files.length > MAX_BID_FILES) throw new HouseError("TOO_MANY_FILES", "This bid has too many files.");
      const read = [];
      for (const file of files) read.push(await bytesOf(file));
      return open(await host.auctionSendBid({ taskId: id, bid, files: read })) as AuctionDetail;
    },
    withdrawBid: (id) => call<AuctionDetail>("POST", `/auctions/${id}/withdraw`, {}),
    openAuctionFile: (id, attachmentId, name) => save("auction", id, attachmentId, name),
    openBidFile: (id, fileId, name) => save("bid", id, fileId, name),
    place: (id) => call<Place>("GET", `/place/${id}`),
    work: (houseId) => call<MyWork>("GET", houseId ? `/work?house_id=${houseId}` : "/work"),
    task: (id) => call<TaskDetail>("GET", `/tasks/${id}`),
    move: (id, columnId) => change("POST", id, "move", { column_id: columnId }),
    addItem: (id, title) => change("POST", id, "checklist", { title }),
    changeItem: (id, itemId, fields) => change("PATCH", id, `checklist/${itemId}`, fields),
    removeItem: (id, itemId) => change("DELETE", id, `checklist/${itemId}`),
    comment: (id, body) => change("POST", id, "comments", { body }),
    block: (id, reason) => change("POST", id, "block", { reason }),
    unblock: (id, note) => change("POST", id, "unblock", note ? { note } : {}),
    async attach(id, file) {
      return open(await host.auctionUpload({ taskId: id, ...(await bytesOf(file)) })) as TaskDetail;
    },
    openFile: (id, attachmentId, name) => save("task", id, attachmentId, name),
    async setFocus(taskId) {
      const result = await host.setCurrentTask(taskId);
      if (!result.success) {
        throw new HouseError("FOCUS_NOT_CHANGED", result.message ?? "The tracker could not switch the task.");
      }
    },
  };
}
