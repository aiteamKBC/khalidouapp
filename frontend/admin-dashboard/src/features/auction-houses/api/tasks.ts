import { apiFetch, withQuery } from "@/api/client";
import { downloadFile } from "../../assessments/api/downloads";
import type { SharedTaskCalls, TaskDetail, TaskForm } from "../model/types";
import type { AssignBody, CreateTaskBody, UpdateTaskBody } from "../model/requests";
import { PREFIX, get, guarded, part, send } from "./http";

const at = (taskId: string, rest = "") => `/tasks/${part(taskId)}${rest}`;
/** A 20 MB file on a slow line needs longer than the usual 30 seconds. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

export const readForm = (houseId: string, taskId: string | undefined, signal?: AbortSignal) =>
  get<TaskForm>(withQuery(`/${part(houseId)}/form`, { task_id: taskId }), signal);
export const readTask = (taskId: string, signal?: AbortSignal) => get<TaskDetail>(at(taskId), signal);
export const createTask = (houseId: string, body: CreateTaskBody) => send<TaskDetail>("POST", `/${part(houseId)}/tasks`, body);
export const updateTask = (taskId: string, body: UpdateTaskBody) => send<TaskDetail>("PATCH", at(taskId), body);
export const assignTask = (taskId: string, body: AssignBody) => send<TaskDetail>("POST", at(taskId, "/assign"), body);
export const archiveTask = (taskId: string, reason: string) => send<{ archived: true }>("POST", at(taskId, "/archive"), { reason });
export const addDependency = (taskId: string, dependsOn: string) =>
  send<TaskDetail>("POST", at(taskId, "/dependencies"), { depends_on_task_id: dependsOn });
export const removeDependency = (taskId: string, dependencyId: string) =>
  send<TaskDetail>("DELETE", at(taskId, `/dependencies/${part(dependencyId)}`));

export const sharedCalls: SharedTaskCalls = {
  task: (id) => readTask(id),
  addItem: (id, title) => send("POST", at(id, "/checklist"), { title }),
  changeItem: (id, itemId, change) => send("PATCH", at(id, `/checklist/${part(itemId)}`), change),
  removeItem: (id, itemId) => send("DELETE", at(id, `/checklist/${part(itemId)}`)),
  comment: (id, body) => send("POST", at(id, "/comments"), { body }),
  attach: (id, file) => {
    const body = new FormData();
    body.append("file", file);
    return guarded(() => apiFetch<TaskDetail>(`${PREFIX}${at(id, "/attachments")}`, { method: "POST", body }, undefined, { timeoutMs: UPLOAD_TIMEOUT_MS }));
  },
  openFile: (id, attachmentId, fileName) =>
    guarded(async () => void (await downloadFile(`${PREFIX}${at(id, `/attachments/${part(attachmentId)}/file`)}`, fileName))),
  block: (id, reason) => send("POST", at(id, "/block"), { reason }),
  unblock: (id, note) => send("POST", at(id, "/unblock"), note ? { note } : {}),
};
