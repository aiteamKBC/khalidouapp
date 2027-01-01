import {setTaskSession} from "@/lib/workspace-session";
import type { BreakAnchor } from "@/lib/break-rules";
import { apiFetch, apiFetchWithMeta, withQuery } from "./client";
import { mapWorkdayTimeline, type BackendWorkdayTimeline } from "./workday";
import { normalizeAiAcronym } from "@/lib/text";
import type { WorkdayTimeline } from "@/types";

const STORAGE_KEY = "khaliduo.employee.auth";

export type PortalEmployee = {
  id: string;
  name: string;
  email: string;
  employee_code: string;
  job_title?: string | null;
  avatar_url?: string | null;
};

export type PortalPeriod = {
  paid_break_seconds?: number;
  paid_rest_seconds?: number;
  active_seconds: number;
  tracked_active_seconds: number;
  idle_seconds: number;
  tracked_seconds: number;
  adjustment_seconds: number;
  manual_approved_seconds: number;
  manual_pending_seconds: number;
  manual_rejected_seconds: number;
  deducted_seconds: number;
  screenshot_count: number;
  points: number;
};

export type PortalSummary = {
  features?: { day_ribbon?: boolean };
  server_now?: string;
  today: PortalPeriod;
  week: PortalPeriod;
  month: PortalPeriod;
  month_start?: string;
  month_end?: string;
  days: Array<{
    paid_break_seconds?: number;
    paid_rest_seconds?: number;
    approved_delayed_break_seconds?: number;
    date: string;
    active_seconds: number;
    idle_seconds: number;
    adjustment_seconds: number;
    payable_seconds: number;
    screenshot_count: number;
  }>;
  todayTimeline: WorkdayTimeline;
  daily_attendance: {
    status: string;
    timezone?: string | null;
    scheduled_start_at?: string | null;
    scheduled_end_at?: string | null;
    actual_first_activity_at?: string | null;
    actual_last_activity_at?: string | null;
    actual_sign_out_at?: string | null;
    is_running?: boolean;
    continued_from_previous_day?: boolean;
    continued_session_started_at?: string | null;
    normal_worked_seconds: number;
    paid_break_seconds: number;
    idle_seconds: number;
    raw_late_seconds: number;
    deductible_late_seconds: number;
    early_leave_seconds: number;
    recorded_overtime_seconds: number;
    approved_overtime_seconds: number;
    total_payable_seconds: number;
  };
  points_rule: string;
};

export type PortalWorkProfile = {
  shift_start?: string | null;
  shift_end?: string | null;
  working_days?: number[] | null;
  weekly_off_days?: number[] | null;
  required_daily_minutes?: number | null;
  late_grace_minutes?: number | null;
  overtime_enabled: boolean;
  overtime_rate_multiplier?: number | null;
  break_rules?: Array<{
    name: string;
    minutes: number;
    paid: boolean;
    start_time?: string | null;
    end_time?: string | null;
    anchor?: BreakAnchor | null;
  }> | null;
};

export type PortalScreenshot = {
  id: string;
  captured_at: string;
  thumbnailUrl: string;
  fullUrl: string;
  tracked_seconds: number;
};

export type PortalTimeRequest = {
  id: string;
  requested_date: string;
  requested_minutes: number;
  approved_minutes?: number | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  admin_note?: string | null;
  created_at: string;
};

export type PortalLeaveData = {
  balance: { year: number; credit_days: number; used_days: number; remaining_days: number };
  requests: Array<{
    id: string;
    start_date: string;
    end_date: string;
    requested_days: number;
    leave_type: "annual" | "sick" | "unpaid";
    reason?: string | null;
    status: "pending" | "approved" | "rejected";
    review_note?: string | null;
  }>;
};

function mapPortalEmployee(employee: PortalEmployee): PortalEmployee {
  return {
    ...employee,
    job_title: employee.job_title ? normalizeAiAcronym(employee.job_title) : employee.job_title,
  };
}

export function readEmployeeToken() {
  if (typeof window === "undefined") return null;
  const token = sessionStorage.getItem(STORAGE_KEY);
  localStorage.removeItem(STORAGE_KEY);
  return token;
}

export function saveEmployeeToken(token: string) {
  setTaskSession();
  localStorage.removeItem(STORAGE_KEY);
  sessionStorage.setItem(STORAGE_KEY, token);
}

export function clearEmployeeToken() {
  sessionStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(STORAGE_KEY);
}

export async function employeeLogin(email: string, password: string) {
  return apiFetch<{ access_token: string; employee: PortalEmployee }>("/employee-auth/login", {
    method: "POST",
    body: JSON.stringify({
      email,
      password,
    }),
  }).then((result) => ({ ...result, employee: mapPortalEmployee(result.employee) }));
}

export async function exchangeEmployeeHandoff(handoffToken: string) {
  return apiFetch<{ access_token: string; employee: PortalEmployee }>(
    "/employee-auth/device-handoff",
    {
      method: "POST",
      body: JSON.stringify({ handoff_token: handoffToken }),
    },
  ).then((result) => ({ ...result, employee: mapPortalEmployee(result.employee) }));
}

export const employeeMe = (token: string, signal?: AbortSignal) =>
  apiFetch<PortalEmployee>("/employee-auth/me", { signal }, token).then(mapPortalEmployee);

export const updateEmployeeProfile = (
  token: string,
  input: { name?: string; avatarUrl?: string | null },
) =>
  apiFetch<PortalEmployee>(
    "/employee-auth/me",
    {
      method: "PATCH",
      body: JSON.stringify({ name: input.name, avatar_url: input.avatarUrl }),
    },
    token,
  ).then(mapPortalEmployee);

export async function employeeSummary(token: string, signal?: AbortSignal): Promise<PortalSummary> {
  const result = await apiFetch<
    Omit<PortalSummary, "todayTimeline"> & { today_timeline: BackendWorkdayTimeline }
  >("/employee-portal/summary", { signal }, token);
  const { today_timeline, ...summary } = result;
  return { ...summary, todayTimeline: mapWorkdayTimeline(today_timeline) };
}

export type PortalDay = {
  date: string;
  summary: PortalPeriod;
  timeline: WorkdayTimeline;
  attendance: PortalSummary["daily_attendance"];
};

export async function employeeDay(
  token: string,
  day: string,
  signal?: AbortSignal,
): Promise<PortalDay> {
  const result = await apiFetch<Omit<PortalDay, "timeline"> & { timeline: BackendWorkdayTimeline }>(
    withQuery("/employee-portal/day", { day }),
    { signal },
    token,
  );
  return { ...result, timeline: mapWorkdayTimeline(result.timeline) };
}

export const employeeWorkProfile = (token: string, signal?: AbortSignal) =>
  apiFetch<PortalWorkProfile>("/employee-portal/work-profile", { signal }, token);

export type PortalNotification = {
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

export const employeeNotifications = (token: string, signal?: AbortSignal) =>
  apiFetch<PortalNotification[]>("/employee-portal/notifications", { signal }, token);

export const readEmployeeNotification = (token: string, id: string) =>
  apiFetch(`/employee-portal/notifications/${id}/read`, { method: "PATCH" }, token);

export const employeeTimeRequests = (token: string, signal?: AbortSignal) =>
  apiFetch<PortalTimeRequest[]>("/employee-portal/time-adjustment-requests", { signal }, token);

export const createEmployeeTimeRequest = (
  token: string,
  input: { requestedDate: string; requestedMinutes: number; reason: string },
) =>
  apiFetch<PortalTimeRequest>(
    "/employee-portal/time-adjustment-requests",
    {
      method: "POST",
      body: JSON.stringify({
        requested_date: input.requestedDate,
        requested_minutes: input.requestedMinutes,
        reason: input.reason,
      }),
    },
    token,
  );

export const employeeLeaveRequests = (token: string, signal?: AbortSignal) =>
  apiFetch<PortalLeaveData>("/employee-portal/leave-requests", { signal }, token);

export const createEmployeeLeaveRequest = (
  token: string,
  input: { startDate: string; endDate: string; leaveType: string; reason?: string },
) =>
  apiFetch(
    "/employee-portal/leave-requests",
    {
      method: "POST",
      body: JSON.stringify({
        start_date: input.startDate,
        end_date: input.endDate,
        leave_type: input.leaveType,
        reason: input.reason,
      }),
    },
    token,
  );

export async function employeeScreenshots(
  token: string,
  day?: string,
  signal?: AbortSignal,
): Promise<PortalScreenshot[]> {
  const rows = await apiFetch<
    Array<{
      id: string;
      captured_at: string;
      temporary_url: string;
      thumbnail_url: string;
      tracked_seconds: number;
    }>
  >(withQuery("/employee-portal/screenshots", { day }), { signal }, token);
  return rows.map((row) => ({
    id: row.id,
    captured_at: row.captured_at,
    tracked_seconds: row.tracked_seconds,
    thumbnailUrl: row.thumbnail_url,
    fullUrl: row.temporary_url,
  }));
}

export async function employeeScreenshotPage(
  token: string,
  filters: { day?: string; month?: string; page: number },
  signal?: AbortSignal,
) {
  const { data, meta } = await apiFetchWithMeta<
    Array<{
      id: string;
      captured_at: string;
      tracked_seconds: number;
      thumbnail_url: string;
      temporary_url: string;
    }>
  >(withQuery("/employee-portal/screenshots", { ...filters, page_size: 24 }), { signal }, token);
  return {
    items: data.map((row): PortalScreenshot => ({
      id: row.id,
      captured_at: row.captured_at,
      tracked_seconds: row.tracked_seconds,
      thumbnailUrl: row.thumbnail_url,
      fullUrl: row.temporary_url,
    })),
    total: Number(meta.total ?? data.length),
    pages: Number(meta.total_pages ?? 1),
    timezone: String(meta.timezone ?? "UTC"),
  };
}
