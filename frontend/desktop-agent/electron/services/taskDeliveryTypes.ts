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
export type TaskBoardItem = {
  task_id: string;
  name: string;
  stage?: string;
  deadline?: string | null;
  priority?: string;
  points: number | null;
  own_points?: number | null;
  trackable?: boolean;
  lowest_bid?: number | null;
  closes_at?: string | null;
  closed?: boolean;
  own_bid?: { points: number; active: boolean } | null;
};
export type TaskBoardPage = {
  enabled: boolean;
  items: TaskBoardItem[];
  total: number;
  page: number;
  page_size: number;
};
export type EmployeePortalSection =
  "screenshots" | "fingerprints" | "tasks" | "auctions" | "task-history" | "request-task";
