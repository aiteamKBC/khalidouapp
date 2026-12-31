/** Publishing a task: what the manager decides, what is checked and what is sent. */
import { MAX_TOTAL, addPoints, worth } from "./lots.ts";
import type { Audience, AuctionTermsBody, CreateTaskBody, PartTermsBody } from "./requests";
import {
  checkNewFields,
  fieldMode,
  newTaskBody,
  pointsProblem,
  ruleValue,
  toNumber,
  withoutRules,
  type Check,
  type Draft,
  type FormErrors,
  type FormField,
  type FormSettings,
  type PartDraft,
  type PartField,
  type Rules,
} from "./task-form.ts";
import type { CardLot, Kind, Name, TaskDetail } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });

export const MAX_HOURS = 720;
export const usesPoints = (settings: FormSettings, which: "minimum" | "maximum"): boolean =>
  settings[`points.use_${which}`] !== false;

/** The usual lengths, with the house's own among them. */
export function lengthChoices(settings: FormSettings): number[] {
  const own = settings["auction.length_hours"];
  return [...new Set([12, 24, 48, 72, ...(typeof own === "number" ? [own] : [])])].sort(
    (a, b) => a - b,
  );
}
/** Null while what is typed is not a usable length. */
export function lengthOf(draft: Draft, settings: FormSettings, rules: Rules): number | null {
  const hours =
    draft.lengthText === null
      ? ruleValue(settings, rules, "auction.length_hours")
      : toNumber(draft.lengthText);
  return typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS
    ? hours
    : null;
}
export function audienceOf(settings: FormSettings, rules: Rules): Audience {
  const value = ruleValue(settings, rules, "auction.audience");
  return value === "teams" || value === "people" ? value : "house";
}
export const negotiableOf = (settings: FormSettings, rules: Rules): boolean =>
  ruleValue(settings, rules, "deadline.negotiable") === true;

/* ---------- one task, many of the same, or in parts ---------- */

export const MAX_UNITS = 100_000;
export const MAX_PARTS = 50;
export const kindsIn = (settings: FormSettings): Kind[] =>
  (["single", "bulk", "split"] as const).filter(
    (kind) => kind === "single" || settings[`${kind}.allowed`] !== false,
  );
/** A kind the house turned off meanwhile falls back to one task. */
export const kindOf = (draft: Draft, settings: FormSettings): Kind =>
  kindsIn(settings).includes(draft.kind) ? draft.kind : "single";

/** A whole number, or null. */
export const wholeOf = (text: string): number | null => {
  const found = toNumber(text);
  return found !== null && Number.isInteger(found) ? found : null;
};
export type Quantity = { units: number | null; unit: Name; least: string; most: string };
/** What the boxes show: what was typed, else the house's usual values. */
export function quantityOf(draft: Draft, settings: FormSettings): Quantity {
  const unit = settings["bulk.unit_name"],
    least = settings["bulk.min_quantity"],
    most = settings["bulk.max_quantity"];
  const usual = unit && typeof unit === "object" && "en" in unit ? unit : say("", "");
  return {
    units: wholeOf(draft.units),
    unit: draft.unit ?? usual,
    least: draft.least ?? String(typeof least === "number" ? least : 1),
    most: draft.most ?? (typeof most === "number" ? String(most) : ""),
  };
}
export const wholeBidsOf = (draft: Draft, settings: FormSettings): boolean =>
  draft.wholeBids ?? settings["split.whole_bids"] !== false;

/** The points for one unit always take two decimals, whatever the house's precision is. */
export function eachProblem(text: string): Name | null {
  const points = toNumber(text);
  if (points === null || points <= 0)
    return say("Enter the points as a number above zero.", "اكتب النقاط رقمًا أكبر من صفر.");
  if (points > MAX_TOTAL)
    return say("Enter 1,000,000 points or fewer.", "اكتب 1,000,000 نقطة أو أقل.");
  if (Math.abs(points * 100 - Math.round(points * 100)) > 1e-6)
    return say(
      "Use up to two decimals, for example 0.15.",
      "استخدم رقمين عشريين على الأكثر، مثل 0.15.",
    );
  return null;
}
export const TOO_LARGE = say(
  "The total comes to more than 1,000,000 points. Lower the points or the quantity.",
  "يتجاوز الإجمالي 1,000,000 نقطة. قلّل النقاط أو الكمية.",
);

export type Uses = { min: boolean; max: boolean };
/** A minimum and a maximum, each only when the house uses it. */
export function rangeProblems(
  min: string,
  max: string,
  uses: Uses,
  problem: (text: string) => Name | null,
): { min?: Name; max?: Name } {
  const errors: { min?: Name; max?: Name } = {};
  const low = uses.min ? problem(min) : null,
    high = uses.max ? problem(max) : null;
  if (low) errors.min = low;
  if (high) errors.max = high;
  else if (uses.min && uses.max && !low && toNumber(max)! < toNumber(min)!)
    errors.max = say(
      "The maximum is lower than the minimum. Change one of them.",
      "الحد الأقصى أقل من الأدنى. غيّر أحدهما.",
    );
  return errors;
}
const usesOf = (settings: FormSettings): Uses => ({
  min: usesPoints(settings, "minimum"),
  max: usesPoints(settings, "maximum"),
});

function checkQuantity(draft: Draft, settings: FormSettings): FormErrors {
  const { units, unit, least, most } = quantityOf(draft, settings);
  const errors: FormErrors = rangeProblems(draft.min, draft.max, usesOf(settings), eachProblem);
  const fits = units !== null && units >= 2 && units <= MAX_UNITS;
  if (!fits)
    errors.units = say(
      "Enter a whole number from 2 to 100,000.",
      "اكتب عددًا صحيحًا من 2 إلى 100,000.",
    );
  if (!unit.en.trim() && !unit.ar.trim())
    errors.unit = say("Write what is counted, for example photos.", "اكتب ما يُعدّ، مثل: صورة.");
  else if (unit.en.trim().length > 60 || unit.ar.trim().length > 60)
    errors.unit = say("Keep the unit under 60 letters.", "اجعل اسم الوحدة أقل من 60 حرفًا.");
  const from = wholeOf(least),
    to = wholeOf(most);
  if (from === null || from < 1 || (fits && from > units))
    errors.least = fits
      ? say(
          `Enter 1 to ${units.toLocaleString("en-GB")}.`,
          `اكتب من 1 إلى ${units.toLocaleString("en-GB")}.`,
        )
      : say("Enter 1 or more.", "اكتب 1 أو أكثر.");
  if (most.trim() && (to === null || to < 1 || to > MAX_UNITS))
    errors.most = say(
      "Enter a whole number, or leave it empty.",
      "اكتب عددًا صحيحًا أو اتركه فارغًا.",
    );
  else if (to !== null && !errors.least && to < from!)
    errors.most = say("This is below the least.", "هذا أقل من أقل كمية للشخص.");
  if (
    fits &&
    usesPoints(settings, "maximum") &&
    !errors.max &&
    !errors.most &&
    worth(Math.min(to ?? units, units), toNumber(draft.max)!) > MAX_TOTAL
  )
    errors.max = TOO_LARGE;
  return errors;
}

/** The problems of each part, under `part.<number>.<box>`. */
function checkParts(draft: Draft, settings: FormSettings): FormErrors {
  const errors: FormErrors = {};
  if (draft.parts.length < 2) errors.parts = say("Add at least two parts.", "أضف جزأين على الأقل.");
  else if (draft.parts.length > MAX_PARTS)
    errors.parts = say("Use 50 parts or fewer.", "استخدم 50 جزءًا أو أقل.");
  draft.parts.forEach((part, i) => {
    const put = (field: PartField, error: Name | undefined) => {
      if (error) errors[`part.${i + 1}.${field}`] = error;
    };
    const range = rangeProblems(part.min, part.max, usesOf(settings), (text) =>
      pointsProblem(text, settings),
    );
    if (!part.title.trim())
      put("title", say("Name this part or remove it.", "سمِّ هذا الجزء أو أزله."));
    else if (part.title.trim().length > 255)
      put("title", say("Keep the name under 255 letters.", "اجعل الاسم أقل من 255 حرفًا."));
    if ((part.description ?? "").trim().length > 1000)
      put(
        "description",
        say("Keep the description under 1,000 letters.", "اجعل الوصف أقل من 1000 حرف."),
      );
    put("min", range.min);
    put("max", range.max);
    if (datesShown(settings) && part.deadline && draft.start && part.deadline < draft.start)
      put(
        "deadline",
        say(
          "This part is due before the task starts. Move one of the dates.",
          "موعد هذا الجزء يسبق تاريخ بدء المهمة. غيّر أحدهما.",
        ),
      );
  });
  return errors;
}
const datesShown = (settings: FormSettings) => fieldMode(settings, "deadline") !== "off";
/** Whether bidders see any date they could ask to move: the task's own, or a part's. */
export const anyDeadline = (draft: Draft, settings: FormSettings, own: boolean): boolean =>
  own ||
  (kindOf(draft, settings) === "split" &&
    datesShown(settings) &&
    draft.parts.some((part) => part.deadline));

/** What the whole task may cost. An end is null while it is not known yet, or when the house does not use it. */
export function costOf(
  draft: Draft,
  settings: FormSettings,
): { low: number | null; high: number | null } {
  const kind = kindOf(draft, settings),
    uses = usesOf(settings);
  const end = (key: "min" | "max"): number | null => {
    if (!uses[key]) return null;
    if (kind === "single") return toNumber(draft[key]);
    if (kind === "bulk") {
      const { units } = quantityOf(draft, settings);
      return units === null || units < 1 || eachProblem(draft[key])
        ? null
        : worth(units, toNumber(draft[key])!);
    }
    const all = draft.parts.map((part) =>
      pointsProblem(part[key], settings) ? null : toNumber(part[key]),
    );
    return all.some((one) => one === null) ? null : addPoints(all as number[]);
  };
  return { low: end("min"), high: end("max") };
}
/** What the preview's card says about the kind. */
export function lotOf(draft: Draft, settings: FormSettings): CardLot | null {
  const kind = kindOf(draft, settings);
  if (kind === "single") return null;
  const { units, unit } = quantityOf(draft, settings);
  return kind === "bulk"
    ? { kind, units: units ?? 0, unit, left: null, parts: null, from: null }
    : { kind, units: null, unit: null, left: null, parts: draft.parts.length, from: null };
}

export function checkTerms(
  draft: Draft,
  { settings, rules = {} }: Pick<Check, "settings" | "rules">,
): FormErrors {
  const kind = kindOf(draft, settings);
  const errors: FormErrors =
    kind === "bulk"
      ? checkQuantity(draft, settings)
      : kind === "split"
        ? checkParts(draft, settings)
        : rangeProblems(draft.min, draft.max, usesOf(settings), (text) =>
            pointsProblem(text, settings),
          );
  if (lengthOf(draft, settings, rules) === null)
    errors.length = say(
      "Enter whole hours, from 1 to 720 (30 days).",
      "اكتب عدد الساعات رقمًا صحيحًا من 1 إلى 720 (30 يومًا).",
    );
  const audience = audienceOf(settings, rules);
  if (audience === "teams" && !draft.teamIds.length)
    errors.audience = say("Choose at least one team.", "اختر فريقًا واحدًا على الأقل.");
  if (audience === "people" && !draft.employeeIds.length)
    errors.audience = say("Choose at least one person.", "اختر شخصًا واحدًا على الأقل.");
  else if (audience === "people" && draft.employeeIds.length > 500)
    errors.audience = say(
      "Choose 500 people or fewer, or open it to the whole house.",
      "اختر 500 شخص أو أقل، أو اجعله متاحًا لكل أعضاء الدار.",
    );
  return Object.fromEntries(Object.entries(errors).filter(([, error]) => error));
}
export const checkNewAuction = (draft: Draft, check: Check): FormErrors => ({
  ...checkNewFields(draft, check),
  ...checkTerms(draft, check),
});

const rangeBody = ({ min, max }: { min: string; max: string }, settings: FormSettings) => ({
  ...(usesPoints(settings, "minimum") ? { min_points: toNumber(min)! } : {}),
  ...(usesPoints(settings, "maximum") ? { max_points: toNumber(max)! } : {}),
});
function partBody(part: PartDraft, settings: FormSettings): PartTermsBody {
  const body: PartTermsBody = { title: part.title.trim(), ...rangeBody(part, settings) };
  if (part.description?.trim()) body.description = part.description.trim();
  if (part.deadline && datesShown(settings)) body.deadline = part.deadline;
  return body;
}
/** Everything on screen is sent, even when it equals the rule, so what was read is what is published. */
export function termsBody(
  draft: Draft,
  settings: FormSettings,
  rules: Rules,
  hasDeadline: boolean,
): AuctionTermsBody {
  const audience = audienceOf(settings, rules);
  const kind = kindOf(draft, settings);
  const body: AuctionTermsBody = {
    length_hours: lengthOf(draft, settings, rules)!,
    audience,
    ...(kind === "split" ? {} : rangeBody(draft, settings)),
  };
  if (kind === "split") {
    body.parts = draft.parts.map((part) => partBody(part, settings));
    body.whole_bids = wholeBidsOf(draft, settings);
  }
  if (kind === "bulk") {
    const { units, unit, least, most } = quantityOf(draft, settings);
    const to = wholeOf(most);
    // As many as there are is the same as no limit.
    body.bulk = {
      units: units!,
      unit: { en: unit.en.trim(), ar: unit.ar.trim() },
      least: wholeOf(least)!,
      most: to !== null && to < units! ? to : null,
    };
  }
  if (hasDeadline) body.negotiable = negotiableOf(settings, rules);
  if (audience === "teams") body.team_ids = draft.teamIds;
  if (audience === "people") body.employee_ids = draft.employeeIds;
  return body;
}
export const deadlineSet = (draft: Draft, settings: FormSettings): boolean =>
  fieldMode(settings, "deadline") !== "off" && Boolean(draft.deadline);

export function auctionBody(draft: Draft, settings: FormSettings, rules: Rules): CreateTaskBody {
  const hasDeadline = anyDeadline(draft, settings, deadlineSet(draft, settings));
  // "Negotiable" is not on screen without a deadline, so a change made before the date was cleared does not count.
  const used = hasDeadline ? rules : withoutRules(rules, ["deadline.negotiable"]);
  return {
    ...newTaskBody(draft, settings, used),
    auction: termsBody(draft, settings, used, hasDeadline),
  };
}

export const FIELD_NAMES: Record<FormField, Name> = {
  description: say("Description", "الوصف"),
  attachments: say("Photos and files", "الصور والملفات"),
  metrics: say("Metrics", "المقاييس"),
  deadline: say("Deadline", "موعد التسليم"),
  priority: say("Priority", "الأولوية"),
  labels: say("Labels", "التصنيفات"),
  estimate: say("Expected hours", "الساعات المتوقعة"),
  checklist: say("Checklist", "قائمة التحقق"),
  dependencies: say("Depends on", "تعتمد على"),
};
/** What the house requires and a saved task does not have. The server refuses to publish it until then. */
export function missingFields(task: TaskDetail, settings: FormSettings): FormField[] {
  const empty: Record<FormField, boolean> = {
    description: !task.description?.trim(),
    attachments: !task.attachments.length,
    metrics: !task.metrics.length,
    deadline: !task.deadline,
    priority: !task.priority,
    labels: !task.labels.length,
    estimate: task.estimated_minutes === null,
    checklist: !task.checklist_items.length,
    dependencies: !task.dependencies.length,
  };
  return (Object.keys(empty) as FormField[]).filter(
    (field) => empty[field] && fieldMode(settings, field) === "required",
  );
}
