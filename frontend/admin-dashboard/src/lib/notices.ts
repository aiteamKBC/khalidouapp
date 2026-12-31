/** The dashboard's own notices: house news, employee profiles and job descriptions. */
import { isHouseNotice, noticeOpens } from "../features/auction-houses/model/notices.ts";

export type Notice = {
  id: string;
  taskId?: string;
  type: string;
  title: string;
  message: string;
  /** Only some kinds carry an Arabic version. */
  titleAr?: string;
  messageAr?: string;
  readAt?: string;
  createdAt: string;
};

export type BackendNotice = {
  id: string;
  task_id?: string | null;
  type: string;
  title: string;
  message: string;
  title_ar?: string | null;
  message_ar?: string | null;
  read_at?: string | null;
  created_at: string;
};

export function mapNotice(row: BackendNotice): Notice {
  return {
    id: row.id,
    taskId: row.task_id ?? undefined,
    type: row.type,
    title: row.title,
    message: row.message,
    titleAr: row.title_ar ?? undefined,
    messageAr: row.message_ar ?? undefined,
    readAt: row.read_at ?? undefined,
    createdAt: row.created_at,
  };
}

export const unreadNotices = (notices: Notice[]) => notices.filter((one) => !one.readAt).length;

export type NoticeTarget =
  { opens: "strikes" } | { opens: "bids" | "request" | "review" | "task"; taskId: string };

/** The auction-house page a notice opens. Null: it is only marked as read. */
export function noticeTarget(notice: Pick<Notice, "type" | "taskId">): NoticeTarget | null {
  if (!isHouseNotice(notice.type)) return null;
  const opens = noticeOpens(notice.type);
  // A strike, a ban or a lifted ban may name no task at all.
  if (opens === "strikes") return { opens };
  return notice.taskId ? { opens, taskId: notice.taskId } : null;
}
