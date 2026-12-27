/** The task form: what it shows, what it checks and what it sends. The house's resolved rules decide. */
import type { AssignBody, CreateTaskBody, UpdateTaskBody } from "./requests";
import type { Member, Metric, Name, Priority, SettingValue, TaskDetail } from "./types";

export type FormSettings = Record<string, SettingValue>;
export type FormField =
  | "description" | "attachments" | "metrics" | "deadline" | "priority" | "labels" | "estimate" | "checklist" | "dependencies";
export type ErrorField = "title" | "person" | "points" | "reason" | "start" | FormField;
export type FormErrors = Partial<Record<ErrorField, Name>>;

export const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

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
  /** Only metrics that were scored. Leaving one alone sends nothing for it. */
  scores: Record<string, number>;
  start: string;
  deadline: string;
  hours: string;
  checklist: string[];
  checkText: string;
  dependsOn: string[];
};
export const emptyDraft = (): Draft => ({
  title: "", description: "", labels: [], labelText: "", priority: null, personId: null, points: "", reason: "",
  scores: {}, start: "", deadline: "", hours: "", checklist: [], checkText: "", dependsOn: [],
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
  hours: task.estimated_minutes === null ? "" : String(Math.round((task.estimated_minutes / 60) * 100) / 100),
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const sameDraft = (a: Draft, b: Draft): boolean => same(a, b);

/* ---------- the rules of the house ---------- */

export function fieldMode(settings: FormSettings, field: FormField): "off" | "shown" | "required" {
  const value = settings[`task_form.${field}`];
  return value === "off" || value === "required" ? value : "shown";
}
export const directAllowed = (settings: FormSettings): boolean => settings["assignment.direct"] !== false;

/** The rules that can be changed while creating: a task may set them, and they already act on a task given
 *  directly. Later milestones add theirs (acceptance, helpers, bonus) when those exist. */
export type RuleKey = "metrics.list" | "work.dependencies_block_start";
export type Scope = "task" | "house";
export type Rules = Partial<Record<RuleKey, { value: SettingValue; scope: Scope }>>;

export const ruleValue = (settings: FormSettings, rules: Rules, key: RuleKey): SettingValue =>
  rules[key] ? rules[key].value : (settings[key] ?? null);
/** Going back to the house's own value forgets the change. */
export function changeRule(settings: FormSettings, rules: Rules, key: RuleKey, value: SettingValue): Rules {
  const next = { ...rules };
  if (same(settings[key], value)) delete next[key];
  else next[key] = { value, scope: rules[key]?.scope ?? "task" };
  return next;
}
export function rulesFor(rules: Rules, scope: Scope): Record<string, SettingValue> {
  return Object.fromEntries(
    Object.entries(rules).filter(([, rule]) => rule.scope === scope).map(([key, rule]) => [key, rule.value]),
  );
}
export function metricsIn(settings: FormSettings, rules: Rules = {}): Metric[] {
  const value = ruleValue(settings, rules, "metrics.list");
  return Array.isArray(value) ? (value as Metric[]) : [];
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
  const plain = text.trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace("٫", ".");
  return /^(\d+(\.\d*)?|\.\d+)$/.test(plain) ? Number(plain) : null;
}
/** Adds what is typed to a list, once, without blanks. A pasted list becomes several items. */
export function addItems(items: string[], typed: string, unique = false): string[] {
  const found = typed.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  return unique ? [...new Set([...items, ...found])] : [...items, ...found];
}
const labelsOf = (draft: Draft) => addItems(draft.labels, draft.labelText, true);
const checklistOf = (draft: Draft) => addItems(draft.checklist, draft.checkText).map((item) => item.trim()).filter(Boolean);
const minutesOf = (draft: Draft) => {
  const hours = toNumber(draft.hours);
  return hours === null ? null : Math.round(hours * 60);
};

/* ---------- checking ---------- */

const say = (en: string, ar: string): Name => ({ en, ar });

export type Check = {
  settings: FormSettings;
  members: Member[];
  rules?: Rules;
  fileCount?: number;
  /** The server asked for a reason, so ask even if our copy of the numbers says otherwise. */
  reasonNeeded?: boolean;
  /** Who holds the task now, when it is being given to someone again. */
  holderId?: string | null;
};

export function checkAssignment(draft: Draft, { settings, members, reasonNeeded, holderId }: Check): FormErrors {
  const errors: FormErrors = {};
  const member = members.find((one) => one.id === draft.personId);
  const limit = member ? limitState(settings, member, member.id === holderId) : "ok";
  if (!member) errors.person = say("Choose who will do this task.", "اختر من سينفّذ هذه المهمة.");
  else if (limit === "block")
    errors.person = say(`${member.name} is at the open-task limit of this house. Choose someone else.`, `بلغ ${member.name} حد المهام المفتوحة في هذه الدار. اختر شخصًا آخر.`);
  else if ((limit === "warn" || reasonNeeded) && !draft.reason.trim())
    errors.reason = say("Write why this task should go to them anyway.", "اكتب سبب إسناد المهمة رغم بلوغ الحد.");
  else if (draft.reason.trim().length > 1000) errors.reason = say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.");

  const points = toNumber(draft.points);
  const half = settings["points.precision"] === "half";
  if (points === null || points <= 0) errors.points = say("Enter the points as a number above zero.", "اكتب النقاط رقمًا أكبر من صفر.");
  else if (points > 1_000_000) errors.points = say("Enter 1,000,000 points or fewer.", "اكتب 1,000,000 نقطة أو أقل.");
  else if (!Number.isInteger(half ? points * 2 : points))
    errors.points = half
      ? say("This house uses whole and half points, for example 12 or 12.5.", "تستخدم هذه الدار النقاط الصحيحة وأنصافها، مثل 12 أو 12.5.")
      : say("This house uses whole points only.", "تستخدم هذه الدار النقاط الصحيحة فقط.");
  return errors;
}

/** The fields a task has whether it is new or being edited. `before` is the saved task: a rule that became
 *  "required" later does not stop someone from correcting a title. */
export function checkFields(draft: Draft, { settings, rules, before }: Pick<Check, "settings" | "rules"> & { before?: Draft }): FormErrors {
  const errors: FormErrors = {};
  const visible = (field: FormField) => fieldMode(settings, field) !== "off";
  const missing = (field: FormField, now: unknown, saved: unknown, empty: boolean) =>
    empty && fieldMode(settings, field) === "required" && !(before && same(now, saved));

  if (!draft.title.trim()) errors.title = say("Give the task a title.", "اكتب عنوانًا للمهمة.");
  else if (draft.title.trim().length > 255) errors.title = say("Keep the title under 255 letters.", "اجعل العنوان أقل من 255 حرفًا.");

  if (missing("description", draft.description, before?.description, !draft.description.trim()))
    errors.description = say("Describe the task. This house requires it.", "اكتب وصف المهمة، فهو إلزامي في هذه الدار.");
  else if (visible("description") && draft.description.trim().length > 1000)
    errors.description = say(`Shorten the description by ${draft.description.trim().length - 1000} letters. The limit is 1,000.`, `الوصف أطول من الحد (1000 حرف) بمقدار ${draft.description.trim().length - 1000}.`);

  const labels = labelsOf(draft);
  if (missing("labels", labels, before?.labels, !labels.length)) errors.labels = say("Add at least one label.", "أضف تصنيفًا واحدًا على الأقل.");
  else if (visible("labels") && labels.length > 20) errors.labels = say("Use 20 labels or fewer.", "استخدم 20 تصنيفًا أو أقل.");
  else if (visible("labels") && labels.some((label) => label.length > 40)) errors.labels = say("A label can be up to 40 letters.", "الحد الأقصى للتصنيف 40 حرفًا.");

  if (missing("priority", draft.priority, before?.priority, !draft.priority)) errors.priority = say("Choose a priority.", "اختر الأولوية.");

  const active = metricsIn(settings, rules).filter((metric) => metric.active);
  const scored = active.some((metric) => draft.scores[metric.id] !== undefined);
  if (missing("metrics", draft.scores, before?.scores, !scored))
    errors.metrics = active.length
      ? say("Score at least one metric.", "قيّم مقياسًا واحدًا على الأقل.")
      : say("This house requires metrics, but none is in use. Turn one on.", "المقاييس إلزامية في هذه الدار ولا يوجد مقياس مستخدم. فعّل واحدًا.");

  if (missing("deadline", draft.deadline, before?.deadline, !draft.deadline)) errors.deadline = say("Choose a deadline.", "اختر موعد التسليم.");
  else if (visible("deadline") && draft.start && draft.deadline && draft.start > draft.deadline)
    errors.deadline = say("The deadline is before the start date. Move one of them.", "موعد التسليم يسبق تاريخ البدء. غيّر أحدهما.");

  const minutes = minutesOf(draft);
  if (missing("estimate", draft.hours, before?.hours, !draft.hours.trim())) errors.estimate = say("Enter how many hours you expect.", "اكتب عدد الساعات المتوقع.");
  else if (visible("estimate") && draft.hours.trim() && (minutes === null || minutes < 1 || minutes > 100_000))
    errors.estimate = say("Enter hours as a number, for example 2 or 1.5.", "اكتب الساعات رقمًا، مثل 2 أو 1.5.");
  return errors;
}

export function checkNewTask(draft: Draft, check: Check): FormErrors {
  const { settings, fileCount = 0 } = check;
  const errors = { ...checkFields(draft, check), ...checkAssignment(draft, check) };
  const needs = (field: FormField, empty: boolean) => empty && fieldMode(settings, field) === "required";
  const checklist = checklistOf(draft);
  if (needs("attachments", !fileCount)) errors.attachments = say("Add at least one photo or file.", "أضف صورة أو ملفًا واحدًا على الأقل.");
  if (needs("checklist", !checklist.length)) errors.checklist = say("Add at least one item.", "أضف بندًا واحدًا على الأقل.");
  else if (fieldMode(settings, "checklist") !== "off" && (checklist.length > 100 || checklist.some((item) => item.length > 500)))
    errors.checklist = say("Use up to 100 items of up to 500 letters each.", "الحد 100 بند، وكل بند حتى 500 حرف.");
  if (needs("dependencies", !draft.dependsOn.length)) errors.dependencies = say("Choose at least one task that must finish first.", "اختر مهمة واحدة على الأقل يجب أن تنتهي أولًا.");
  else if (draft.dependsOn.length > 50) errors.dependencies = say("Choose 50 tasks or fewer.", "اختر 50 مهمة أو أقل.");
  return errors;
}

/* ---------- sending ---------- */

export function assignmentBody(draft: Draft): AssignBody {
  const body: AssignBody = { employee_id: draft.personId!, points: toNumber(draft.points)! };
  if (draft.reason.trim()) body.over_limit_reason = draft.reason.trim();
  return body;
}
const scoresOf = (draft: Draft, settings: FormSettings, rules: Rules = {}) =>
  metricsIn(settings, rules)
    .filter((metric) => metric.active && draft.scores[metric.id] !== undefined)
    .map((metric) => ({ metric_id: metric.id, score: draft.scores[metric.id]! }));

/** A hidden field is left out, because the server refuses it. */
export function createBody(draft: Draft, settings: FormSettings, rules: Rules): CreateTaskBody {
  const shown = (field: FormField) => fieldMode(settings, field) !== "off";
  const body: CreateTaskBody = { title: draft.title.trim(), ...assignmentBody(draft) };
  if (shown("description") && draft.description.trim()) body.description = draft.description.trim();
  if (shown("labels") && labelsOf(draft).length) body.labels = labelsOf(draft);
  if (shown("priority") && draft.priority) body.priority = draft.priority;
  if (shown("metrics") && scoresOf(draft, settings, rules).length) body.metrics = scoresOf(draft, settings, rules);
  if (shown("deadline") && draft.start) body.start_date = draft.start;
  if (shown("deadline") && draft.deadline) body.deadline = draft.deadline;
  if (shown("estimate") && draft.hours.trim()) body.estimated_minutes = minutesOf(draft);
  if (shown("checklist") && checklistOf(draft).length) body.checklist = checklistOf(draft);
  if (shown("dependencies") && draft.dependsOn.length) body.depends_on = draft.dependsOn;
  const forTask = rulesFor(rules, "task"), forHouse = rulesFor(rules, "house");
  if (Object.keys(forTask).length) body.task_settings = forTask;
  if (Object.keys(forHouse).length) body.house_settings = forHouse;
  return body;
}

/** Only what changed, so two managers editing different fields do not undo each other. */
export function updateBody(before: Draft, after: Draft, settings: FormSettings): UpdateTaskBody {
  const shown = (field: FormField) => fieldMode(settings, field) !== "off";
  const body: UpdateTaskBody = {};
  if (after.title.trim() !== before.title) body.title = after.title.trim();
  if (shown("description") && after.description.trim() !== before.description) body.description = after.description.trim() || null;
  if (shown("labels") && !same(labelsOf(after), before.labels)) body.labels = labelsOf(after);
  if (shown("priority") && after.priority !== before.priority) body.priority = after.priority;
  if (shown("metrics") && !same(scoresOf(after, settings), scoresOf(before, settings))) body.metrics = scoresOf(after, settings);
  if (shown("deadline") && after.start !== before.start) body.start_date = after.start || null;
  if (shown("deadline") && after.deadline !== before.deadline) body.deadline = after.deadline || null;
  if (shown("estimate") && after.hours.trim() !== before.hours) body.estimated_minutes = minutesOf(after);
  return body;
}

/* ---------- a refusal from the server, beside the field it is about ---------- */

const SERVER_FIELD: Record<string, ErrorField> = {
  title: "title", description: "description", attachments: "attachments", metrics: "metrics", deadline: "deadline",
  start_date: "start", priority: "priority", labels: "labels", estimate: "estimate", estimated_minutes: "estimate",
  checklist: "checklist", dependencies: "dependencies", depends_on: "dependencies",
};
export function refusedField(code: string, details: Record<string, unknown> = {}): ErrorField | null {
  if (code === "LIMIT_REASON_REQUIRED") return "reason";
  if (code === "OPEN_TASK_LIMIT" || code === "NOT_IN_HOUSE") return "person";
  if (code === "POINTS_PRECISION") return "points";
  if (code === "UNKNOWN_METRIC") return "metrics";
  if (code === "DEPENDENCY_CYCLE") return "dependencies";
  if (code === "FIELD_REQUIRED") return SERVER_FIELD[String(details.field).replace("task_form.", "")] ?? null;
  return null;
}
