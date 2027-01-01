/** The employee portal's side of `EmployeeClient`: the same screens as the desktop app, over the
 *  employee token. */
import { apiFetch, apiFile, apiImageFile, withQuery } from "@/api/client";
import { save } from "./save-file";
import { columnQuery } from "../model/column-page";
import { toHouseError } from "../model/errors";
import type {
  Accepted,
  AuctionDetail,
  Auctions,
  ColumnPage,
  EmployeeClient,
  EmployeeStatus,
  Focus,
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
} from "../model/types";

const BASE = "/employee-portal/auction-houses";

export const houseWorkStatus = (token: string, signal?: AbortSignal) =>
  apiFetch<EmployeeStatus>(`${BASE}/status`, { signal }, token);

export function portalClient(token: string): EmployeeClient {
  // A 20 MB file on a slow line needs longer than the usual 30 seconds.
  async function call<T>(
    path: string,
    method = "GET",
    body?: unknown,
    uploadMs = 180_000,
  ): Promise<T> {
    try {
      return await apiFetch<T>(
        BASE + path,
        {
          method,
          body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
        },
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
  const review = (id: string, rest = "") => `/reviews/${part(id)}${rest}`;
  const shares = (id: string, rest = "") => `/shares/${part(id)}${rest}`;
  const request = (id: string, rest = "") => `/requests/${part(id)}${rest}`;
  const offer = (id: string, rest: string) => `/offers/${part(id)}${rest}`;
  return {
    auctions: () => call<Auctions>("/auctions"),
    auction: (id) => call<AuctionDetail>(auction(id)),
    sendBid: (id, bid, files) => {
      const body = new FormData();
      body.append("bid", JSON.stringify(bid));
      for (const file of files) body.append("files", file);
      return call<AuctionDetail>(auction(id, "/bid"), "POST", body, 600_000);
    },
    taskBalance: () => call<{ balance: number }>("/task-balance"),
    workHistory: (offset, period) =>
      call<import("../model/plan").WorkHistory>(
        `/task-history?offset=${offset}${period && period !== "all" ? "&period=" + encodeURIComponent(period) : ""}`,
      ),
    teammates: (id, search) =>
      call<{ id: string; name: string }[]>(auction(id, "/teammates?search=" + part(search))),
    replaceInvitation: (id, invite, replacement) =>
      call<AuctionDetail>(auction(id, "/invitations/" + part(invite) + "/replace"), "POST", {
        replacement,
      }),
    respondToTeam: (id, invite, accept) =>
      call<AuctionDetail>(auction(id, "/invitations/" + part(invite)), "POST", { accept }),
    withdrawBid: (id) => call<AuctionDetail>(auction(id, "/withdraw"), "POST"),
    openAuctionFile: (id, attachmentId, fileName) =>
      download(auction(id, `/attachments/${part(attachmentId)}/file`), fileName),
    openBidFile: (id, fileId, fileName) =>
      download(auction(id, `/bid/files/${part(fileId)}`), fileName),
    place: (id) => call<Place>(`/place/${part(id)}`),
    work: (houseId) => call<MyWork>(withQuery("/work", { house_id: houseId })),
    column: (houseId, columnId, wanted, start) =>
      call<ColumnPage>(
        `/houses/${part(houseId)}/columns/${part(columnId)}${columnQuery(wanted, start)}`,
      ),
    task: (id) => call<TaskDetail>(task(id)),
    move: (id, columnId) => call<TaskDetail>(task(id, "/move"), "POST", { column_id: columnId }),
    setFocus: async (taskId) => {
      await call<Focus>("/focus", "PUT", { task_id: taskId });
    },
    addItem: (id, title) => call<TaskDetail>(task(id, "/checklist"), "POST", { title }),
    changeItem: (id, itemId, change) =>
      call<TaskDetail>(task(id, `/checklist/${part(itemId)}`), "PATCH", change),
    removeItem: (id, itemId) => call<TaskDetail>(task(id, `/checklist/${part(itemId)}`), "DELETE"),
    comment: (id, body, _shown, reply_to, mention) =>
      call<TaskDetail>(task(id, "/comments"), "POST", { body, reply_to, mention }),
    editComment: (id, comment, body, revision) =>
      call(task(id, "/comments/" + part(comment)), "PATCH", { body, revision }),
    revisions: (id, comment) => call(task(id, "/comments/" + part(comment) + "/history")),
    extension: (id, body) => call(task(id, "/extension"), "POST", body),
    attach: (id, file) => {
      const body = new FormData();
      body.append("file", file);
      return call<TaskDetail>(task(id, "/attachments"), "POST", body);
    },
    openFile: (id, attachmentId, fileName) =>
      download(task(id, `/attachments/${part(attachmentId)}/file`), fileName),
    block: (id, reason, waiting_on) =>
      call<TaskDetail>(task(id, "/block"), "POST", { reason, waiting_on }),
    unblock: (id, note) => call<TaskDetail>(task(id, "/unblock"), "POST", { note: note ?? null }),
    choosePlan: (id, version, points, crew) =>
      call<ShareBoard>(shares(id, "/plan"), "POST", { version, points, crew }),
    shareBoard: (id) => call<ShareBoard>(shares(id)),
    offerShares: (id, offers) => call<ShareBoard>(shares(id, "/offers"), "POST", { offers }),
    dropOffer: (id, employeeId) =>
      call<ShareBoard>(shares(id, `/offers/${part(employeeId)}`), "DELETE"),
    offers: () => call<Offers>("/offers"),
    acceptShare: (id, share) => call<Offers>(offer(id, "/accept"), "POST", share),
    declineShare: (id, share) => call<Offers>(offer(id, "/decline"), "POST", share),
    requests: (before) => call<OwnRequests>(withQuery("/requests", { before })),
    requestForm: () => call<RequestForm>("/requests/form"),
    askForTask: (asked, files) => {
      const body = new FormData();
      body.append("request", JSON.stringify(asked));
      for (const file of files) body.append("files", file);
      return call<OwnRequest>("/requests", "POST", body, 600_000);
    },
    request: (id) => call<OwnRequest>(request(id)),
    withdrawRequest: (id) => call<OwnRequest>(request(id, "/withdraw"), "POST"),
    acceptRequest: (id, version) => call<OwnRequest>(request(id, "/accept"), "POST", { version }),
    refuseRequest: (id, version, reason) =>
      call<OwnRequest>(request(id, "/refuse"), "POST", { version, reason }),
    openRequestFile: (id, fileId, fileName) =>
      download(request(id, `/files/${part(fileId)}`), fileName),
    handIn: (id, delivery, files) => {
      const body = new FormData();
      body.append("delivery", JSON.stringify(delivery));
      for (const file of files) body.append("files", file);
      return call<TaskDetail>(task(id, "/hand-in"), "POST", body, 600_000);
    },
    openDeliveryFile: (id, submissionId, fileId, fileName) =>
      download(task(id, `/submissions/${part(submissionId)}/files/${part(fileId)}`), fileName),
    replyToTicket: (id, ticketId, body) =>
      call<TaskDetail>(task(id, `/tickets/${part(ticketId)}/reply`), "POST", body),
    status: () => call<EmployeeStatus>("/status"),
    points: () => call<MyPoints>("/points"),
    pointHistory: (before) => call<PointHistory>(withQuery("/points/history", { before })),
    leaderboard: (period, houseId) =>
      call<Leaderboard>(withQuery("/leaderboard", { period, house_id: houseId })),
    statistics: (period, houseId, everyone) =>
      call<Statistics>(
        withQuery("/statistics", { period, house_id: houseId, everyone: everyone || undefined }),
      ),
    personStatistics: (personId, period, houseId) =>
      call<PersonStatistics>(
        withQuery(`/statistics/${part(personId)}`, { period, house_id: houseId }),
      ),
    seen: async (id) => {
      await call("/notices/seen", "POST", { task_id: id });
    },
    reviews: () => call<ReviewQueue>("/reviews"),
    review: (id) => call<ReviewDetail>(review(id)),
    acceptWork: (id, body) => call<Accepted>(review(id, "/accept"), "POST", body),
    openTicket: (id, body) => call<ReviewDetail>(review(id, "/tickets"), "POST", body),
    replyAsReviewer: (id, ticketId, body) =>
      call<ReviewDetail>(review(id, `/tickets/${part(ticketId)}/reply`), "POST", body),
    reviewShots: (id, before) =>
      call<ReviewShots>(withQuery(review(id, "/screenshots"), { before })),
    reviewShot: async (id, shotId, size) => {
      try {
        return URL.createObjectURL(
          await apiImageFile(
            `${BASE}${review(id, `/screenshots/${part(shotId)}/${size}`)}`,
            undefined,
            token,
          ),
        );
      } catch (error) {
        throw toHouseError(error);
      }
    },
    openReviewFile: (id, submissionId, fileId, fileName) =>
      download(
        review(
          id,
          submissionId === null
            ? `/files/${part(fileId)}`
            : `/submissions/${part(submissionId)}/files/${part(fileId)}`,
        ),
        fileName,
      ),
  };
}
