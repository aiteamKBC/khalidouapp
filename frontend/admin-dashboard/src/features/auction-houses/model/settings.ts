import type {
  Catalogue,
  Column,
  Lang,
  Metric,
  Name,
  Setting,
  SettingsAt,
  SettingValue,
} from "./types";

/** What is typed but not saved. `undefined` means "remove the value here and use the level above". */
export type Draft = Record<string, SettingValue | undefined>;
type Say = (en: string, ar: string) => string;
type PersonName = (value: string) => string;

export const FIELD_LABELS: Record<string, Name> = {
  off: { en: "Hidden", ar: "مخفي" },
  shown: { en: "Optional", ar: "اختياري" },
  required: { en: "Required", ar: "إلزامي" },
};
export const FIELD_VALUES = ["off", "shown", "required"];

export const same = (a: SettingValue | undefined, b: SettingValue | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);
const say = (name: Name, lang: Lang) =>
  name[lang].trim() || name[lang === "en" ? "ar" : "en"].trim();

/** The value on screen: typed, else saved here, else inherited. */
export function current(item: Setting, at: SettingsAt, draft: Draft): SettingValue {
  if (item.key in draft)
    return draft[item.key] === undefined ? at.inherited[item.key]!.value : draft[item.key]!;
  return item.key in at.own ? at.own[item.key]! : at.inherited[item.key]!.value;
}
/** Set at this level, counting what is typed. */
export const isOwn = (item: Setting, at: SettingsAt, draft: Draft) =>
  item.key in draft ? draft[item.key] !== undefined : item.key in at.own;

/** Returning to the saved state removes the row from the draft, so "2 changes" is always true. */
export function edit(
  item: Setting,
  value: SettingValue | undefined,
  at: SettingsAt,
  draft: Draft,
): Draft {
  const { [item.key]: _dropped, ...rest } = draft;
  const saved = item.key in at.own ? at.own[item.key] : undefined;
  // Choosing the inherited value on a rule that is not set here is not a change.
  if (saved === undefined && value !== undefined && same(value, at.inherited[item.key]!.value))
    return rest;
  return same(value, saved) ? rest : { ...rest, [item.key]: value };
}
export function toRequest(draft: Draft) {
  const set: Record<string, SettingValue> = {};
  const clear: string[] = [];
  for (const [key, value] of Object.entries(draft)) {
    if (value === undefined) clear.push(key);
    else set[key] = value;
  }
  return { set, clear };
}

export function visible(
  item: Setting,
  catalogue: Catalogue,
  at: SettingsAt,
  draft: Draft,
): boolean {
  if (!item.needs) return true;
  const parent = catalogue.settings.find((one) => one.key === item.needs);
  if (!parent) return true;
  const value = current(parent, at, draft);
  return value !== false && value !== null && value !== "off" && value !== "none";
}

export function describe(
  item: Setting,
  value: SettingValue | undefined,
  lang: Lang,
  t: Say,
  person: PersonName,
): string {
  const comma = t(", ", "، ");
  const label = (options: { value: string; label: Name }[], one: string) => {
    const found = options.find((option) => option.value === one);
    return found ? say(found.label, lang) : one;
  };
  if (value === undefined) return t("Not set", "غير محدد");
  if (value === null) return item.none ? say(item.none, lang) : t("None", "لا يوجد");
  if (typeof value === "boolean") return value ? t("On", "مفعّل") : t("Off", "متوقف");
  if (item.kind === "field")
    return FIELD_LABELS[value as string]
      ? say(FIELD_LABELS[value as string]!, lang)
      : String(value);
  if (item.kind === "choice") return label(item.options, value as string);
  if (item.kind === "number") return item.unit ? `${value} ${say(item.unit, lang)}` : String(value);
  if (item.kind === "event")
    return (
      (value as string[]).map((one) => label(item.options, one)).join(comma) ||
      t("Nobody", "لا أحد")
    );
  if (item.kind === "people")
    return [...(value as string[]).map(person), t("house manager", "مدير الدار")].join(
      t(", then ", "، ثم "),
    );
  if (item.kind === "metrics")
    return (
      (value as Metric[])
        .filter((one) => one.active)
        .map((one) => say(one.name, lang))
        .join(comma) || t("None", "لا يوجد")
    );
  if (item.kind === "columns")
    return (value as Column[]).map((one) => say(one.name, lang)).join(comma);
  if (item.kind === "name") return say(value as Name, lang);
  return String(value);
}

export type Problem = { key: string; group: string; text: string };
/** The first thing that would be refused. The server checks again; this only answers sooner. */
export function findProblem(
  items: Setting[],
  at: SettingsAt,
  draft: Draft,
  t: Say,
): Problem | null {
  const read = (key: string) => {
    const item = items.find((one) => one.key === key);
    return item ? { item, value: current(item, at, draft) } : null;
  };
  for (const item of items) {
    const value = current(item, at, draft);
    const fail = (text: string) => ({ key: item.key, group: item.group, text });
    if (item.kind === "number" && !(value === null && item.none)) {
      const [low, high] = [item.minimum!, item.maximum!];
      if (!Number.isInteger(value) || (value as number) < low || (value as number) > high)
        return fail(
          t(
            `Enter a whole number from ${low} to ${high}.`,
            `أدخل رقمًا صحيحًا من ${low} إلى ${high}.`,
          ),
        );
    }
    const names =
      item.kind === "name"
        ? [value as Name]
        : item.kind === "columns" || item.kind === "metrics"
          ? (value as { name: Name }[]).map((one) => one.name)
          : [];
    if (names.some((name) => !name.en.trim() && !name.ar.trim()))
      return fail(t("Type a name in English or Arabic.", "اكتب الاسم بالإنجليزية أو العربية."));
  }
  const [far, above, below] = ["statistics.far_above", "statistics.above", "statistics.below"].map(
    read,
  );
  if (
    far &&
    above &&
    below &&
    !(Number(below.value) <= Number(above.value) && Number(above.value) < Number(far.value))
  )
    return {
      key: above.item.key,
      group: above.item.group,
      text: t(
        "Keep the three values in order: far above, above, below.",
        "رتّب القيم الثلاث: أعلى بكثير، ثم أعلى، ثم أقل.",
      ),
    };
  const [least, most] = ["bulk.min_quantity", "bulk.max_quantity"].map(read);
  if (least && most && most.value !== null && Number(most.value) < Number(least.value))
    return {
      key: most.item.key,
      group: most.item.group,
      text: t(
        "The largest quantity cannot be under the smallest.",
        "لا يمكن أن تقل أكبر كمية عن أصغر كمية.",
      ),
    };
  return null;
}

export function matching(items: Setting[], find: string): Setting[] {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return items.filter((item) => {
    const text = [item.label.en, item.label.ar, item.help?.en, item.help?.ar]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
