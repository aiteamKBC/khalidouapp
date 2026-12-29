import { withQuery } from "@/api/client";
import type { AnswerBody, ManagedRequest, ManagedRequests, RequestTab } from "../model/types";
import { PREFIX, get, guarded, part, send } from "./http";
import { saveFile } from "./save-file";

const at = (taskId: string, rest = "") => `/requests/${part(taskId)}${rest}`;

export const listRequests = (
  state: RequestTab,
  houseId: string | null,
  before: string | null,
  signal?: AbortSignal,
) =>
  get<ManagedRequests>(
    withQuery("/requests", { state, house_id: houseId ?? undefined, before: before ?? undefined }),
    signal,
  );
export const readRequest = (taskId: string, signal?: AbortSignal) =>
  get<ManagedRequest>(at(taskId), signal);
export const answerRequest = (taskId: string, body: AnswerBody) =>
  send<ManagedRequest>("POST", at(taskId, "/answer"), body);
export const declineRequest = (taskId: string, body: { version: number; reason: string }) =>
  send<ManagedRequest>("POST", at(taskId, "/decline"), body);
export const saveRequestFile = (taskId: string, fileId: string, fileName: string) =>
  guarded(
    async () => void (await saveFile(`${PREFIX}${at(taskId, `/files/${part(fileId)}`)}`, fileName)),
  );
