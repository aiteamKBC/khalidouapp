import { withQuery } from "@/api/client";
import { downloadFile } from "../../assessments/api/downloads";
import { taskForm } from "../model/task-form";
import type { Comparison, SharedTaskCalls, TaskDetail, TaskForm } from "../model/types";
import type { AssignBody, AuctionTermsBody, AwardBody, CreateTaskBody, DecideShareBody, SetSharesBody, SkipStepBody, UpdateTaskBody } from "../model/requests";
import { PREFIX, get, guarded, part, send, upload } from "./http";

const at = (taskId: string, rest = "") => `/tasks/${part(taskId)}${rest}`;

export const readForm = (houseId: string, taskId: string | undefined, signal?: AbortSignal) =>
  get<TaskForm>(withQuery(`/${part(houseId)}/form`, { task_id: taskId }), signal);
export const readTask = (taskId: string, signal?: AbortSignal) => get<TaskDetail>(at(taskId), signal);
export const createTask = (houseId: string, body: CreateTaskBody, files: File[]) => upload<TaskDetail>(`/${part(houseId)}/tasks`, taskForm(body, files));
export const updateTask = (taskId: string, body: UpdateTaskBody) => send<TaskDetail>("PATCH", at(taskId), body);
export const assignTask = (taskId: string, body: AssignBody) => send<TaskDetail>("POST", at(taskId, "/assign"), body);
export const archiveTask = (taskId: string, reason: string) => send<{ archived: true }>("POST", at(taskId, "/archive"), { reason });
export const addDependency = (taskId: string, dependsOn: string) =>
  send<TaskDetail>("POST", at(taskId, "/dependencies"), { depends_on_task_id: dependsOn });
export const removeDependency = (taskId: string, dependencyId: string) =>
  send<TaskDetail>("DELETE", at(taskId, `/dependencies/${part(dependencyId)}`));

export const publishTask = (taskId: string, body: AuctionTermsBody) => send<TaskDetail>("POST", at(taskId, "/publish"), body);
export const readBids = (taskId: string, signal?: AbortSignal) => get<Comparison>(at(taskId, "/bids"), signal);
export const saveBidFile = (taskId: string, bidId: string, fileId: string, fileName: string) =>
  guarded(async () => void (await downloadFile(`${PREFIX}${at(taskId, `/bids/${part(bidId)}/files/${part(fileId)}`)}`, fileName)));
/** Ends this person's own right to bid on the task, for good. */
export const openBids = (taskId: string) => send<Comparison>("POST", at(taskId, "/bids/read"));
export const closeAuction = (taskId: string) => send<Comparison>("POST", at(taskId, "/auction/close"));
export const extendAuction = (taskId: string, closesAt: string) => send<Comparison>("POST", at(taskId, "/auction/extend"), { closes_at: closesAt });
export const cancelAuction = (taskId: string, reason: string) => send<TaskDetail>("POST", at(taskId, "/auction/cancel"), { reason });
export const awardBid = (taskId: string, body: AwardBody) => send<TaskDetail>("POST", at(taskId, "/award"), body);

/** Puts the whole list in force at once and ends every offer. */
export const setShares = (taskId: string, body: SetSharesBody) => send<TaskDetail>("PUT", at(taskId, "/shares"), body);
export const decideShare = (taskId: string, shareId: string, body: DecideShareBody) =>
  send<TaskDetail>("POST", at(taskId, `/shares/${part(shareId)}/decide`), body);
export const skipStep = (taskId: string, body: SkipStepBody) => send<TaskDetail>("POST", at(taskId, "/skip-step"), body);
export const saveDeliveryFile = (taskId: string, submissionId: string, fileId: string, fileName: string) =>
  guarded(async () => void (await downloadFile(`${PREFIX}${at(taskId, `/submissions/${part(submissionId)}/files/${part(fileId)}`)}`, fileName)));

export const sharedCalls: SharedTaskCalls = {
  task: (id) => readTask(id),
  addItem: (id, title) => send("POST", at(id, "/checklist"), { title }),
  changeItem: (id, itemId, change) => send("PATCH", at(id, `/checklist/${part(itemId)}`), change),
  removeItem: (id, itemId) => send("DELETE", at(id, `/checklist/${part(itemId)}`)),
  comment: (id, body) => send("POST", at(id, "/comments"), { body }),
  attach: (id, file) => {
    const body = new FormData();
    body.append("file", file);
    return upload<TaskDetail>(at(id, "/attachments"), body);
  },
  openFile: (id, attachmentId, fileName) =>
    guarded(async () => void (await downloadFile(`${PREFIX}${at(id, `/attachments/${part(attachmentId)}/file`)}`, fileName))),
  block: (id, reason) => send("POST", at(id, "/block"), { reason }),
  unblock: (id, note) => send("POST", at(id, "/unblock"), note ? { note } : {}),
};
