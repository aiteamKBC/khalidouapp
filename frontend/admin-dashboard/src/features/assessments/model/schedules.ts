// Spec 024 phase 1: named questionnaire schedules, the month calendar and the
// outcome of assigning several tests. Shapes mirror
// specs/024-questionnaires/contracts.md section 1; the server decides and
// re-checks everything. Pure types and helpers only (no I/O, no React).

import type { AssessmentAccess, AssessmentKind, BankRow, Iso, Uuid } from "./contracts";
import {
  audienceProblem,
  cleanAudience,
  isEveryone,
  leaderScopeProblem,
  type AudienceDefinition,
} from "./assignments.ts";

export const SCHEDULE_LIMITS = {
  tests: 20,
  name: 160,
  openDay: 28,
  openDays: 27,
  repeatMonths: 36,
  remindDays: 26,
} as const;

// ---- server shapes ------------------------------------------------------------

export type ScheduleStatus = "active" | "paused" | "ended";
export type ScheduleRepeat = "once" | "every_months";

export type ScheduleTest = {
  rule_id: Uuid;
  instrument_id: Uuid;
  code: string;
  title: string;
  item_count: number;
  once: boolean;
  status: ScheduleStatus;
};

export type Schedule = {
  id: Uuid;
  name: string;
  status: ScheduleStatus;
  audience: AudienceDefinition;
  audience_phrase: string;
  is_everyone: boolean;
  open_day: number;
  open_days: number;
  repeat: ScheduleRepeat;
  repeat_months: number | null;
  /** "YYYY-MM" */
  first_month: string;
  last_month: string | null;
  remind_days_before: number | null;
  remind_overdue: boolean;
  /** In the past while a window is open now; null when nothing is left. */
  next_opens_at: Iso | null;
  next_closes_at: Iso | null;
  reached_count: number;
  question_count: number;
  tests: ScheduleTest[];
  can_edit: boolean;
  revision: number;
};

export type SchedulesList = { items: Schedule[]; timezone: string };

export type RefusalCode =
  | "not_found"
  | "not_yours"
  | "archived"
  | "staff_survey"
  | "draft_not_ready"
  | "unpublished"
  | "care_missing"
  | "exam_track"
  | "cannot_deliver";

export type Refused = {
  instrument_id: Uuid;
  title?: string;
  reason: string;
  code?: RefusalCode | string;
  problems?: string[];
};
export type Skipped = {
  instrument_id: Uuid;
  title?: string;
  reason: string;
  code?: string;
  rule_id?: Uuid | null;
};
export type ToPublish = { instrument_id: Uuid; title: string };
export type ScheduleWindow = { period: string; opens_at: Iso; closes_at: Iso };

export type SchedulePreview = {
  count: number;
  needs_confirmation: boolean;
  refused: Refused[];
  skipped: Skipped[];
  to_publish: ToPublish[];
  windows: ScheduleWindow[];
};

export type ScheduleTestInput = { instrument_id: Uuid; once: boolean };

export type ScheduleTiming = {
  name: string;
  audience: AudienceDefinition;
  open_day: number;
  open_days: number;
  repeat: ScheduleRepeat;
  repeat_months: number | null;
  first_month: string;
  last_month: string | null;
  remind_days_before: number | null;
  remind_overdue: boolean;
};
export type SchedulePreviewBody = ScheduleTiming & {
  tests: ScheduleTestInput[];
  publish_ready: boolean;
  /** Set while editing, so the schedule's own tests are not "already assigned". */
  schedule_id?: Uuid;
};
export type ScheduleCreateBody = ScheduleTiming & {
  tests: ScheduleTestInput[];
  publish_ready: boolean;
  confirm_count: number;
  request_key: string;
};
export type ScheduleUpdateBody = ScheduleTiming & {
  confirm_count: number;
  expected_revision: number;
};
export type ScheduleAddTestsBody = {
  tests: ScheduleTestInput[];
  publish_ready: boolean;
  expected_revision: number;
};
export type ScheduleSaveResult = {
  schedule: Schedule | null;
  refused: Refused[];
  skipped: Skipped[];
  published: Uuid[];
};

export type CalendarOpening = {
  schedule_id: Uuid;
  name: string;
  opens_at: Iso;
  closes_at: Iso;
  test_count: number;
  question_count: number;
  people_count: number;
  tests: { code: string; title: string; item_count: number }[];
};
export type CalendarWeek = {
  /** Company-timezone days, both inclusive, clipped to the month. */
  start: string;
  end: string;
  max_questions: number;
  groups: { questions: number; people: number }[];
};
export type CalendarPerson = {
  employee_id: Uuid;
  name: string;
  team_name: string | null;
  /** One number per entry of `weeks`. */
  weeks: number[];
};
export type ScheduleCalendar = {
  month: string;
  timezone: string;
  openings: CalendarOpening[];
  weeks: CalendarWeek[];
  people: CalendarPerson[];
};

// ---- months and days ------------------------------------------------------------

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const isMonth = (value: string) => MONTH.test(value);

/** "2026-12" + 1 = "2027-01". */
export function addMonths(month: string, count: number): string {
  const match = MONTH.exec(month);
  if (!match) return month;
  const index = Number(match[1]) * 12 + Number(match[2]) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** "YYYY-MM-DD" of an instant in the company timezone (UTC when the zone is unknown). */
export function dayIn(ms: number, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  try {
    return format(timeZone);
  } catch {
    return format("UTC");
  }
}

export const monthIn = (ms: number, timeZone: string) => dayIn(ms, timeZone).slice(0, 7);

/** The last day a window can be answered on: a close at midnight belongs to the day before. */
export const lastDay = (closesAt: Iso, timeZone: string) =>
  dayIn(Date.parse(closesAt) - 1, timeZone);

const dayNumber = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / 86_400_000;
const fromNumber = (value: number) => new Date(value * 86_400_000).toISOString().slice(0, 10);

const locale = (language: "en" | "ar") => (language === "ar" ? "ar-u-nu-latn" : "en-GB");

export function monthText(month: string, language: "en" | "ar"): string {
  if (!isMonth(month)) return month;
  return new Intl.DateTimeFormat(locale(language), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/** "10 Jan" for a "YYYY-MM-DD" day; `year` adds the year. */
export function dayText(day: string, language: "en" | "ar", year = false): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return new Intl.DateTimeFormat(locale(language), {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

/** Monday to Sunday, short names. */
export const weekdayNames = (language: "en" | "ar") =>
  Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(locale(language), { weekday: "short", timeZone: "UTC" }).format(
      // 5 January 1970 was a Monday.
      new Date((4 + index) * 86_400_000),
    ),
  );

// ---- the month grid -----------------------------------------------------------------

export type CalendarBar = {
  opening: CalendarOpening;
  /** 1 to 7, Monday first. */
  from: number;
  to: number;
  lane: number;
  startsHere: boolean;
  endsHere: boolean;
};
export type CalendarRow = {
  days: { day: string; inMonth: boolean }[];
  bars: CalendarBar[];
  lanes: number;
  week: CalendarWeek | null;
};

/** One row per week, Monday first, with every opening drawn on the days it is open. */
export function calendarRows(calendar: ScheduleCalendar): CalendarRow[] {
  if (!isMonth(calendar.month)) return [];
  const first = dayNumber(`${calendar.month}-01`);
  const last = dayNumber(`${addMonths(calendar.month, 1)}-01`) - 1;
  // Day 4 (5 January 1970) is a Monday.
  const monday = first - ((((first - 4) % 7) + 7) % 7);
  const openings = [...calendar.openings].sort(
    (a, b) => Date.parse(a.opens_at) - Date.parse(b.opens_at) || a.name.localeCompare(b.name),
  );
  const rows: CalendarRow[] = [];
  for (let start = monday; start <= last; start += 7) {
    const end = start + 6;
    const bars: CalendarBar[] = [];
    const laneEnds: number[] = [];
    for (const opening of openings) {
      const opens = dayNumber(dayIn(Date.parse(opening.opens_at), calendar.timezone));
      const closes = dayNumber(lastDay(opening.closes_at, calendar.timezone));
      if (closes < start || opens > end) continue;
      const from = Math.max(opens, start) - start + 1;
      const to = Math.min(closes, end) - start + 1;
      let lane = laneEnds.findIndex((busyUntil) => busyUntil < from);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = to;
      bars.push({ opening, from, to, lane, startsHere: opens >= start, endsHere: closes <= end });
    }
    rows.push({
      days: Array.from({ length: 7 }, (_, index) => ({
        day: fromNumber(start + index),
        inMonth: start + index >= first && start + index <= last,
      })),
      bars,
      lanes: laneEnds.length,
      week:
        calendar.weeks.find((week) => {
          const day = dayNumber(week.start);
          return day >= start && day <= end;
        }) ?? null,
    });
  }
  return rows;
}

/** Shade 0 (none) to 4 (the month's heaviest) of one person's week. */
export function loadStep(questions: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (questions <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((questions / max) * 4))) as 1 | 2 | 3 | 4;
}

export const heaviestWeek = (weeks: readonly CalendarWeek[]) =>
  weeks.reduce((max, week) => Math.max(max, week.max_questions), 0);

const personTotal = (person: CalendarPerson) => person.weeks.reduce((sum, value) => sum + value, 0);

/** Name or team contains the text; the heaviest month first, then by name. */
export function filterPeople(people: readonly CalendarPerson[], search: string): CalendarPerson[] {
  const term = search.trim().toLowerCase();
  return people
    .filter(
      (person) => !term || `${person.name} ${person.team_name ?? ""}`.toLowerCase().includes(term),
    )
    .sort((a, b) => personTotal(b) - personTotal(a) || a.name.localeCompare(b.name));
}

// ---- the form ----------------------------------------------------------------------

export type AudienceDraft = {
  who: "everyone" | "teams" | "people";
  teamIds: string[];
  employeeIds: string[];
};

export type FormTest = {
  id: Uuid;
  code: string;
  title: string;
  once: boolean;
  itemCount?: number;
  state?: BankRow["state"];
  track?: BankRow["track"];
};

export type ScheduleDraft = AudienceDraft & {
  name: string;
  openDay: string;
  openDays: string;
  repeat: ScheduleRepeat;
  repeatMonths: string;
  firstMonth: string;
  lastMonth: string;
  remindDaysBefore: string;
  remindOverdue: boolean;
  tests: FormTest[];
};

export const newAudience = (isHr: boolean): AudienceDraft => ({
  who: isHr ? "everyone" : "teams",
  teamIds: [],
  employeeIds: [],
});

export const newScheduleDraft = (
  firstMonth: string,
  isHr: boolean,
  tests: FormTest[] = [],
): ScheduleDraft => ({
  ...newAudience(isHr),
  name: "",
  openDay: "1",
  openDays: "7",
  repeat: "every_months",
  repeatMonths: "1",
  firstMonth,
  lastMonth: "",
  remindDaysBefore: "2",
  remindOverdue: false,
  tests,
});

export function audienceDraft(audience: AudienceDefinition): AudienceDraft {
  const draft: AudienceDraft = { who: "teams", teamIds: [], employeeIds: [] };
  if (isEveryone(audience)) return { ...draft, who: "everyone" };
  for (const clause of audience.include)
    for (const condition of clause.conditions) {
      if (condition.type === "teams") draft.teamIds.push(...condition.team_ids);
      if (condition.type === "people") draft.employeeIds.push(...condition.employee_ids);
    }
  if (draft.employeeIds.length > 0 && draft.teamIds.length === 0) draft.who = "people";
  return draft;
}

/** One include part with one condition: the only audience a schedule takes. */
export function audienceOf(draft: AudienceDraft): AudienceDefinition {
  return cleanAudience({
    include: [
      {
        conditions: [
          draft.who === "everyone"
            ? { type: "everyone" }
            : draft.who === "teams"
              ? { type: "teams", team_ids: draft.teamIds }
              : { type: "people", employee_ids: draft.employeeIds },
        ],
      },
    ],
    exclude: [],
  });
}

/** Tests still in the schedule: a removed test keeps an ended rule. */
export const activeTests = (schedule: Pick<Schedule, "tests" | "status">) =>
  schedule.status === "ended"
    ? schedule.tests
    : schedule.tests.filter((test) => test.status !== "ended");

export const draftFromSchedule = (schedule: Schedule): ScheduleDraft => ({
  ...audienceDraft(schedule.audience),
  name: schedule.name,
  openDay: String(schedule.open_day),
  openDays: String(schedule.open_days),
  repeat: schedule.repeat,
  repeatMonths: String(schedule.repeat_months ?? 1),
  firstMonth: schedule.first_month,
  lastMonth: schedule.last_month ?? "",
  remindDaysBefore: schedule.remind_days_before ? String(schedule.remind_days_before) : "",
  remindOverdue: schedule.remind_overdue,
  tests: activeTests(schedule).map((test) => ({
    id: test.instrument_id,
    code: test.code,
    title: test.title,
    once: test.once,
    itemCount: test.item_count,
  })),
});

export type DraftProblem =
  | "name"
  | "tests_none"
  | "tests_many"
  | "audience"
  | "audience_scope"
  | "open_day"
  | "open_days"
  | "repeat_months"
  | "first_month"
  | "last_month"
  | "remind";

const whole = (text: string, low: number, high: number) =>
  /^\d+$/.test(text.trim()) && Number(text) >= low && Number(text) <= high;

/** null, or why this audience can't be used. */
export function audienceIssue(
  draft: AudienceDraft,
  context: { isHr: boolean; ledTeamIds: string[] },
): "audience" | "audience_scope" | null {
  const audience = audienceOf(draft);
  if (audienceProblem(audience)) return "audience";
  if (!context.isHr && leaderScopeProblem(audience, context.ledTeamIds)) return "audience_scope";
  return null;
}

/** What stops a save, in screen order. Empty = ready. */
export function scheduleProblems(
  draft: ScheduleDraft,
  context: { isHr: boolean; ledTeamIds: string[]; editing?: boolean },
): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (!draft.name.trim() || draft.name.trim().length > SCHEDULE_LIMITS.name) problems.push("name");
  if (!context.editing) {
    if (draft.tests.length === 0) problems.push("tests_none");
    if (draft.tests.length > SCHEDULE_LIMITS.tests) problems.push("tests_many");
  }
  const audience = audienceIssue(draft, context);
  if (audience) problems.push(audience);
  if (!whole(draft.openDay, 1, SCHEDULE_LIMITS.openDay)) problems.push("open_day");
  if (!whole(draft.openDays, 1, SCHEDULE_LIMITS.openDays)) problems.push("open_days");
  if (
    draft.repeat === "every_months" &&
    !whole(draft.repeatMonths, 1, SCHEDULE_LIMITS.repeatMonths)
  )
    problems.push("repeat_months");
  if (!isMonth(draft.firstMonth)) problems.push("first_month");
  if (
    draft.repeat === "every_months" &&
    draft.lastMonth &&
    (!isMonth(draft.lastMonth) || draft.lastMonth < draft.firstMonth)
  )
    problems.push("last_month");
  if (draft.remindDaysBefore && !whole(draft.remindDaysBefore, 1, SCHEDULE_LIMITS.remindDays))
    problems.push("remind");
  return problems;
}

export const scheduleTiming = (draft: ScheduleDraft): ScheduleTiming => ({
  name: draft.name.trim(),
  audience: audienceOf(draft),
  open_day: Number(draft.openDay),
  open_days: Number(draft.openDays),
  repeat: draft.repeat,
  repeat_months: draft.repeat === "every_months" ? Number(draft.repeatMonths) : null,
  first_month: draft.firstMonth,
  last_month: draft.repeat === "every_months" && draft.lastMonth ? draft.lastMonth : null,
  remind_days_before: draft.remindDaysBefore ? Number(draft.remindDaysBefore) : null,
  remind_overdue: draft.remindOverdue,
});

/** Each test once; "once" is the only choice in a schedule that never repeats. */
export const testInputs = (
  tests: readonly FormTest[],
  repeat: ScheduleRepeat,
): ScheduleTestInput[] =>
  [...new Map(tests.map((test) => [test.id, test])).values()].map((test) => ({
    instrument_id: test.id,
    once: repeat === "once" || test.once,
  }));

/** Questions one person answers when every test opens: the first window's load. */
export const questionTotal = (tests: readonly { itemCount?: number }[]) =>
  tests.reduce((sum, test) => sum + (test.itemCount ?? 0), 0);

// ---- what a schedule offers ------------------------------------------------------------

export function scheduleActions(schedule: Pick<Schedule, "status" | "can_edit" | "tests">) {
  const open = schedule.can_edit && schedule.status !== "ended";
  return {
    edit: open,
    pause: open && schedule.status === "active",
    resume: open && schedule.status === "paused",
    end: open,
    addTests: open && activeTests(schedule).length < SCHEDULE_LIMITS.tests,
  };
}

/** Working schedules first (soonest opening on top), ended ones last. */
export function sortSchedules(items: readonly Schedule[]): Schedule[] {
  const rank = { active: 0, paused: 1, ended: 2 } as const;
  const opens = (schedule: Schedule) =>
    schedule.next_opens_at ? Date.parse(schedule.next_opens_at) : Number.MAX_SAFE_INTEGER;
  return [...items].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] || opens(a) - opens(b) || a.name.localeCompare(b.name),
  );
}

/** Whether the schedule's window is open at `now`, comes later, or none is left. */
export function windowState(
  schedule: Pick<Schedule, "status" | "next_opens_at" | "next_closes_at">,
  now: number,
): "open" | "next" | "none" {
  if (schedule.status === "ended" || !schedule.next_opens_at) return "none";
  return Date.parse(schedule.next_opens_at) <= now ? "open" : "next";
}

// ---- ticking tests in the bank ---------------------------------------------------------

/** Why a bank row can't be ticked, or null when it can (drafts can). */
export function untickable(
  access: AssessmentAccess | undefined,
  row: {
    kind: AssessmentKind;
    state: BankRow["state"];
    can_edit: boolean;
    content_withheld: boolean;
  },
): "staff_survey" | "retired" | "not_yours" | null {
  if (row.kind === "staff_survey") return "staff_survey";
  if (row.state === "retired") return "retired";
  if (!access?.is_hr && (!row.can_edit || row.content_withheld)) return "not_yours";
  return null;
}

// ---- outcome of a save -------------------------------------------------------------------

export type OutcomeLine = { id: string; title: string; reason?: string; code?: string };
export type Outcome = {
  assigned: OutcomeLine[];
  /** Published in this step (also in `assigned` when they went out). */
  published: OutcomeLine[];
  skipped: OutcomeLine[];
  refused: (OutcomeLine & { problems: string[] })[];
};

/** Groups what the server answered, naming each test as the screen showed it. */
export function outcomeOf(
  chosen: readonly { id: string; title: string }[],
  result: {
    assignedIds: readonly string[];
    published?: readonly string[];
    skipped?: readonly Skipped[];
    refused?: readonly Refused[];
  },
): Outcome {
  const titles = new Map(chosen.map((test) => [test.id, test.title]));
  const line = (id: string, title?: string): OutcomeLine => ({
    id,
    title: titles.get(id) ?? title ?? "",
  });
  return {
    assigned: [...new Set(result.assignedIds)].map((id) => line(id)),
    published: [...new Set(result.published ?? [])].map((id) => line(id)),
    skipped: (result.skipped ?? []).map((row) => ({
      ...line(row.instrument_id, row.title),
      reason: row.reason,
      code: row.code,
    })),
    refused: (result.refused ?? []).map((row) => ({
      ...line(row.instrument_id, row.title),
      reason: row.reason,
      code: row.code,
      problems: row.problems ?? [],
    })),
  };
}

/** Of the tests sent, the ones the schedule took. */
export function acceptedIds(
  sent: readonly ScheduleTestInput[],
  result: Pick<ScheduleSaveResult, "schedule" | "refused" | "skipped">,
): string[] {
  if (!result.schedule) return [];
  const left = new Set([...result.refused, ...result.skipped].map((row) => row.instrument_id));
  return sent.map((test) => test.instrument_id).filter((id) => !left.has(id));
}

/** How many of the chosen tests would really go out. */
export const assignableCount = (
  chosen: number,
  preview: { refused?: readonly unknown[]; skipped?: readonly unknown[] } | undefined,
) =>
  preview
    ? Math.max(0, chosen - (preview.refused?.length ?? 0) - (preview.skipped?.length ?? 0))
    : 0;

/** {refused, skipped} carried by an error (ASSESSMENT_BULK_NOTHING, ASSESSMENT_RULE_DUPLICATE). */
export function listsFromError(details: Record<string, unknown> | undefined): {
  refused: Refused[];
  skipped: Skipped[];
} {
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  return { refused: list<Refused>(details?.refused), skipped: list<Skipped>(details?.skipped) };
}

// ---- page tabs (in the URL) ---------------------------------------------------------------

export const SCHEDULE_TABS = ["schedules", "calendar", "survey"] as const;
export type ScheduleTab = (typeof SCHEDULE_TABS)[number];
export const parseScheduleTab = (value: unknown): ScheduleTab =>
  SCHEDULE_TABS.find((tab) => tab === value) ?? "schedules";
