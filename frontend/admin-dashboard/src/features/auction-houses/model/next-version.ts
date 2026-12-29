/** Publishing a routine task again: the form filled in from the last version, and what is different this time. */
import {
  audienceOf,
  kindOf,
  lengthChoices,
  lengthOf,
  negotiableOf,
  quantityOf,
  wholeBidsOf,
} from "./auction-terms.ts";
import type { CreateTaskBody } from "./requests";
import {
  AUDIENCE_NAMES,
  CHANGE_NAMES,
  KIND_NAMES,
  NO,
  YES,
  shownText,
  type Difference,
  type Shown,
} from "./routines.ts";
import {
  changeRule,
  checklistOf,
  emptyDraft,
  emptyPart,
  fieldMode,
  labelsOf,
  metricsIn,
  ruleValue,
  toNumber,
  type Draft,
  type FormField,
  type FormSettings,
  type RuleKey,
  type Rules,
} from "./task-form.ts";
import type { Name, RoutineNext, SettingValue } from "./types";
import { PRIORITY_NAMES } from "./work.ts";

const say = (en: string, ar: string): Name => ({ en, ar });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const typed = (n: number | null | undefined) => (n == null ? "" : String(n));

export type KeptFile = RoutineNext["files"][number];
/** What the form starts from. `carried`: settings of the last version that this form has no control for; they
 *  go along unchanged. */
export type Start = {
  draft: Draft;
  rules: Rules;
  files: KeptFile[];
  carried: Record<string, SettingValue>;
};

/** yyyy-mm-dd some days later, by the calendar, so a change of the clocks never moves it. */
export function dayAfter(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + days)).toISOString().slice(0, 10);
}
export const dayOf = (now: Date): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

const FORM_RULES: RuleKey[] = ["metrics.list", "work.dependencies_block_start", "acceptance.steps"];
/** These arrive as terms of the auction, which say what was really published. */
const TERM_RULES: string[] = ["auction.length_hours", "auction.audience", "deadline.negotiable"];

export function startFrom(next: RoutineNext, settings: FormSettings, today: string): Start {
  const date = (days: number | null) => (days === null ? "" : dayAfter(today, days));
  let rules: Rules = {};
  const rule = (key: RuleKey, value: SettingValue | undefined) => {
    if (value !== undefined && value !== null) rules = changeRule(settings, rules, key, value);
  };
  rule("auction.length_hours", next.length_hours);
  rule("auction.audience", next.audience);
  if (next.days !== null || next.parts.some((part) => part.days !== null))
    rule("deadline.negotiable", next.negotiable);
  for (const key of FORM_RULES) rule(key, next.task_settings[key]);
  const { bulk, length_hours: length } = next;
  const draft: Draft = {
    ...emptyDraft(),
    title: next.title,
    description: next.description ?? "",
    labels: [...next.labels],
    priority: next.priority,
    scores: Object.fromEntries(next.metrics.map((metric) => [metric.metric_id, metric.score])),
    deadline: date(next.days),
    hours:
      next.estimated_minutes === null
        ? ""
        : typed(Math.round((next.estimated_minutes / 60) * 100) / 100),
    checklist: [...next.checklist],
    min: typed(next.min_points),
    max: typed(next.max_points),
    lengthText:
      length !== null && !lengthChoices(settings).includes(length) ? String(length) : null,
    teamIds: [...next.team_ids],
    employeeIds: [...next.employee_ids],
    kind: next.kind,
    wholeBids: next.kind === "split" ? next.whole_bids : null,
    ...(bulk
      ? {
          units: String(bulk.units),
          unit: { ...bulk.unit },
          least: bulk.least === null ? null : String(bulk.least),
          most: typed(bulk.most),
        }
      : {}),
    ...(next.parts.length
      ? {
          parts: next.parts.map((part) => ({
            ...emptyPart(),
            title: part.title,
            description: part.description,
            min: typed(part.min_points),
            max: typed(part.max_points),
            deadline: date(part.days),
          })),
        }
      : {}),
  };
  const carried = Object.fromEntries(
    Object.entries(next.task_settings).filter(
      ([key]) => !(FORM_RULES as string[]).includes(key) && !TERM_RULES.includes(key),
    ),
  );
  return { draft, rules, files: [...next.files], carried };
}

/** The files still to be copied. When somebody published meanwhile, the same files have new ids. */
export const keptNow = (kept: KeptFile[], latest: KeptFile[]): KeptFile[] =>
  kept.map(
    (file) =>
      latest.find((one) => one.id === file.id) ??
      latest.find(
        (one) => one.file_name === file.file_name && one.size_bytes === file.size_bytes,
      ) ??
      file,
  );

export function versionBody(
  body: CreateTaskBody,
  next: Pick<RoutineNext, "routine">,
  kept: KeptFile[],
  carried: Start["carried"],
): CreateTaskBody {
  const settings = { ...carried, ...body.task_settings };
  return {
    ...body,
    ...(Object.keys(settings).length ? { task_settings: settings } : {}),
    next_version: {
      routine_id: next.routine.id,
      number: next.routine.number,
      file_ids: kept.map((file) => file.id),
    },
  };
}

/* ---------- different this time ---------- */

/** What to put back: boxes of the draft, rules, or the copied files. */
export type Undo = { draft?: (keyof Draft)[]; rules?: RuleKey[]; files?: true };
export type Edited = Difference & { undo: Undo };
export type Now = { draft: Draft; rules: Rules; kept: KeptFile[]; added: number };

export function putBack(
  now: { draft: Draft; rules: Rules },
  start: Start,
  undo: Undo,
): { draft: Draft; rules: Rules } {
  const draft = {
    ...now.draft,
    ...Object.fromEntries((undo.draft ?? []).map((key) => [key, start.draft[key]])),
  } as Draft;
  const rules = { ...now.rules };
  for (const key of undo.rules ?? []) {
    if (start.rules[key]) rules[key] = start.rules[key];
    else delete rules[key];
  }
  return { draft, rules };
}

const CHANGED: Shown = { as: "changed" };
const number = (text: string): Shown => {
  const n = toNumber(text);
  return n === null ? shownText(text) : { as: "number", n };
};
const date = (day: string): Shown => (day ? { as: "date", day } : null);
const name = (value: Name | undefined): Shown => (value ? { as: "name", name: value } : null);
const many = (list: string[]): Shown => shownText(list.join(", "));

/** Only what differs from the last version, in the order of the form. */
export function differences(
  start: Start,
  now: Now,
  settings: FormSettings,
  published: boolean,
): Edited[] {
  const was = start.draft,
    is = { ...now.draft, kind: kindOf(now.draft, settings) },
    found: Edited[] = [];
  const shows = (field: FormField) => fieldMode(settings, field) !== "off";
  const add = (
    key: string,
    label: Name,
    from: Shown,
    to: Shown,
    undo: Undo,
    differs = !same(from, to),
  ) => {
    if (differs) found.push({ key, name: label, from, to, undo });
  };
  /** Both sides can only be described as "changed". */
  const touched = (key: string, label: Name, differs: boolean, undo: Undo) =>
    add(key, label, null, CHANGED, undo, differs);
  const rule = (key: RuleKey) =>
    [ruleValue(settings, start.rules, key), ruleValue(settings, now.rules, key)] as const;

  if (published)
    add("kind", CHANGE_NAMES.kind, name(KIND_NAMES[was.kind]), name(KIND_NAMES[is.kind]), {
      draft: ["kind"],
    });
  add("title", CHANGE_NAMES.title, shownText(was.title), shownText(is.title), { draft: ["title"] });
  if (shows("description"))
    touched(
      "description",
      CHANGE_NAMES.description,
      was.description.trim() !== is.description.trim(),
      { draft: ["description"] },
    );
  if (shows("attachments"))
    add(
      "files",
      say("Files", "الملفات"),
      many(start.files.map((file) => file.file_name)),
      now.added ? CHANGED : many(now.kept.map((file) => file.file_name)),
      { files: true },
      now.added > 0 || now.kept.length !== start.files.length,
    );
  if (shows("labels"))
    add("labels", say("Labels", "التصنيفات"), many(labelsOf(was)), many(labelsOf(is)), {
      draft: ["labels", "labelText"],
    });
  if (shows("priority"))
    add(
      "priority",
      CHANGE_NAMES.priority,
      was.priority && name(PRIORITY_NAMES[was.priority]),
      is.priority && name(PRIORITY_NAMES[is.priority]),
      { draft: ["priority"] },
    );

  if (published) {
    if (is.kind === "bulk") {
      const before = quantityOf(was, settings),
        after = quantityOf(is, settings);
      if (was.kind === "bulk")
        add("units", CHANGE_NAMES.units, number(was.units), number(is.units), { draft: ["units"] });
      if (was.kind === "bulk")
        add("unit", CHANGE_NAMES.unit, name(before.unit), name(after.unit), { draft: ["unit"] });
      add(
        "least",
        say("Least for one person", "أقل كمية للشخص"),
        number(before.least),
        number(after.least),
        { draft: ["least"] },
      );
      add(
        "most",
        say("Most for one person", "أكبر كمية للشخص"),
        number(before.most),
        number(after.most),
        { draft: ["most"] },
      );
    }
    if (is.kind === "split") {
      if (was.kind === "split")
        touched("parts", CHANGE_NAMES.parts, !same(was.parts, is.parts), { draft: ["parts"] });
      add(
        "whole",
        say("One bid for everything", "عرض واحد لكل الأجزاء"),
        name(wholeBidsOf(was, settings) ? YES : NO),
        name(wholeBidsOf(is, settings) ? YES : NO),
        { draft: ["wholeBids"] },
      );
    } else {
      add("min_points", CHANGE_NAMES.min_points, number(was.min), number(is.min), {
        draft: ["min"],
      });
      add("max_points", CHANGE_NAMES.max_points, number(was.max), number(is.max), {
        draft: ["max"],
      });
    }
    const hours = (draft: Draft, rules: Rules): Shown => {
      const n = lengthOf(draft, settings, rules);
      return n === null ? null : { as: "hours", n };
    };
    add("length_hours", CHANGE_NAMES.length_hours, hours(was, start.rules), hours(is, now.rules), {
      draft: ["lengthText"],
      rules: ["auction.length_hours"],
    });
    const from = audienceOf(settings, start.rules),
      to = audienceOf(settings, now.rules);
    const people =
      (to === "teams" && !same([...was.teamIds].sort(), [...is.teamIds].sort())) ||
      (to === "people" && !same([...was.employeeIds].sort(), [...is.employeeIds].sort()));
    const audience: Undo = { draft: ["teamIds", "employeeIds"], rules: ["auction.audience"] };
    if (from !== to)
      add(
        "audience",
        CHANGE_NAMES.audience,
        name(AUDIENCE_NAMES[from]),
        name(AUDIENCE_NAMES[to]),
        audience,
      );
    else touched("audience", CHANGE_NAMES.audience, people, audience);
  }

  if (shows("metrics")) {
    const list = rule("metrics.list");
    touched(
      "metrics",
      CHANGE_NAMES.metrics,
      !same(list[0], list[1]) ||
        metricsIn(settings, now.rules).some(
          (metric) => metric.active && was.scores[metric.id] !== is.scores[metric.id],
        ),
      { draft: ["scores"], rules: ["metrics.list"] },
    );
  }
  if (shows("deadline")) {
    add("start", say("Start date", "تاريخ البدء"), date(was.start), date(is.start), {
      draft: ["start"],
    });
    add("deadline", say("Deadline", "موعد التسليم"), date(was.deadline), date(is.deadline), {
      draft: ["deadline"],
    });
    if (published && is.deadline)
      add(
        "negotiable",
        CHANGE_NAMES.negotiable,
        name(negotiableOf(settings, start.rules) ? YES : NO),
        name(negotiableOf(settings, now.rules) ? YES : NO),
        { rules: ["deadline.negotiable"] },
      );
  }
  if (shows("estimate"))
    add(
      "estimate",
      say("Expected hours", "الساعات المتوقعة"),
      number(was.hours),
      number(is.hours),
      { draft: ["hours"] },
    );
  if (shows("checklist"))
    touched(
      "checklist",
      say("Checklist", "قائمة التحقق"),
      !same(checklistOf(was), checklistOf(is)),
      { draft: ["checklist", "checkText"] },
    );
  if (shows("dependencies")) {
    const blocks = rule("work.dependencies_block_start");
    touched(
      "dependencies",
      say("Depends on", "تعتمد على"),
      is.dependsOn.length > 0 || !same(blocks[0], blocks[1]),
      { draft: ["dependsOn"], rules: ["work.dependencies_block_start"] },
    );
  }
  const steps = rule("acceptance.steps");
  touched("acceptance", say("Who accepts the work", "من يقبل العمل"), !same(steps[0], steps[1]), {
    rules: ["acceptance.steps"],
  });
  return found;
}
