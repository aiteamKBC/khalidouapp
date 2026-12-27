import { HouseError } from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import type {
  EmployeeClient,
  MyWork,
  TaskDetail,
} from "../../../../admin-dashboard/src/features/auction-houses/model/types.ts";
import {
  MAX_UPLOAD_BYTES,
  type AuctionCall,
  type AuctionFile,
  type AuctionResult,
  type AuctionUpload,
} from "../../../electron/services/auctionBridge.ts";

/** The part of `window.khaliduo` the shared employee screens need. */
export type AuctionHost = {
  auctionCall: (call: AuctionCall) => Promise<AuctionResult>;
  auctionUpload: (file: AuctionUpload) => Promise<AuctionResult>;
  auctionSaveFile: (file: AuctionFile) => Promise<AuctionResult>;
  setCurrentTask: (taskId: string | null) => Promise<{ success: boolean; message?: string }>;
};

function open(result: AuctionResult): unknown {
  if (result.success) return result.data;
  throw new HouseError(result.code, result.message, result.details);
}

export function createAuctionClient(host: AuctionHost): EmployeeClient {
  const call = async <T>(method: AuctionCall["method"], path: string, body?: Record<string, unknown>) =>
    open(await host.auctionCall({ method, path, ...(body && { body }) })) as T;
  const change = (method: AuctionCall["method"], id: string, rest: string, body?: Record<string, unknown>) =>
    call<TaskDetail>(method, `/tasks/${id}/${rest}`, body);
  return {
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
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new HouseError("ATTACHMENT_TOO_LARGE", "Attachments must be 20 MB or smaller.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      return open(await host.auctionUpload({ taskId: id, name: file.name, type: file.type, bytes })) as TaskDetail;
    },
    async openFile(id, attachmentId, name) {
      open(await host.auctionSaveFile({ taskId: id, attachmentId, name }));
    },
    async setFocus(taskId) {
      const result = await host.setCurrentTask(taskId);
      if (!result.success) {
        throw new HouseError("FOCUS_NOT_CHANGED", result.message ?? "The tracker could not switch the task.");
      }
    },
  };
}
