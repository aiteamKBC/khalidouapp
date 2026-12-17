// Spec 022 Profile: payload types and pure helpers (contracts.md sections 4 and 6).
// No I/O here: the API adapter, queries and components build on these.

export type ProfileViewer = "self" | "hr" | "leader";
export type ProfileLanguage = "en" | "ar";

export const ABOUT_ME_MAX = 1000;

export const CORRECTION_FIELDS = [
  "name",
  "job_title",
  "employee_code",
  "email",
  "teams",
  "team_leader",
  "join_date",
  "status",
  "time_zone",
  "schedule",
  "leave",
  "specialisation",
  "seniority",
  "stack",
  "device",
  "other",
] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

export type ProfileCorrection = {
  id: string;
  field: CorrectionField;
  requested_value: string;
  status: "open" | "done";
  created_at: string;
};

export type ProfileDocument = {
  version_id: string;
  number: number;
  title: string;
  job_title?: string;
  in_force?: boolean;
  approved_at: string | null;
  download_path: string;
};

/** Agent J's employee view; only the parts the Profile reads are typed. */
export type ProfileJobDescription = {
  job_description_id?: string;
  waiting_for_hr?: boolean;
  in_force?: { number?: number; job_title?: string; approved_at?: string | null } | null;
  pending?: { number?: number; job_title?: string; sent_at?: string | null } | null;
  open_request?: unknown;
  [key: string]: unknown;
};

export type ProfileSchedule = {
  type: string;
  shift_start: string | null;
  shift_end: string | null;
  working_days: number[];
  weekly_minutes: number | null;
};

export type Profile = {
  viewer: ProfileViewer;
  identity: {
    employee_id: string;
    name: string;
    photo_url: string | null;
    job_title: string | null;
    employee_code: string;
    email: string;
  };
  work: {
    teams: { id: string; name: string }[];
    team_leaders: { name: string }[];
    join_date: string | null;
    service: { years: number; months: number } | null;
    status: string;
    time_zone: string;
    schedule: ProfileSchedule;
    leave: { year: number; allowance_days: number; balance_days: number } | null;
  };
  professional: {
    specialisation: string | null;
    seniority: string | null;
    stack: string | null;
  };
  about_me: { text: string | null; updated_at: string | null };
  device: { name: string; agent_version: string } | null;
  job_description?: ProfileJobDescription | null;
  documents?: ProfileDocument[];
  corrections?: ProfileCorrection[];
  editable: { about_me: boolean; photo: boolean };
};

export type ProfileUpdate = { about_me?: string | null; photo_url?: string | null };
export type CorrectionCreate = {
  field: CorrectionField;
  requested_value: string;
  comment?: string | null;
};

export type QueueKind = "jd_changes" | "jd_edit" | "profile_correction";
export type QueueItem = {
  kind: QueueKind;
  id: string;
  status: "open" | "done";
  employee: { id: string; name: string };
  created_at: string | null;
  handled_at: string | null;
  summary: string;
  link: string;
  field?: CorrectionField;
  requested_value?: string;
  comment?: string | null;
  section?: string | null;
  hr_note?: string | null;
};

/** True when a sent job description waits for the employee's answer. */
export const jobDescriptionWaiting = (profile: Profile | null | undefined) =>
  Boolean(profile?.job_description?.pending);

/** About me as it will be saved: trimmed; empty is null. */
export function cleanAboutMe(text: string): string | null {
  const trimmed = text.trim();
  return trimmed ? trimmed : null;
}

export type AboutMeCheck = { count: number; remaining: number; tooLong: boolean; changed: boolean };

/** Character count against the 1,000 limit, and whether saving would change anything. */
export function checkAboutMe(draft: string, saved: string | null): AboutMeCheck {
  const count = draft.trim().length;
  return {
    count,
    remaining: ABOUT_ME_MAX - count,
    tooLong: count > ABOUT_ME_MAX,
    changed: cleanAboutMe(draft) !== (saved ?? null),
  };
}

export type CorrectionCheck = {
  ok: boolean;
  valueMissing: boolean;
  valueTooLong: boolean;
  commentTooLong: boolean;
};

export function checkCorrection(value: string, comment: string): CorrectionCheck {
  const length = value.trim().length;
  const valueMissing = length === 0;
  const valueTooLong = length > 500;
  const commentTooLong = comment.trim().length > 1000;
  return {
    ok: !valueMissing && !valueTooLong && !commentTooLong,
    valueMissing,
    valueTooLong,
    commentTooLong,
  };
}

/** Working days (0 = Monday ... 6 = Sunday, as the server stores them) in week order. */
export function orderedDays(days: readonly number[]): number[] {
  return [...new Set(days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort(
    (a, b) => a - b,
  );
}

/** Weekly minutes as whole hours and minutes. */
export function hoursAndMinutes(minutes: number | null | undefined) {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0)
    return null;
  return { hours: Math.floor(minutes / 60), minutes: Math.round(minutes % 60) };
}

/** Open first, oldest first; then handled ones, most recent first (the server's order, enforced). */
export function sortQueue(items: readonly QueueItem[]): QueueItem[] {
  const time = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
  const open = items.filter((item) => item.status === "open");
  const done = items.filter((item) => item.status !== "open");
  open.sort((a, b) => time(a.created_at) - time(b.created_at));
  done.sort((a, b) => time(b.handled_at) - time(a.handled_at));
  return [...open, ...done];
}

export type QueueFilter = "open" | "done" | "all";

export function filterQueue(
  items: readonly QueueItem[],
  filter: QueueFilter,
  kind: QueueKind | "any",
) {
  return items.filter(
    (item) =>
      (filter === "all" || item.status === filter) && (kind === "any" || item.kind === kind),
  );
}

/** Days an item has waited, counted from its creation (0 on the same day). */
export function daysWaiting(createdAt: string | null, now: number): number | null {
  if (!createdAt) return null;
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created)) return null;
  return Math.max(0, Math.floor((now - created) / 86_400_000));
}

/** Two letters for the photo placeholder. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = Array.from(parts[0])[0] ?? "";
  const last = parts.length > 1 ? (Array.from(parts[parts.length - 1])[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** Only in-app download paths are linked (never another origin). */
export const safeDownloadPath = (path: string | null | undefined) =>
  typeof path === "string" && path.startsWith("/") && !path.startsWith("//") ? path : null;
