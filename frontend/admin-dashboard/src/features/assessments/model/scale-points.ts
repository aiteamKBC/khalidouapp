// Spec 021: a worded label on every scale point. Pure rules shared by the test
// editor, the preview and the player. Mirrors backend app/domain/hci/scale_points.py
// and the publish rule in bank_rules.publish_problems. Change both together.
import type { Language } from "./contracts";
import type { EditorItem, ScaleLabels } from "./admin-types";

/** Labels as any screen receives them: the editor's full set or the player's. */
export type AnyScaleLabels = {
  min?: string | null;
  max?: string | null;
  min_ar?: string | null;
  max_ar?: string | null;
  points?: readonly string[] | null;
  points_ar?: readonly string[] | null;
} | null;

export const POINTS_INCOMPLETE = "Label every point of the scale, or only the two ends.";
export const POINTS_ARABIC_INCOMPLETE = "Some scale point labels have no Arabic.";

const filled = (text: string | null | undefined) => Boolean(text && text.trim());

export const pointCount = (min: number | null | undefined, max: number | null | undefined) =>
  Math.max(0, (max ?? 10) - (min ?? 1) + 1);

/** True when the labels name every point (the "Label every point" switch is on). */
export const labelsEveryPoint = (labels: AnyScaleLabels | undefined) =>
  Array.isArray(labels?.points);

// ---- player and preview -------------------------------------------------------

export type ScalePoint = { value: number; label: string };

/**
 * What the scale shows: "points" when every point is labelled (each label under
 * its number; a vertical "number, label" list under 480 px), "ends" when only the
 * two ends are worded, "plain" otherwise. Arabic labels for Arabic attempts, with
 * the English label where an Arabic one is blank.
 */
export function scaleDisplay(
  labels: AnyScaleLabels | undefined,
  min: number,
  max: number,
  language: Language | null,
): { mode: "points" | "ends" | "plain"; points: ScalePoint[] } {
  const arabic = language === "ar";
  const count = pointCount(min, max);
  const english = labels?.points ?? null;
  const translated = labels?.points_ar ?? null;
  const endText = (end: "min" | "max") =>
    ((arabic && labels?.[`${end}_ar`]) || labels?.[end] || "").trim();
  const points = Array.from({ length: count }, (_, index) => {
    const value = min + index;
    if (english) {
      const label = (arabic && translated?.[index]?.trim()) || english[index]?.trim() || "";
      return { value, label };
    }
    const label = value === min ? endText("min") : value === max ? endText("max") : "";
    return { value, label };
  });
  if (english && points.some((point) => point.label)) return { mode: "points", points };
  if (points.some((point) => point.label)) return { mode: "ends", points };
  return { mode: "plain", points };
}

/** "7, Somewhat enjoy" (Arabic comma in Arabic), or just "7" without a label. */
export function pointText(value: number, label: string, language: Language | null) {
  if (!label) return String(value);
  return `${value}${language === "ar" ? "،" : ","} ${label}`;
}

// ---- editor -------------------------------------------------------------------

const ends = (labels: ScaleLabels, points: string[], arabic: boolean): ScaleLabels =>
  arabic
    ? { ...labels, points_ar: points, min_ar: points[0] ?? "", max_ar: points.at(-1) ?? "" }
    : { ...labels, points, min: points[0] ?? "", max: points.at(-1) ?? "" };

/** A list of `count` labels whose ends are `low` and `high` and middle `middle`. */
function spread(count: number, low: string, high: string, middle: readonly string[] = []) {
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? low : index === count - 1 ? high : (middle[index] ?? ""),
  );
}

/** Switch on: one row per point; the first and last rows are the existing ends. */
export function withEveryPoint(labels: ScaleLabels, count: number, arabic: boolean): ScaleLabels {
  if (labelsEveryPoint(labels)) return labels;
  const next: ScaleLabels = { ...labels, points: spread(count, labels.min, labels.max) };
  if (arabic) next.points_ar = spread(count, labels.min_ar, labels.max_ar);
  return next;
}

/** Switch off: back to the two ends, which keep the first and last labels. */
export function withEndsOnly(labels: ScaleLabels): ScaleLabels {
  const next = { ...labels };
  delete next.points;
  delete next.points_ar;
  return next;
}

/** Edit one point's label; the first and last points are also the end labels. */
export function setPointLabel(
  labels: ScaleLabels,
  index: number,
  text: string,
  arabic: boolean,
  count: number,
): ScaleLabels {
  const current = arabic
    ? (labels.points_ar ?? spread(count, labels.min_ar, labels.max_ar))
    : (labels.points ?? spread(count, labels.min, labels.max));
  const points = Array.from({ length: count }, (_, at) => current[at] ?? "");
  points[index] = text;
  return ends(labels, points, arabic);
}

/** Edit an end label; with every point labelled the matching row follows. */
export function setEndLabel(
  labels: ScaleLabels,
  end: "min" | "max",
  text: string,
  arabic: boolean,
): ScaleLabels {
  const key = arabic ? (`${end}_ar` as const) : end;
  const next: ScaleLabels = { ...labels, [key]: text };
  const list = arabic ? labels.points_ar : labels.points;
  if (!list) return next;
  const points = [...list];
  points[end === "min" ? 0 : points.length - 1] = text;
  return arabic ? { ...next, points_ar: points } : { ...next, points };
}

/** The scale got more or fewer points: the ends stay the ends. */
export function resizePoints(labels: ScaleLabels, count: number): ScaleLabels {
  if (!labels.points) return labels;
  const next = { ...labels, points: spread(count, labels.min, labels.max, labels.points) };
  if (labels.points_ar)
    next.points_ar = spread(count, labels.min_ar, labels.max_ar, labels.points_ar);
  return next;
}

const copyLabels = (labels: ScaleLabels): ScaleLabels => ({
  ...labels,
  ...(labels.points ? { points: [...labels.points] } : {}),
  ...(labels.points_ar ? { points_ar: [...labels.points_ar] } : {}),
});

/**
 * "Copy these labels to every scale question in this test": every other scale
 * question with the same number of points gets a copy. Counts what changed.
 */
export function copyLabelsToEveryScale(
  items: readonly EditorItem[],
  sourceId: string,
): { items: EditorItem[]; copied: number; skipped: number } {
  const source = items.find((item) => item.original_id === sourceId);
  if (!source || source.kind !== "scale" || !source.scale_labels)
    return { items: [...items], copied: 0, skipped: 0 };
  const count = pointCount(source.scale_min, source.scale_max);
  let copied = 0;
  let skipped = 0;
  const next = items.map((item) => {
    if (item === source || item.kind !== "scale") return item;
    if (pointCount(item.scale_min, item.scale_max) !== count) {
      skipped += 1;
      return item;
    }
    copied += 1;
    return { ...item, scale_labels: copyLabels(source.scale_labels as ScaleLabels) };
  });
  return { items: next, copied, skipped };
}

/** How many other scale questions a copy would change (for the confirmation). */
export const otherScaleCount = (items: readonly EditorItem[], sourceId: string) =>
  items.filter((item) => item.kind === "scale" && item.original_id !== sourceId).length;

/** Editor mirror of the publish rule: errors block, warnings flag missing Arabic. */
export function pointLabelProblems(
  labels: AnyScaleLabels | undefined,
  count: number,
  arabic: boolean,
): { level: "error" | "warning"; message: string }[] {
  const points = labels?.points;
  if (!points) return [];
  const english = Array.from({ length: count }, (_, index) => points[index]);
  if (!english.every(filled)) return [{ level: "error", message: POINTS_INCOMPLETE }];
  const translated = labels?.points_ar ?? [];
  if (arabic && !english.every((_, index) => filled(translated[index])))
    return [{ level: "warning", message: POINTS_ARABIC_INCOMPLETE }];
  return [];
}
