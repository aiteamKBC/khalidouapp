export type TaskNotice = {
  id: string;
  /** Null only for the summary the tracker writes itself. */
  task_id: string | null;
  type: string;
  title: string;
  message: string;
  title_ar?: string | null;
  message_ar?: string | null;
  created_at: string;
};
export type TaskNoticeFeed = {
  punches_today?: { day: string; times: string[]; more: boolean };
  enabled: boolean;
  unread_count: number;
  items: TaskNotice[];
  ownerKey?: string;
  unavailable?: boolean;
};
export type EmployeePortalSection =
  "screenshots" | "fingerprints" | "work-tests" | "work-requests";
