import { withQuery } from "@/api/client";
import { taskForm } from "../model/task-form";
import type { Comparison, SharedTaskCalls, TaskDetail, TaskForm } from "../model/types";
import type {
  ArchiveTaskBody,
  AssignBody,
  AssignRestBody,
  AuctionTermsBody,
  AwardBody,
  AwardPartsBody,
  AwardUnitsBody,
  CreateTaskBody,
  DecideShareBody,
  DropRestBody,
  FailTaskBody,
  RelistBody,
  SetSharesBody,
  SkipStepBody,
  UpdateTaskBody,
} from "../model/requests";
import { PREFIX, get, guarded, part, send, upload } from "./http";
import { saveFile } from "./save-file";

const at = (taskId: string, rest = "") => `/tasks/${part(taskId)}${rest}`;

export const readForm = (houseId: string, taskId: string | undefined, signal?: AbortSignal) =>
  get<TaskForm>(withQuery(`/${part(houseId)}/form`, { task_id: taskId }), signal);
export const readTask = (taskId: string, signal?: AbortSignal) =>
  get<TaskDetail>(at(taskId), signal);
export const createTask = (houseId: string, body: CreateTaskBody, files: File[]) =>
  upload<TaskDetail>(`/${part(houseId)}/tasks`, taskForm(body, files));
export const updateTask = (taskId: string, body: UpdateTaskBody) =>
  send<TaskDetail>("PATCH", at(taskId), body);
export const assignTask = (taskId: string, body: AssignBody) =>
  send<TaskDetail>("POST", at(taskId, "/assign"), body);
export const archiveTask = (taskId: string, body: ArchiveTaskBody) =>
  send<{ archived: true }>("POST", at(taskId, "/archive"), body);
/** The person did not finish: no points, and the task comes back to the manager. */
export const failTask = (taskId: string, body: FailTaskBody) =>
  send<TaskDetail>("POST", at(taskId, "/fail"), body);
export const addDependency = (taskId: string, dependsOn: string) =>
  send<TaskDetail>("POST", at(taskId, "/dependencies"), { depends_on_task_id: dependsOn });
export const removeDependency = (taskId: string, dependencyId: string) =>
  send<TaskDetail>("DELETE", at(taskId, `/dependencies/${part(dependencyId)}`));

export const publishTask = (taskId: string, body: AuctionTermsBody) =>
  send<TaskDetail>("POST", at(taskId, "/publish"), body);
export const readBids = (taskId: string, signal?: AbortSignal) =>
  get<Comparison>(at(taskId, "/bids"), signal);
export const saveBidFile = (taskId: string, bidId: string, fileId: string, fileName: string) =>
  guarded(
    async () =>
      void (await saveFile(
        `${PREFIX}${at(taskId, `/bids/${part(bidId)}/files/${part(fileId)}`)}`,
        fileName,
      )),
  );
/** Ends this person's own right to bid on the task, for good. */
/** Reading what work that came back cost before ends this manager's chance to bid on it. */
export const openReturned = (taskId: string) =>
  send<TaskDetail>("POST", at(taskId, "/returned/open"));
export const openBids = (taskId: string) => send<Comparison>("POST", at(taskId, "/bids/read"));
export const closeAuction = (taskId: string) =>
  send<Comparison>("POST", at(taskId, "/auction/close"));
export const extendAuction = (taskId: string, closesAt: string) =>
  send<Comparison>("POST", at(taskId, "/auction/extend"), { closes_at: closesAt });
export const cancelAuction = (taskId: string, reason: string) =>
  send<TaskDetail>("POST", at(taskId, "/auction/cancel"), { reason });
export const awardBid = (taskId: string, body: AwardBody) =>
  send<TaskDetail>("POST", at(taskId, "/award"), body);
export const awardUnits = (taskId: string, body: AwardUnitsBody) =>
  send<Comparison>("POST", at(taskId, "/award-units"), body);
export const awardParts = (taskId: string, body: AwardPartsBody) =>
  send<Comparison>("POST", at(taskId, "/award-parts"), body);
/** What nobody took: back in auction, to a person, or closed. */
export const relistRest = (taskId: string, body: RelistBody) =>
  send<Comparison>("POST", at(taskId, "/rest/relist"), body);
export const assignRest = (taskId: string, body: AssignRestBody) =>
  send<Comparison>("POST", at(taskId, "/rest/assign"), body);
export const dropRest = (taskId: string, body: DropRestBody) =>
  send<Comparison>("POST", at(taskId, "/rest/drop"), body);

/** Puts the whole list in force at once and ends every offer. */
export const setShares = (taskId: string, body: SetSharesBody) =>
  send<TaskDetail>("PUT", at(taskId, "/shares"), body);
export const decideShare = (taskId: string, shareId: string, body: DecideShareBody) =>
  send<TaskDetail>("POST", at(taskId, `/shares/${part(shareId)}/decide`), body);
export const skipStep = (taskId: string, body: SkipStepBody) =>
  send<TaskDetail>("POST", at(taskId, "/skip-step"), body);
export const saveDeliveryFile = (
  taskId: string,
  submissionId: string,
  fileId: string,
  fileName: string,
) =>
  guarded(
    async () =>
      void (await saveFile(
        `${PREFIX}${at(taskId, `/submissions/${part(submissionId)}/files/${part(fileId)}`)}`,
        fileName,
      )),
  );

export const sharedCalls: SharedTaskCalls = {
  task: (id) => readTask(id),
  addItem: (id, title) => send("POST", at(id, "/checklist"), { title }),
  changeItem: (id, itemId, change) => send("PATCH", at(id, `/checklist/${part(itemId)}`), change),
  removeItem: (id, itemId) => send("DELETE", at(id, `/checklist/${part(itemId)}`)),
  comment: (id, body, forWorker, reply_to, mention) =>
    send("POST", at(id, "/comments"), {
      body,
      reply_to,
      mention,
      ...(forWorker && { for_worker: true }),
    }),
  editComment: (id, comment, body, revision) =>
    send("PATCH", at(id, "/comments/" + part(comment)), { body, revision }),
  revisions: (id, comment) => get(at(id, "/comments/" + part(comment) + "/history")),
  extension: (id, body) => send("POST", at(id, "/extension"), body),
  attach: (id, file) => {
    const body = new FormData();
    body.append("file", file);
    return upload<TaskDetail>(at(id, "/attachments"), body);
  },
  openFile: (id, attachmentId, fileName) =>
    guarded(
      async () =>
        void (await saveFile(
          `${PREFIX}${at(id, `/attachments/${part(attachmentId)}/file`)}`,
          fileName,
        )),
    ),
  block: (id, reason, waiting_on) => send("POST", at(id, "/block"), { reason, waiting_on }),
  unblock: (id, note) => send("POST", at(id, "/unblock"), note ? { note } : {}),
};

export const suggestTask = (houseId: string, text: string, request_id: string) =>
  send<import("../model/plan").Preview>("POST", `/${part(houseId)}/task-draft`, {
    text,
    request_id,
  });

export const readTaskHistory = (
  filters: import("../model/plan").HistoryFilter,
  signal: AbortSignal,
) => get<import("../model/plan").WorkHistory>(withQuery("/task-history", filters), signal);
export const readTaskBalance = (employeeId: string, signal: AbortSignal) =>
  get<{ balance: number }>(`/task-balance/${part(employeeId)}`, signal);

export const readBrief = (offset: number, signal: AbortSignal) =>
  get<import("../model/plan").Brief>(withQuery("/task-brief", { offset }), signal);
export const suggestBatch = (houseId: string, text: string, request_id: string) =>
  send<import("../model/plan").BatchSuggestion>("POST", `/${part(houseId)}/task-draft`, {
    text,
    request_id,
    batch: true,
  });
export const publishBatch = (houseId: string, tasks: CreateTaskBody[]) =>
  send<{ ids: string[] }>("POST", `/${part(houseId)}/task-batch`, { tasks });

export const readWorkday = (
  id: string,
  view: import("../model/workday").View,
  offset: number,
  signal?: AbortSignal,
) =>
  get<import("../model/workday").Workday>(
    withQuery("/" + part(id) + "/workday", { view, offset }),
    signal,
  );
export const askWorkday = (id: string, text: string) =>
  send<{ view: import("../model/workday").View | "unknown" }>(
    "POST",
    "/" + part(id) + "/work-question",
    { request_id: crypto.randomUUID(), text },
  );
