/** Sums for bulk and split tasks, in whole cents. The server decides with the same ones
 *  (`backend/app/domain/auction_houses/lots.py`); the two share `backend/tests/data/auction_lots.json`. */
const cents = (points: number) => Math.round(points * 100);
const total = (values: number[]) => values.reduce((sum, one) => sum + one, 0);

export type FewerRule = "asked" | "always" | "never";
export type Offer = { units: number; price: number; take_fewer: boolean };

/** The largest number of points one piece of work may carry. */
export const MAX_TOTAL = 1_000_000;

export const worth = (units: number, price: number) => (units * cents(price)) / 100;
export const addPoints = (values: number[]) => total(values.map(cents)) / 100;
export const takesFewer = (offer: Offer, rule: FewerRule) =>
  rule === "always" || (rule === "asked" && offer.take_fewer);

/** How many units each accepted bid gets, in the order they were accepted. 0: it does not fit. */
export function measure(
  units: number,
  offers: Record<string, Offer>,
  order: string[],
  rule: FewerRule,
): Record<string, number> {
  let left = units;
  const given: Record<string, number> = {};
  for (const id of order) {
    const offer = offers[id];
    if (!offer) continue;
    let got = Math.min(offer.units, left);
    if (got < offer.units && !takesFewer(offer, rule)) got = 0;
    given[id] = got;
    left -= got;
  }
  return given;
}

/** Bids cheaper for one unit than the dearest accepted one, and not accepted. */
export function passedOver(prices: Record<string, number>, chosen: string[]): string[] {
  const dearest = Math.max(0, ...chosen.map((id) => cents(prices[id] ?? 0)));
  return Object.keys(prices).filter(
    (id) => !chosen.includes(id) && cents(prices[id] ?? 0) < dearest,
  );
}

export function lowestByPart(lines: { part_id: string; points: number }[]): Record<string, number> {
  const lowest: Record<string, number> = {};
  for (const line of lines)
    lowest[line.part_id] = Math.min(line.points, lowest[line.part_id] ?? line.points);
  return lowest;
}

/** The lowest bid on every part together. Null while a part has no bid: that is no full price. */
export function cheapestParts(parts: string[], lowest: Record<string, number>): number | null {
  const found = parts.map((id) => lowest[id]);
  return found.some((one) => one === undefined) ? null : addPoints(found as number[]);
}

/** A lower bid for the whole task was sent, or the parts together cost less. */
export const wholeNeedsReason = (points: number, wholes: number[], cheapest: number | null) =>
  cents(points) > Math.min(...wholes.map(cents)) ||
  (cheapest !== null && cents(cheapest) < cents(points));

/** A part goes to a dearer bid, or the full set costs more than a bid for the whole task. */
export function partsNeedReason(
  chosen: Record<string, number>,
  parts: string[],
  lowest: Record<string, number>,
  wholes: number[],
): boolean {
  if (Object.entries(chosen).some(([id, points]) => cents(points) > cents(lowest[id] ?? points)))
    return true;
  const full = parts.every((id) => id in chosen);
  return (
    full &&
    wholes.length > 0 &&
    cents(addPoints(Object.values(chosen))) > Math.min(...wholes.map(cents))
  );
}

/** Equal lots; the last takes what is over. */
export const cutLots = (units: number, size: number): number[] =>
  units > 0 && size > 0
    ? Array.from({ length: Math.ceil(units / size) }, (_, i) => Math.min(size, units - i * size))
    : [];
