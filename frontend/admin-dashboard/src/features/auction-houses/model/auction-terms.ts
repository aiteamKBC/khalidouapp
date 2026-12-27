/** Publishing a task: what the manager decides, what is checked and what is sent. */
import type { Audience, AuctionTermsBody, CreateTaskBody } from "./requests";
import {
  checkNewFields, fieldMode, newTaskBody, pointsProblem, ruleValue, toNumber, withoutRules,
  type Check, type Draft, type FormErrors, type FormField, type FormSettings, type Rules,
} from "./task-form.ts";
import type { Name, TaskDetail } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });

export const MAX_HOURS = 720;
export const usesPoints = (settings: FormSettings, which: "minimum" | "maximum"): boolean => settings[`points.use_${which}`] !== false;

/** The usual lengths, with the house's own among them. */
export function lengthChoices(settings: FormSettings): number[] {
  const own = settings["auction.length_hours"];
  return [...new Set([12, 24, 48, 72, ...(typeof own === "number" ? [own] : [])])].sort((a, b) => a - b);
}
/** Null while what is typed is not a usable length. */
export function lengthOf(draft: Draft, settings: FormSettings, rules: Rules): number | null {
  const hours = draft.lengthText === null ? ruleValue(settings, rules, "auction.length_hours") : toNumber(draft.lengthText);
  return typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS ? hours : null;
}
export function audienceOf(settings: FormSettings, rules: Rules): Audience {
  const value = ruleValue(settings, rules, "auction.audience");
  return value === "teams" || value === "people" ? value : "house";
}
export const negotiableOf = (settings: FormSettings, rules: Rules): boolean => ruleValue(settings, rules, "deadline.negotiable") === true;

export function checkTerms(draft: Draft, { settings, rules = {} }: Pick<Check, "settings" | "rules">): FormErrors {
  const errors: FormErrors = {};
  if (usesPoints(settings, "minimum")) errors.min = pointsProblem(draft.min, settings) ?? undefined;
  if (usesPoints(settings, "maximum")) errors.max = pointsProblem(draft.max, settings) ?? undefined;
  if (usesPoints(settings, "minimum") && usesPoints(settings, "maximum") && !errors.min && !errors.max && toNumber(draft.max)! < toNumber(draft.min)!)
    errors.max = say("The maximum is lower than the minimum. Change one of them.", "الحد الأقصى أقل من الأدنى. غيّر أحدهما.");
  if (lengthOf(draft, settings, rules) === null)
    errors.length = say("Enter whole hours, from 1 to 720 (30 days).", "اكتب عدد الساعات رقمًا صحيحًا من 1 إلى 720 (30 يومًا).");
  const audience = audienceOf(settings, rules);
  if (audience === "teams" && !draft.teamIds.length) errors.audience = say("Choose at least one team.", "اختر فريقًا واحدًا على الأقل.");
  if (audience === "people" && !draft.employeeIds.length) errors.audience = say("Choose at least one person.", "اختر شخصًا واحدًا على الأقل.");
  else if (audience === "people" && draft.employeeIds.length > 500)
    errors.audience = say("Choose 500 people or fewer, or open it to the whole house.", "اختر 500 شخص أو أقل، أو اجعله متاحًا لكل أعضاء الدار.");
  return Object.fromEntries(Object.entries(errors).filter(([, error]) => error));
}
export const checkNewAuction = (draft: Draft, check: Check): FormErrors => ({ ...checkNewFields(draft, check), ...checkTerms(draft, check) });

/** Everything on screen is sent, even when it equals the rule, so what was read is what is published. */
export function termsBody(draft: Draft, settings: FormSettings, rules: Rules, hasDeadline: boolean): AuctionTermsBody {
  const audience = audienceOf(settings, rules);
  const body: AuctionTermsBody = { length_hours: lengthOf(draft, settings, rules)!, audience };
  if (usesPoints(settings, "minimum")) body.min_points = toNumber(draft.min)!;
  if (usesPoints(settings, "maximum")) body.max_points = toNumber(draft.max)!;
  if (hasDeadline) body.negotiable = negotiableOf(settings, rules);
  if (audience === "teams") body.team_ids = draft.teamIds;
  if (audience === "people") body.employee_ids = draft.employeeIds;
  return body;
}
export const deadlineSet = (draft: Draft, settings: FormSettings): boolean => fieldMode(settings, "deadline") !== "off" && Boolean(draft.deadline);

export function auctionBody(draft: Draft, settings: FormSettings, rules: Rules): CreateTaskBody {
  const hasDeadline = deadlineSet(draft, settings);
  // "Negotiable" is not on screen without a deadline, so a change made before the date was cleared does not count.
  const used = hasDeadline ? rules : withoutRules(rules, ["deadline.negotiable"]);
  return { ...newTaskBody(draft, settings, used), auction: termsBody(draft, settings, used, hasDeadline) };
}

export const FIELD_NAMES: Record<FormField, Name> = {
  description: say("Description", "الوصف"), attachments: say("Photos and files", "الصور والملفات"), metrics: say("Metrics", "المقاييس"),
  deadline: say("Deadline", "موعد التسليم"), priority: say("Priority", "الأولوية"), labels: say("Labels", "التصنيفات"),
  estimate: say("Expected hours", "الساعات المتوقعة"), checklist: say("Checklist", "قائمة التحقق"), dependencies: say("Depends on", "تعتمد على"),
};
/** What the house requires and a saved task does not have. The server refuses to publish it until then. */
export function missingFields(task: TaskDetail, settings: FormSettings): FormField[] {
  const empty: Record<FormField, boolean> = {
    description: !task.description?.trim(), attachments: !task.attachments.length, metrics: !task.metrics.length, deadline: !task.deadline,
    priority: !task.priority, labels: !task.labels.length, estimate: task.estimated_minutes === null,
    checklist: !task.checklist_items.length, dependencies: !task.dependencies.length,
  };
  return (Object.keys(empty) as FormField[]).filter((field) => empty[field] && fieldMode(settings, field) === "required");
}
