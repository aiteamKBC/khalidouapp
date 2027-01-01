/** The task form: what it shows, what it checks and what it sends. The house's resolved rules decide. */
import type { AssignBody, CreateTaskBody, NewTaskBody, UpdateTaskBody } from "./requests";
import type { Can, Kind, Member, Metric, Name, Priority, SettingValue, TaskDetail } from "./types";

export type FormSettings = Record<string, SettingValue>;
export type FormField =
  | "description"
  | "attachments"
  | "metrics"
  | "deadline"
  | "priority"
  | "labels"
  | "estimate"
  | "checklist"
  | "dependencies";
export type PartField = "title" | "description" | "min" | "max" | "deadline";
/** `why` is the reason for changing agreed points. A part is named by its number from 1. */
export type ErrorField =
  | "title"
  | "person"
  | "points"
  | "reason"
  | "why"
  | "start"
  | "min"
  | "max"
  | "length"
  | "audience"
  | "units"
  | "unit"
  | "least"
  | "most"
  | "parts"
  | "routine"
  | `part.${number}.${PartField}`
  | FormField;
export type FormErrors = Partial<Record<ErrorField, Name>>;

export const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILES = 20;

/** One part while it is typed. `description` null: the task's own. */
export type PartDraft = {
  title: string;
  description: string | null;
  min: string;
  max: string;
  deadline: string;
};
export const emptyPart = (): PartDraft => ({
  title: "",
  description: null,
  min: "",
  max: "",
  deadline: "",
});

export type Draft = {
  title: string;
  description: string;
  labels: string[];
  /** Typed in the "add" box and not added yet. It still counts, so nobody loses the last item. */
  labelText: string;
  priority: Priority | null;
  personId: string | null;
  points: string;
  reason: string;
  why: string;
  /** Only metrics that were scored. Leaving one alone sends nothing for it. */
  scores: Record<string, number>;
  start: string;
  deadline: string;
  hours: string;
  checklist: string[];
  checkText: string;
  dependsOn: string[];
  /** The terms of an auction. The length, the audience and "negotiable" are rules, so they live in `Rules`. */
  min: string;
  max: string;
  /** Hours typed by hand; null while one of the ready lengths is chosen. */
  lengthText: string | null;
  teamIds: string[];
  employeeIds: string[];
  kind: Kind;
  units: string;
  /** Null in the next four: nobody touched it, so it follows the rules. An empty `most` means no limit. */
  unit: Name | null;
  least: string | null;
  most: string | null;
  wholeBids: boolean | null;
  parts: PartDraft[];
};
export const emptyDraft = (): Draft => ({
  title: "",
  description: "",
  labels: [],
  labelText: "",
  priority: null,
  personId: null,
  points: "",
  reason: "",
  why: "",
  scores: {},
  start: "",
  deadline: "",
  hours: "",
  checklist: [],
  checkText: "",
  dependsOn: [],
  min: "",
  max: "",
  lengthText: null,
  teamIds: [],
  employeeIds: [],
  kind: "single",
  units: "",
  unit: null,
  least: null,
  most: null,
  wholeBids: null,
  parts: [emptyPart(), emptyPart()],
});
export const draftFrom = (task: TaskDetail): Draft => ({
  ...emptyDraft(),
  title: task.title,
  description: task.description ?? "",
  labels: [...task.labels],
  priority: task.priority,
  personId: task.holder?.id ?? null,
  points: task.points === null ? "" : String(task.points),
  scores: Object.fromEntries(task.metrics.map((metric) => [metric.id, metric.score])),
  start: task.start_date ?? "",
  deadline: task.deadline ?? "",
  hours:
    task.estimated_minutes === null
      ? ""
      : String(Math.round((task.estimated_minutes / 60) * 100) / 100),
  // Offered before as a quantity or in parts: publishing again starts from what it was. The points are typed anew.
  kind: task.lot?.units === 1 ? "single" : (task.lot?.kind ?? "single"),
  units: task.lot?.units ? String(task.lot.units) : "",
  unit: task.lot?.unit ?? null,
  ...(task.parts.length > 1
    ? {
        parts: task.parts.map((part) => ({
          ...emptyPart(),
          title: part.title,
          description: part.description,
          deadline: part.deadline ?? "",
        })),
      }
    : {}),
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const sameDraft = (a: Draft, b: Draft): boolean => same(a, b);

/* ---------- the rules of the house ---------- */

export function fieldMode(settings: FormSettings, field: FormField): "off" | "shown" | "required" {
  const value = settings[`task_form.${field}`];
  return value === "off" || value === "required" ? value : "shown";
}
/** The reader may edit the task but has a part in the work, so its deadline, metrics and rules are for someone else
 *  to change. */
export const termsClosed = (can: Pick<Can, "edit" | "edit_terms"> | undefined): boolean =>
  Boolean(can?.edit) && can?.edit_terms === false;
export const directAllowed = (settings: FormSettings): boolean =>
  settings["assignment.direct"] !== false;

/** The rules that can be changed while creating: a task may set them, and they already act on a task given
 *  directly or published. Later milestones add theirs (acceptance, helpers, bonus) when those exist. */
export type RuleKey =
  | "metrics.list"
  | "work.dependencies_block_start"
  | "acceptance.steps"
  | "auction.length_hours"
  | "auction.audience"
  | "deadline.negotiable";
const AUCTION_RULES: RuleKey[] = [
  "auction.length_hours",
  "auction.audience",
  "deadline.negotiable",
];
export type Scope = "task" | "house";
export type Rules = Partial<Record<RuleKey, { value: SettingValue; scope: Scope }>>;

export const ruleValue = (settings: FormSettings, rules: Rules, key: RuleKey): SettingValue =>
  rules[key] ? rules[key].value : (settings[key] ?? null);
/** Going back to the house's own value forgets the change. */
export function changeRule(
  settings: FormSettings,
  rules: Rules,
  key: RuleKey,
  value: SettingValue,
): Rules {
  const next = { ...rules };
  if (same(settings[key], value)) delete next[key];
  else next[key] = { value, scope: rules[key]?.scope ?? "task" };
  return next;
}
export function rulesFor(rules: Rules, scope: Scope): Record<string, SettingValue> {
  return Object.fromEntries(
    Object.entries(rules)
      .filter(([, rule]) => rule.scope === scope)
      .map(([key, rule]) => [key, rule.value]),
  );
}
export function metricsIn(settings: FormSettings, rules: Rules = {}): Metric[] {
  const value = ruleValue(settings, rules, "metrics.list");
  return Array.isArray(value) ? (value as Metric[]) : [];
}

/** Changes to rules that this way of handing out work does not use are left behind. */
export function withoutRules(rules: Rules, dropped: readonly RuleKey[] = AUCTION_RULES): Rules {
  return Object.fromEntries(
    Object.entries(rules).filter(([key]) => !dropped.includes(key as RuleKey)),
  );
}

export type LimitState = "ok" | "warn" | "block";
/** `holdsThis`: the person already holds this task, so it must not count against them. */
export function limitState(settings: FormSettings, member: Member, holdsThis = false): LimitState {
  const max = settings["work.max_open_tasks"];
  if (typeof max !== "number") return "ok";
  const full = holdsThis ? member.open_tasks - 1 >= max : member.at_limit;
  if (!full) return "ok";
  return settings["work.limit_action"] === "block" ? "block" : "warn";
}

/* ---------- reading what was typed ---------- */

/** Accepts Arabic and Persian digits and the Arabic decimal mark. Null when it is not a plain number. */
export function toNumber(text: string): number | null {
  const plain = text
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace("٫", ".");
  return /^(\d+(\.\d*)?|\.\d+)$/.test(plain) ? Number(plain) : null;
}
/** Adds what is typed to a list, once, without blanks. A pasted list becomes several items. */
export function addItems(items: string[], typed: string, unique = false): string[] {
  const found = typed
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  return unique ? [...new Set([...items, ...found])] : [...items, ...found];
}
export const labelsOf = (draft: Draft) => addItems(draft.labels, draft.labelText, true);
export const checklistOf = (draft: Draft) =>
  addItems(draft.checklist, draft.checkText)
    .map((item) => item.trim())
    .filter(Boolean);
const minutesOf = (draft: Draft) => {
  const hours = toNumber(draft.hours);
  return hours === null ? null : Math.round(hours * 60);
};

/* ---------- checking ---------- */

const say = (en: string, ar: string): Name => ({ en, ar });

/** What is wrong with a number of points, by the house's precision. Null when it is fine. */
export function pointsProblem(text: string, settings: FormSettings): Name | null {
  const points = toNumber(text);
  const half = settings["points.precision"] === "half";
  if (points === null || points <= 0)
    return say("Enter the points as a number above zero.", "اكتب النقاط رقمًا أكبر من صفر.");
  if (points > 1_000_000)
    return say("Enter 1,000,000 points or fewer.", "اكتب 1,000,000 نقطة أو أقل.");
  if (!Number.isInteger(half ? points * 2 : points))
    return half
      ? say(
          "This house uses whole and half points, for example 12 or 12.5.",
          "تستخدم هذه الدار النقاط الصحيحة وأنصافها، مثل 12 أو 12.5.",
        )
      : say("This house uses whole points only.", "تستخدم هذه الدار النقاط الصحيحة فقط.");
  return null;
}

export type Check = {
  settings: FormSettings;
  members: Member[];
  rules?: Rules;
  fileCount?: number;
  /** The server asked for a reason, so ask even if our copy of the numbers says otherwise. */
  reasonNeeded?: boolean;
  /** Who holds the task now, when it is being given to someone again. */
  holderId?: string | null;
  /** What the holder agreed to. */
  agreed?: number | null;
  whyNeeded?: boolean;
};
/** The holder keeps the work and only its points change: that takes a written reason. */
export const changesAgreed = (
  draft: Draft,
  holderId?: string | null,
  agreed?: number | null,
): boolean =>
  Boolean(holderId) &&
  draft.personId === holderId &&
  agreed != null &&
  toNumber(draft.points) !== null &&
  toNumber(draft.points) !== agreed;

/** True for managers and admins alike, so nobody sets the points of their own work. */
export const OWN_WORK = say(
  "You cannot give work to yourself. Choose someone else, or ask another manager or an admin to give it to you.",
  "لا يمكنك إسناد العمل إلى نفسك. اختر شخصًا آخر، أو اطلب من مدير آخر أو أحد المسؤولين إسناده إليك.",
);

export function checkAssignment(
  draft: Draft,
  { settings, members, reasonNeeded, holderId, agreed, whyNeeded }: Check,
): FormErrors {
  const errors: FormErrors = {};
  const member = members.find((one) => one.id === draft.personId);
  const limit = member ? limitState(settings, member, member.id === holderId) : "ok";
  if (!member) errors.person = say("Choose who will do this task.", "اختر من سينفّذ هذه المهمة.");
  else if (member.is_you && !member.can_assign_self) errors.person = OWN_WORK;
  else if (limit === "block")
    errors.person = say(
      `${member.name} is at the open-task limit of this house. Choose someone else.`,
      `بلغ ${member.name} حد المهام المفتوحة في هذه الدار. اختر شخصًا آخر.`,
    );
  else if ((limit === "warn" || reasonNeeded) && !draft.reason.trim())
    errors.reason = say(
      "Write why this task should go to them anyway.",
      "اكتب سبب إسناد المهمة رغم بلوغ الحد.",
    );
  else if (draft.reason.trim().length > 1000)
    errors.reason = say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.");

  const points = pointsProblem(draft.points, settings);
  if (points) errors.points = points;
  if (changesAgreed(draft, holderId, agreed) || whyNeeded) {
    if (!draft.why.trim())
      errors.why = say(
        "Write why the agreed points change.",
        "اكتب سبب تغيير النقاط المتفق عليها.",
      );
    else if (draft.why.trim().length > 1000)
      errors.why = say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.");
  }
  return errors;
}

/** The fields a task has whether it is new or being edited. `before` is the saved task: a rule that became
 *  "required" later does not stop someone from correcting a title. */
export function checkFields(
  draft: Draft,
  { settings, rules, before }: Pick<Check, "settings" | "rules"> & { before?: Draft },
): FormErrors {
  const errors: FormErrors = {};
  const visible = (field: FormField) => fieldMode(settings, field) !== "off";
  const missing = (field: FormField, now: unknown, saved: unknown, empty: boolean) =>
    empty && fieldMode(settings, field) === "required" && !(before && same(now, saved));

  if (!draft.title.trim()) errors.title = say("Give the task a title.", "اكتب عنوانًا للمهمة.");
  else if (draft.title.trim().length > 255)
    errors.title = say("Keep the title under 255 letters.", "اجعل العنوان أقل من 255 حرفًا.");

  if (missing("description", draft.description, before?.description, !draft.description.trim()))
    errors.description = say(
      "Describe the task. This house requires it.",
      "اكتب وصف المهمة، فهو إلزامي في هذه الدار.",
    );
  else if (visible("description") && draft.description.trim().length > 1000)
    errors.description = say(
      `Shorten the description by ${draft.description.trim().length - 1000} letters. The limit is 1,000.`,
      `الوصف أطول من الحد (1000 حرف) بمقدار ${draft.description.trim().length - 1000}.`,
    );

  const labels = labelsOf(draft);
  if (missing("labels", labels, before?.labels, !labels.length))
    errors.labels = say("Add at least one label.", "أضف تصنيفًا واحدًا على الأقل.");
  else if (visible("labels") && labels.length > 20)
    errors.labels = say("Use 20 labels or fewer.", "استخدم 20 تصنيفًا أو أقل.");
  else if (visible("labels") && labels.some((label) => label.length > 40))
    errors.labels = say("A label can be up to 40 letters.", "الحد الأقصى للتصنيف 40 حرفًا.");

  if (missing("priority", draft.priority, before?.priority, !draft.priority))
    errors.priority = say("Choose a priority.", "اختر الأولوية.");

  const active = metricsIn(settings, rules).filter((metric) => metric.active);
  const scored = active.some((metric) => draft.scores[metric.id] !== undefined);
  if (missing("metrics", draft.scores, before?.scores, !scored))
    errors.metrics = active.length
      ? say("Score at least one metric.", "قيّم مقياسًا واحدًا على الأقل.")
      : say(
          "This house requires metrics, but none is in use. Turn one on.",
          "المقاييس إلزامية في هذه الدار ولا يوجد مقياس مستخدم. فعّل واحدًا.",
        );

  if (missing("deadline", draft.deadline, before?.deadline, !draft.deadline))
    errors.deadline = say("Choose a deadline.", "اختر موعد التسليم.");
  else if (visible("deadline") && draft.start && draft.deadline && draft.start > draft.deadline)
    errors.deadline = say(
      "The deadline is before the start date. Move one of them.",
      "موعد التسليم يسبق تاريخ البدء. غيّر أحدهما.",
    );

  const minutes = minutesOf(draft);
  if (missing("estimate", draft.hours, before?.hours, !draft.hours.trim()))
    errors.estimate = say("Enter how many hours you expect.", "اكتب عدد الساعات المتوقع.");
  else if (
    visible("estimate") &&
    draft.hours.trim() &&
    (minutes === null || minutes < 1 || minutes > 100_000)
  )
    errors.estimate = say(
      "Enter hours as a number, for example 2 or 1.5.",
      "اكتب الساعات رقمًا، مثل 2 أو 1.5.",
    );
  return errors;
}

export const checkNewTask = (draft: Draft, check: Check): FormErrors => ({
  ...checkNewFields(draft, check),
  ...checkAssignment(draft, check),
});
/** Everything about a new task except who does it. */
export function checkNewFields(draft: Draft, check: Check): FormErrors {
  const { settings, fileCount = 0 } = check;
  const errors = checkFields(draft, check);
  const needs = (field: FormField, empty: boolean) =>
    empty && fieldMode(settings, field) === "required";
  const checklist = checklistOf(draft);
  if (needs("attachments", !fileCount))
    errors.attachments = say(
      "Add at least one photo or file.",
      "أضف صورة أو ملفًا واحدًا على الأقل.",
    );
  if (needs("checklist", !checklist.length))
    errors.checklist = say("Add at least one item.", "أضف بندًا واحدًا على الأقل.");
  else if (
    fieldMode(settings, "checklist") !== "off" &&
    (checklist.length > 100 || checklist.some((item) => item.length > 500))
  )
    errors.checklist = say(
      "Use up to 100 items of up to 500 letters each.",
      "الحد 100 بند، وكل بند حتى 500 حرف.",
    );
  if (needs("dependencies", !draft.dependsOn.length))
    errors.dependencies = say(
      "Choose at least one task that must finish first.",
      "اختر مهمة واحدة على الأقل يجب أن تنتهي أولًا.",
    );
  else if (draft.dependsOn.length > 50)
    errors.dependencies = say("Choose 50 tasks or fewer.", "اختر 50 مهمة أو أقل.");
  return errors;
}

/* ---------- sending ---------- */

export function assignmentBody(draft: Draft, withWhy = false): AssignBody {
  const body: AssignBody = { employee_id: draft.personId!, points: toNumber(draft.points)! };
  if (draft.reason.trim()) body.over_limit_reason = draft.reason.trim();
  if (withWhy && draft.why.trim()) body.reason = draft.why.trim();
  return body;
}
const scoresOf = (draft: Draft, settings: FormSettings, rules: Rules = {}) =>
  metricsIn(settings, rules)
    .filter((metric) => metric.active && draft.scores[metric.id] !== undefined)
    .map((metric) => ({ metric_id: metric.id, score: draft.scores[metric.id]! }));

/** A task given to a person at once. */
export const createBody = (draft: Draft, settings: FormSettings, rules: Rules): CreateTaskBody => ({
  ...newTaskBody(draft, settings, withoutRules(rules)),
  assignment: assignmentBody(draft),
});

/** A hidden field is left out, because the server refuses it. */
export function newTaskBody(draft: Draft, settings: FormSettings, rules: Rules): NewTaskBody {
  const shown = (field: FormField) => fieldMode(settings, field) !== "off";
  const body: NewTaskBody = { title: draft.title.trim() };
  if (shown("description") && draft.description.trim()) body.description = draft.description.trim();
  if (shown("labels") && labelsOf(draft).length) body.labels = labelsOf(draft);
  if (shown("priority") && draft.priority) body.priority = draft.priority;
  if (shown("metrics") && scoresOf(draft, settings, rules).length)
    body.metrics = scoresOf(draft, settings, rules);
  if (shown("deadline") && draft.start) body.start_date = draft.start;
  if (shown("deadline") && draft.deadline) body.deadline = draft.deadline;
  if (shown("estimate") && draft.hours.trim()) body.estimated_minutes = minutesOf(draft);
  if (shown("checklist") && checklistOf(draft).length) body.checklist = checklistOf(draft);
  if (shown("dependencies") && draft.dependsOn.length) body.depends_on = draft.dependsOn;
  const forTask = rulesFor(rules, "task"),
    forHouse = rulesFor(rules, "house");
  if (Object.keys(forTask).length) body.task_settings = forTask;
  if (Object.keys(forHouse).length) body.house_settings = forHouse;
  return body;
}

/* ---------- files ---------- */

/** Adds what fits and says what did not, so nothing is dropped in silence. `kept`: files copied from the last
 *  version, which count for the limit too. */
export function pickFiles<F extends { name: string; size: number }>(
  now: F[],
  picked: F[],
  kept = 0,
) {
  const big = picked.filter((file) => file.size > MAX_FILE_BYTES);
  const empty = picked.filter((file) => file.size === 0);
  const fit = picked.filter((file) => file.size > 0 && file.size <= MAX_FILE_BYTES);
  const room = Math.max(0, MAX_FILES - kept - now.length);
  const names = (files: F[]) => files.map((file) => file.name);
  return {
    files: [...now, ...fit.slice(0, room)],
    big: names(big),
    empty: names(empty),
    extra: names(fit.slice(room)),
  };
}
/** One request: the task as JSON and its files beside it, so a task never exists without them. */
export function taskForm(body: CreateTaskBody, files: File[]): FormData {
  const form = new FormData();
  form.append("task", JSON.stringify(body));
  for (const file of files) form.append("files", file, file.name);
  return form;
}

/** Only what changed, so two managers editing different fields do not undo each other. */
export function updateBody(before: Draft, after: Draft, settings: FormSettings): UpdateTaskBody {
  const shown = (field: FormField) => fieldMode(settings, field) !== "off";
  const body: UpdateTaskBody = {};
  if (after.title.trim() !== before.title) body.title = after.title.trim();
  if (shown("description") && after.description.trim() !== before.description)
    body.description = after.description.trim() || null;
  if (shown("labels") && !same(labelsOf(after), before.labels)) body.labels = labelsOf(after);
  if (shown("priority") && after.priority !== before.priority) body.priority = after.priority;
  if (shown("metrics") && !same(scoresOf(after, settings), scoresOf(before, settings)))
    body.metrics = scoresOf(after, settings);
  if (shown("deadline") && after.start !== before.start) body.start_date = after.start || null;
  if (shown("deadline") && after.deadline !== before.deadline)
    body.deadline = after.deadline || null;
  if (shown("estimate") && after.hours.trim() !== before.hours)
    body.estimated_minutes = minutesOf(after);
  return body;
}

/** Work somebody holds is not judged by something else without a written reason, like its points. */
export const changesTerms = (body: UpdateTaskBody, held: boolean): boolean =>
  held && ("deadline" in body || "metrics" in body);
export function checkTermsReason(why: string): Name | undefined {
  if (!why.trim())
    return say(
      "Write why this changes. It stays in the task's history.",
      "اكتب سبب هذا التغيير. يُحفظ في سجل المهمة.",
    );
  return why.trim().length > 1000
    ? say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.")
    : undefined;
}

/* ---------- a refusal from the server, beside the field it is about ---------- */

const SERVER_FIELD: Record<string, ErrorField> = {
  title: "title",
  description: "description",
  attachments: "attachments",
  metrics: "metrics",
  deadline: "deadline",
  start_date: "start",
  priority: "priority",
  labels: "labels",
  estimate: "estimate",
  estimated_minutes: "estimate",
  checklist: "checklist",
  dependencies: "dependencies",
  depends_on: "dependencies",
  min_points: "min",
  max_points: "max",
  length_hours: "length",
  audience: "audience",
  team_ids: "audience",
  employee_ids: "audience",
  bulk: "units",
  units: "units",
  unit: "unit",
  least: "least",
  most: "most",
  parts: "parts",
  reason: "why",
};
const PART_FIELD: Record<string, PartField> = {
  title: "title",
  description: "description",
  deadline: "deadline",
  min_points: "min",
  max_points: "max",
  max: "max",
};
export function refusedField(
  code: string,
  details: Record<string, unknown> = {},
): ErrorField | null {
  const field = String(details.field ?? "")
    .split(".")
    .at(-1)!;
  const part = Number(details.part);
  if (Number.isInteger(part) && part > 0)
    return PART_FIELD[field] ? `part.${part}.${PART_FIELD[field]}` : "parts";
  if (code === "LIMIT_REASON_REQUIRED") return "reason";
  if (code === "OPEN_TASK_LIMIT" || code === "NOT_IN_HOUSE" || code === "OWN_ASSIGNMENT")
    return "person";
  if (code === "POINTS_PRECISION") return SERVER_FIELD[field] ?? "points";
  if (code === "AUDIENCE_NOT_IN_HOUSE") return "audience";
  if (code === "POINTS_TOO_LARGE") return "max";
  if (code === "UNITS_FIXED") return "units";
  if (
    code === "ATTACHMENT_TOO_LARGE" ||
    code === "EMPTY_ATTACHMENT" ||
    code === "TOO_MANY_FILES" ||
    code === "UNKNOWN_FILE"
  )
    return "attachments";
  if (code === "UNKNOWN_METRIC") return "metrics";
  if (code === "DEPENDENCY_CYCLE") return "dependencies";
  if (code === "FIELD_REQUIRED") return SERVER_FIELD[field] ?? null;
  return null;
}
