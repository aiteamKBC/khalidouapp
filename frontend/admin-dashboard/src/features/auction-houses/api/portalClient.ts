/** The employee portal's side of `EmployeeClient`: the same screens as the desktop app, over the
 *  employee token. */
import { apiFetch, apiFile, withQuery } from "@/api/client";
import { toHouseError } from "../model/errors";
import type { AuctionDetail, Auctions, EmployeeClient, EmployeeStatus, Focus, MyWork, Place, TaskDetail } from "../model/types";

const BASE = "/employee-portal/auction-houses";

export const houseWorkStatus = (token: string, signal?: AbortSignal) =>
  apiFetch<EmployeeStatus>(`${BASE}/status`, { signal }, token);

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke later: some browsers read the blob after click() returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function portalClient(token: string): EmployeeClient {
  // A 20 MB file on a slow line needs longer than the usual 30 seconds.
  async function call<T>(path: string, method = "GET", body?: unknown, uploadMs = 180_000): Promise<T> {
    try {
      return await apiFetch<T>(
        BASE + path,
        { method, body: body === undefined || body instanceof FormData ? body : JSON.stringify(body) },
        token,
        body instanceof FormData ? { timeoutMs: uploadMs } : undefined,
      );
    } catch (error) {
      throw toHouseError(error);
    }
  }
  async function download(path: string, fileName: string) {
    try {
      save(await apiFile(BASE + path, undefined, token), fileName);
    } catch (error) {
      throw toHouseError(error);
    }
  }
  const part = encodeURIComponent;
  const task = (id: string, rest = "") => `/tasks/${part(id)}${rest}`;
  const auction = (id: string, rest = "") => `/auctions/${part(id)}${rest}`;
  return {
    auctions: () => call<Auctions>("/auctions"),
    auction: (id) => call<AuctionDetail>(auction(id)),
    sendBid: (id, bid, files) => {
      const body = new FormData();
      body.append("bid", JSON.stringify(bid));
      for (const file of files) body.append("files", file);
      return call<AuctionDetail>(auction(id, "/bid"), "POST", body, 600_000);
    },
    withdrawBid: (id) => call<AuctionDetail>(auction(id, "/withdraw"), "POST"),
    openAuctionFile: (id, attachmentId, fileName) => download(auction(id, `/attachments/${part(attachmentId)}/file`), fileName),
    openBidFile: (id, fileId, fileName) => download(auction(id, `/bid/files/${part(fileId)}`), fileName),
    place: (id) => call<Place>(`/place/${part(id)}`),
    work: (houseId) => call<MyWork>(withQuery("/work", { house_id: houseId })),
    task: (id) => call<TaskDetail>(task(id)),
    move: (id, columnId) => call<TaskDetail>(task(id, "/move"), "POST", { column_id: columnId }),
    setFocus: async (taskId) => {
      await call<Focus>("/focus", "PUT", { task_id: taskId });
    },
    addItem: (id, title) => call<TaskDetail>(task(id, "/checklist"), "POST", { title }),
    changeItem: (id, itemId, change) =>
      call<TaskDetail>(task(id, `/checklist/${part(itemId)}`), "PATCH", change),
    removeItem: (id, itemId) =>
      call<TaskDetail>(task(id, `/checklist/${part(itemId)}`), "DELETE"),
    comment: (id, body) => call<TaskDetail>(task(id, "/comments"), "POST", { body }),
    attach: (id, file) => {
      const body = new FormData();
      body.append("file", file);
      return call<TaskDetail>(task(id, "/attachments"), "POST", body);
    },
    openFile: (id, attachmentId, fileName) => download(task(id, `/attachments/${part(attachmentId)}/file`), fileName),
    block: (id, reason) => call<TaskDetail>(task(id, "/block"), "POST", { reason }),
    unblock: (id, note) => call<TaskDetail>(task(id, "/unblock"), "POST", { note: note ?? null }),
  };
}
