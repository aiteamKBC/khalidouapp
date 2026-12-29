import { apiFile, apiImageFile, withQuery } from "@/api/client";
import type {
  Accepted,
  ReviewClient,
  ReviewDetail,
  ReviewQueue,
  ReviewShots,
} from "../model/types";
import { PREFIX, get, guarded, part, send } from "./http";
import { portalManagerToken } from "./portal-manager";
import { saveFile } from "./save-file";

const at = (taskId: string, rest = "") => `/reviews/${part(taskId)}${rest}`;

/** Checking work from the dashboard. The portal and the tracker answer the same calls for an employee. */
export const reviewCalls: ReviewClient = {
  reviews: () => get<ReviewQueue>("/reviews"),
  review: (id) => get<ReviewDetail>(at(id)),
  acceptWork: (id, body) => send<Accepted>("POST", at(id, "/accept"), body),
  openTicket: (id, body) => send<ReviewDetail>("POST", at(id, "/tickets"), body),
  replyAsReviewer: (id, ticketId, body) =>
    send<ReviewDetail>("POST", at(id, `/tickets/${part(ticketId)}/reply`), body),
  reviewShots: (id, before) => get<ReviewShots>(withQuery(at(id, "/screenshots"), { before })),
  reviewShot: (id, shotId, size) =>
    guarded(async () => {
      const path = `${PREFIX}${at(id, `/screenshots/${part(shotId)}/${size}`)}`;
      const token = portalManagerToken() ?? undefined;
      // A page of thumbnails waits its turn; the one picture somebody opened does not.
      return URL.createObjectURL(
        await (size === "thumbnail"
          ? apiImageFile(path, undefined, token)
          : apiFile(path, undefined, token)),
      );
    }),
  openReviewFile: (id, submissionId, fileId, fileName) =>
    guarded(async () => {
      const place = submissionId === null ? "" : `/submissions/${part(submissionId)}`;
      await saveFile(`${PREFIX}${at(id, `${place}/files/${part(fileId)}`)}`, fileName);
    }),
};
