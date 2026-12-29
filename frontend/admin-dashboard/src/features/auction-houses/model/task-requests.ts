/** Asking for work and answering: what each side sees, what is checked and what is sent. Pure. */
import {
  checkNewFields,
  emptyDraft,
  metricsIn,
  newTaskBody,
  pointsProblem,
  toNumber,
  type Draft,
  type FormErrors,
  type FormSettings,
} from "./task-form.ts";
import type {
  AskBlock,
  AnswerBody,
  AskBody,
  Catalogue,
  ManagedRequest,
  Name,
  RequestDetail,
  RequestState,
  RequestTerms,
  Setting,
  SettingsAt,
  SettingValue,
  TermName,
} from "./types.ts";

const say = (en: string, ar: string): Name => ({ en, ar });
type Tone = "good" | "warn" | "bad" | "info" | "quiet";

/** The same state, said to the person who asked and to the manager who decides. */
/** What the form says instead of a refusal after everything was typed. */
export const whyNotAsk = (blocked: AskBlock): Name =>
  blocked.reason === "banned"
    ? {
        en: "You are banned from bidding, and this house takes no requests during a ban.",
        ar: "أنت محظور من التقديم، ولا تستقبل هذه الدار طلبات أثناء الحظر.",
      }
    : {
        en: `This house lets you have ${blocked.limit} ${blocked.limit === 1 ? "request" : "requests"} waiting at once. Wait for an answer, or take one back.`,
        ar: `الحد الأقصى لطلباتك المنتظرة في هذه الدار: ${blocked.limit}. انتظر الرد أو اسحب طلبًا.`,
      };

export const REQUEST_STATES: Record<RequestState, { tone: Tone; mine: Name; manager: Name }> = {
  waiting: {
    tone: "info",
    mine: say("Waiting for a manager", "بانتظار المدير"),
    manager: say("Waiting for you", "بانتظارك"),
  },
  offered: {
    tone: "warn",
    mine: say("Needs your answer", "بانتظار ردك"),
    manager: say("Waiting for the employee", "بانتظار الموظف"),
  },
  agreed: { tone: "good", mine: say("Agreed", "تم الاتفاق"), manager: say("Agreed", "تم الاتفاق") },
  declined: { tone: "bad", mine: say("Declined", "مرفوض"), manager: say("Declined", "مرفوض") },
  refused: {
    tone: "quiet",
    mine: say("You said no", "رفضت الشروط"),
    manager: say("The employee said no", "رفض الموظف الشروط"),
  },
  withdrawn: {
    tone: "quiet",
    mine: say("Taken back", "سحبته"),
    manager: say("Taken back", "سُحب"),
  },
};
export const isOpen = (state: RequestState) => state === "waiting" || state === "offered";

export const TERM_NAMES: Record<TermName, Name> = {
  title: say("Title", "العنوان"),
  points: say("Points", "النقاط"),
  deadline: say("Deadline", "موعد التسليم"),
  start_date: say("Start date", "تاريخ البدء"),
  description: say("Description", "الوصف"),
  estimated_minutes: say("Expected hours", "الساعات المتوقعة"),
  priority: say("Priority", "الأولوية"),
  labels: say("Labels", "التصنيفات"),
  metrics: say("Metrics", "المقاييس"),
  checklist: say("Checklist", "قائمة التحقق"),
};
const TERMS = Object.keys(TERM_NAMES) as TermName[];

/* ---------- asking ---------- */

/** Points may be left out: the manager then decides, and the request comes back for a yes. */
export function checkAsk(draft: Draft, settings: FormSettings, fileCount: number): FormErrors {
  const errors = checkNewFields(draft, { settings, members: [], fileCount });
  // A request never names tasks to wait for. A manager adds them on the board.
  delete errors.dependencies;
  const points = draft.points.trim() ? pointsProblem(draft.points, settings) : null;
  return points ? { ...errors, points } : errors;
}
export function askBody(houseId: string, draft: Draft, settings: FormSettings): AskBody {
  const {
    depends_on: _never,
    task_settings: _task,
    house_settings: _house,
    ...fields
  } = newTaskBody(draft, settings, {});
  const points = toNumber(draft.points);
  return {
    ...(fields as Omit<AskBody, "house_id">),
    house_id: houseId,
    ...(points !== null && { points }),
  };
}

/* ---------- answering ---------- */

export function draftOfTerms(terms: RequestTerms): Draft {
  return {
    ...emptyDraft(),
    title: terms.title,
    points: terms.points === null ? "" : String(terms.points),
    description: terms.description ?? "",
    start: terms.start_date ?? "",
    deadline: terms.deadline ?? "",
    hours:
      terms.estimated_minutes === null
        ? ""
        : String(Math.round((terms.estimated_minutes / 60) * 100) / 100),
    priority: terms.priority || null,
    labels: [...terms.labels],
    scores: { ...terms.metrics },
    checklist: [...terms.checklist],
  };
}
export type OwnRules = Record<string, SettingValue>;
export type Answer = { draft: Draft; rules: OwnRules; reason: string; note: string };
export const answerOf = (request: ManagedRequest): Answer => ({
  draft: draftOfTerms(request.terms),
  rules: { ...request.task_settings },
  reason: "",
  note: "",
});

export function answerBody(
  request: Pick<ManagedRequest, "version">,
  answer: Answer,
  settings: FormSettings,
): AnswerBody {
  const {
    depends_on: _never,
    task_settings: _task,
    house_settings: _house,
    ...fields
  } = newTaskBody(answer.draft, settings, {});
  return {
    ...(fields as Omit<AnswerBody, "version" | "points" | "task_settings">),
    version: request.version,
    points: toNumber(answer.draft.points)!,
    task_settings: answer.rules,
    ...(answer.reason.trim() && { over_limit_reason: answer.reason.trim() }),
    ...(answer.note.trim() && { note: answer.note.trim() }),
  };
}

/** What a body leaves out is empty, as the server reads it. */
export const termsOf = (body: AskBody | AnswerBody): RequestTerms => ({
  title: body.title,
  points: body.points ?? null,
  deadline: body.deadline ?? null,
  start_date: body.start_date ?? null,
  description: body.description ?? null,
  estimated_minutes: body.estimated_minutes ?? null,
  priority: body.priority ?? null,
  labels: body.labels ?? [],
  metrics: Object.fromEntries((body.metrics ?? []).map((one) => [one.metric_id, one.score])),
  checklist: body.checklist ?? [],
});
/** One text for equal values. Empty is one thing, however it is written, and the order of keys means nothing. */
const told = (value: unknown): string => {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return "";
  if (Array.isArray(value)) return JSON.stringify(value.map(told));
  if (typeof value !== "object") return JSON.stringify(value);
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return entries.length ? JSON.stringify(entries.map(([key, one]) => [key, told(one)])) : "";
};
export const changedTerms = (asked: RequestTerms, now: RequestTerms): TermName[] =>
  TERMS.filter((name) => told(asked[name]) !== told(now[name]));
export const changedRules = (rules: OwnRules, settings: FormSettings): string[] =>
  Object.keys(rules).filter((key) => told(rules[key]) !== told(settings[key]));

/** Whether this answer goes back for a yes, or the work can start at once. The server decides the same way. */
export function goesBack(
  request: Pick<RequestDetail, "asked">,
  body: AnswerBody,
  settings: FormSettings,
): boolean {
  return (
    settings["requests.employee_accepts"] === "always" ||
    changedTerms(request.asked, termsOf(body)).length > 0 ||
    changedRules(body.task_settings, settings).length > 0
  );
}

export const ACCEPTORS = "acceptance.steps";
const own = (personId: string | undefined) => `employee:${personId ?? ""}`;
export type AnswerErrors = FormErrors & { rules?: Name; acceptors?: Name; note?: Name };
export function checkAnswer(
  request: ManagedRequest,
  answer: Answer,
  settings: FormSettings,
  reasonNeeded: boolean,
): AnswerErrors {
  const errors: AnswerErrors = checkNewFields(answer.draft, {
    settings,
    members: [],
    fileCount: request.files.length,
  });
  delete errors.dependencies;
  const points = pointsProblem(answer.draft.points, settings);
  if (points)
    errors.points = answer.draft.points.trim()
      ? points
      : say("Enter how many points this work is worth.", "اكتب عدد نقاط هذا العمل.");
  if (reasonNeeded && !answer.reason.trim())
    errors.reason = say(
      "Write why this task should go to them anyway.",
      "اكتب سبب إسناد المهمة رغم بلوغ الحد.",
    );
  else if (answer.reason.trim().length > 1000)
    errors.reason = say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.");
  if (answer.note.trim().length > 2000)
    errors.note = say("Keep the note under 2,000 letters.", "اجعل الملاحظة أقل من 2000 حرف.");
  const steps = answer.rules[ACCEPTORS];
  if (Array.isArray(steps) && (steps as string[]).includes(own(request.person?.id)))
    errors.acceptors = say(
      "The person who asked cannot accept their own work. Choose someone else.",
      "لا يقبل صاحب الطلب عمله بنفسه. اختر شخصًا آخر.",
    );
  return errors;
}

/** Rules a manager may set for work that has no auction. Bids, quantities and parts do not apply to it, and the
 *  people who accept have their own place on the form. */
const RULE_GROUPS = ["helpers", "acceptance", "bonus", "strikes"];
export const requestRules = (catalogue: Catalogue): Setting[] =>
  catalogue.settings.filter(
    (item) =>
      item.levels.includes("task") && RULE_GROUPS.includes(item.group) && item.key !== ACCEPTORS,
  );
/** Choosing the house's own value again forgets the change. */
export function setRule(
  rules: OwnRules,
  settings: FormSettings,
  key: string,
  value: SettingValue,
): OwnRules {
  const { [key]: _before, ...rest } = rules;
  return told(value) === told(settings[key]) ? rest : { ...rest, [key]: value };
}
/** The shape the settings screens read rules in, so the same checks and controls work here. */
export const rulesAt = (rules: OwnRules, settings: FormSettings): SettingsAt => ({
  level: "task",
  owner_id: null,
  house: null,
  task: null,
  differs: {},
  unlinked: [],
  own: rules,
  inherited: Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [key, { value, source: "house" as const }]),
  ),
});

/* ---------- a term in words ---------- */

export type Words = {
  date: (value: string) => string;
  priority: (value: string) => string;
  l: (name: Name) => string;
  t: (en: string, ar: string) => string;
};
/** Null: there is nothing there. */
export function termInWords(
  name: TermName,
  terms: RequestTerms,
  metrics: RequestDetail["metrics"],
  { date, priority, l, t }: Words,
): string | null {
  const comma = t(", ", "، ");
  if (name === "points") return terms.points === null ? null : terms.points.toLocaleString("en-GB");
  if (name === "deadline" || name === "start_date") return terms[name] ? date(terms[name]) : null;
  if (name === "priority") return terms.priority ? priority(terms.priority) : null;
  if (name === "labels") return terms.labels.join(comma) || null;
  if (name === "checklist") return terms.checklist.join("\n") || null;
  if (name === "estimated_minutes")
    return terms.estimated_minutes === null
      ? null
      : t(`${hoursOf(terms.estimated_minutes)} h`, `${hoursOf(terms.estimated_minutes)} ساعة`);
  if (name === "metrics")
    return (
      Object.entries(terms.metrics)
        .flatMap(([id, score]) => {
          const metric = metrics.find((one) => one.id === id);
          return metric ? [`${l(metric.name)} ${score}`] : [];
        })
        .join(comma) || null
    );
  return terms[name] || null;
}
const hoursOf = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);
/** The metrics of a request with their scores, for the bars. */
export const scoredOf = (request: Pick<RequestDetail, "terms" | "metrics">) =>
  request.metrics.flatMap((metric) =>
    request.terms.metrics[metric.id] === undefined
      ? []
      : [{ ...metric, score: request.terms.metrics[metric.id]! }],
  );
/** The house stopped using a metric after the request: its score cannot be kept, and the manager is told. */
export const lostMetrics = (
  request: Pick<RequestDetail, "terms" | "metrics">,
  settings: FormSettings,
) => {
  const active = new Set(
    metricsIn(settings)
      .filter((metric) => metric.active)
      .map((metric) => metric.id),
  );
  return request.metrics.filter(
    (metric) => request.terms.metrics[metric.id] !== undefined && !active.has(metric.id),
  );
};
