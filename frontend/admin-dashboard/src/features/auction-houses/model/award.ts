/** Awarding a bulk or split task, and what is left of it. The sums are those of `lots.ts`. */
import { aside, choiceOf, type Asked, type Reasons } from "./compare.ts";
import {
  addPoints,
  cheapestParts,
  lowestByPart,
  measure,
  partsNeedReason,
  passedOver,
  takesFewer,
  wholeNeedsReason,
  worth,
  type Offer,
} from "./lots.ts";
import type { AwardPartsBody, AwardUnitsBody } from "./requests";
import type { Comparison, ManagedBid, ManagedLot, Name, Person } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });
type Rules = Comparison["rules"];

/** Bids that can still win. People who left, who are banned, or whom the limit blocks, do not count as passed over either. */
export const inPlay = (bids: ManagedBid[], rules: Rules): ManagedBid[] =>
  bids.filter((bid) => !choiceOf(bid, rules).refused);

/** Bids that would get more pieces than their open-task limit leaves room for. `given` names a bid once per piece. */
export function overRoom(bids: ManagedBid[], given: string[]): ManagedBid[] {
  return bids.filter(
    (bid) => bid.room !== null && given.filter((id) => id === bid.id).length > bid.room,
  );
}
/** Whether one more piece for this bid is refused outright. */
export const blocksOneMore = (bid: ManagedBid, given: string[], rules: Rules): boolean =>
  rules.limit_action === "block" && overRoom([bid], [...given, bid.id]).length > 0;

/* ---------- a quantity ---------- */

export type Cut = { bid: ManagedBid; units: number };
export type UnitsAward = {
  cuts: Cut[];
  left: number;
  points: number;
  skipped: ManagedBid[];
  over: ManagedBid[];
  needs: Asked;
};
/** What each accepted bid gets, in the order they were accepted, and which reasons that takes. */
export function unitsAward(data: Comparison, order: string[]): UnitsAward {
  const able = inPlay(data.bids, data.rules);
  const offers: Record<string, Offer> = Object.fromEntries(
    able.map((bid) => [
      bid.id,
      { units: bid.units ?? 0, price: bid.unit_points ?? 0, take_fewer: bid.take_fewer === true },
    ]),
  );
  const given = measure(
    data.lot?.units ?? 0,
    offers,
    order,
    data.lot?.rules.award_fewer ?? "never",
  );
  const cuts = order.flatMap((id) => {
    const bid = able.find((one) => one.id === id),
      units = given[id] ?? 0;
    return bid && units > 0 ? [{ bid, units }] : [];
  });
  const chosen = cuts.map((one) => one.bid.id);
  const passed = passedOver(
    Object.fromEntries(able.map((bid) => [bid.id, bid.unit_points ?? 0])),
    chosen,
  );
  const skipped = able.filter((bid) => passed.includes(bid.id));
  const over = overRoom(able, chosen);
  return {
    cuts,
    skipped,
    over,
    left: (data.lot?.units ?? 0) - cuts.reduce((sum, one) => sum + one.units, 0),
    points: addPoints(cuts.map((one) => worth(one.units, one.bid.unit_points ?? 0))),
    needs: {
      choice: data.rules.reason_for_non_lowest && skipped.length > 0,
      limit: over.length > 0,
    },
  };
}
/** What a bid that is not accepted yet would get from the units still left. 0: it cannot be accepted. */
export function wouldGet(
  bid: ManagedBid,
  left: number,
  rule: ManagedLot["rules"]["award_fewer"],
): number {
  const units = bid.units ?? 0;
  if (units <= left) return units;
  return takesFewer(
    { units, price: bid.unit_points ?? 0, take_fewer: bid.take_fewer === true },
    rule,
  )
    ? left
    : 0;
}
const reasonsOf = (needs: Asked, reasons: Reasons) => ({
  choice_reason: needs.choice ? reasons.choice.trim() : null,
  over_limit_reason: needs.limit ? reasons.limit.trim() : null,
});
export const unitsBody = (cuts: Cut[], needs: Asked, reasons: Reasons): AwardUnitsBody => ({
  picks: cuts.map(({ bid, units }) => ({ bid_id: bid.id, units })),
  ...reasonsOf(needs, reasons),
});

/* ---------- parts ---------- */

export type Line = { bid: ManagedBid; points: number; proposed: string | null };
/** The bids on one part, the lowest first, then who was first. Bids set aside by a ban come last. */
export const linesFor = (bids: ManagedBid[], partId: string): Line[] =>
  bids
    .flatMap((bid) =>
      (bid.parts ?? [])
        .filter((part) => part.part_id === partId)
        .map((part) => ({ bid, points: part.points, proposed: part.proposed_deadline })),
    )
    .sort(
      (a, b) =>
        aside(a.bid) - aside(b.bid) ||
        a.points - b.points ||
        Date.parse(a.bid.sent_at) - Date.parse(b.bid.sent_at),
    );
/** The bids on the whole task, in the same order. */
export const wholeBids = (bids: ManagedBid[]): ManagedBid[] =>
  bids
    .filter((bid) => bid.parts === null)
    .sort(
      (a, b) =>
        aside(a) - aside(b) || a.points - b.points || Date.parse(a.sent_at) - Date.parse(b.sent_at),
    );

/** What a choice is compared with. A bid set aside by a ban does not count until the ban is lifted. */
const standing = (bids: ManagedBid[]) =>
  bids.filter((bid) => bid.state !== "withdrawn" && !bid.set_aside);
/** The cheapest bids on each part that can be chosen together. `total` leaves out the parts in `without`, so it is a
 *  full price only when that is empty. Whether a reason is needed is another sum: there every bid counts. */
export type Cheapest = {
  total: number;
  without: ManagedLot["parts"];
  picks: Record<string, string>;
};
export function cheapestSet(data: Comparison): Cheapest {
  const able = inPlay(data.bids, data.rules),
    parts = data.lot?.parts ?? [];
  const picks: Record<string, string> = {},
    prices: number[] = [];
  for (const part of parts) {
    // Someone the limit blocks after so many parts leaves the next one to whoever is cheapest after them.
    const line = linesFor(able, part.id).find(
      ({ bid }) => !blocksOneMore(bid, Object.values(picks), data.rules),
    );
    if (!line) continue;
    picks[part.id] = line.bid.id;
    prices.push(line.points);
  }
  return { total: addPoints(prices), without: parts.filter((part) => !picks[part.id]), picks };
}

export type Dearer = "whole" | "parts" | ManagedLot["parts"];
export type PartsAward = {
  points: number;
  missing: ManagedLot["parts"];
  over: ManagedBid[];
  needs: Asked;
  /** What was passed over: a lower bid on the whole, the parts one by one, or lower bids on these parts. */
  dearer: Dearer | null;
  instead: number | null;
};
/** Bids chosen part by part, or one bid for the whole task. */
export function partsAward(
  data: Comparison,
  picks: Record<string, string>,
  whole: string | null,
): PartsAward {
  const able = standing(data.bids),
    parts = data.lot?.parts ?? [];
  const ids = parts.map((part) => part.id);
  const lowest = lowestByPart(able.flatMap((bid) => bid.parts ?? []));
  const wholes = wholeBids(able).map((bid) => bid.points);
  const cheapest = cheapestParts(ids, lowest);
  if (whole) {
    const points = able.find((bid) => bid.id === whole)?.points ?? 0;
    const asks = wholeNeedsReason(points, wholes, cheapest),
      over = overRoom(able, [whole]);
    const byParts = cheapest !== null && cheapest < points;
    return {
      points,
      missing: [],
      over,
      dearer: asks ? (byParts ? "parts" : "whole") : null,
      instead: asks ? (byParts ? cheapest : Math.min(...wholes)) : null,
      needs: { choice: data.rules.reason_for_non_lowest && asks, limit: over.length > 0 },
    };
  }
  const chosen: Record<string, number> = {};
  for (const [part, id] of Object.entries(picks)) {
    const line = linesFor(able, part).find((one) => one.bid.id === id);
    if (line) chosen[part] = line.points;
  }
  const asks = partsNeedReason(chosen, ids, lowest, wholes);
  const higher = parts.filter(
    (part) => chosen[part.id] !== undefined && chosen[part.id]! > lowest[part.id]!,
  );
  const over = overRoom(able, Object.values(picks));
  return {
    points: addPoints(Object.values(chosen)),
    missing: parts.filter((part) => chosen[part.id] === undefined),
    over,
    dearer: !asks ? null : higher.length ? higher : "whole",
    instead: asks && !higher.length ? Math.min(...wholes) : null,
    needs: { choice: data.rules.reason_for_non_lowest && asks, limit: over.length > 0 },
  };
}
export const partsBody = (
  picks: Record<string, string>,
  needs: Asked,
  reasons: Reasons,
): AwardPartsBody => ({
  picks: Object.entries(picks).map(([part_id, bid_id]) => ({ part_id, bid_id })),
  ...reasonsOf(needs, reasons),
});

/* ---------- after the award ---------- */

export type Shares = {
  cuts: { who: Person; units: number }[];
  inAuction: number[];
  closed: number;
};
/** The roll after an award: one length for each person, however many pieces they hold, the lots in auction again,
 *  and what was closed without anyone taking it. */
export function shareOut(lot: ManagedLot): Shares {
  const cuts: Shares["cuts"] = [],
    inAuction: number[] = [];
  for (const { person, units, state } of lot.pieces) {
    if (!units || (!person && state !== "auction")) continue;
    const had = person && cuts.find((one) => one.who.id === person.id);
    if (had) had.units += units;
    else if (person) cuts.push({ who: person, units });
    else inAuction.push(units);
  }
  const used = [...cuts.map((one) => one.units), ...inAuction].reduce((sum, one) => sum + one, 0);
  return { cuts, inAuction, closed: Math.max(0, (lot.units ?? 0) - lot.left - used) };
}

/** What is different after a refusal, said in full, so the person can choose again. Empty: nothing they could see. */
export function whatChanged(before: Comparison, now: Comparison): Name[] {
  const changes: Name[] = [];
  if (before.auction.state !== now.auction.state) {
    if (now.auction.state === "awarded")
      changes.push(
        say("Someone else has already awarded this task.", "أجرى شخص آخر الترسية بالفعل."),
      );
    if (now.auction.state === "cancelled")
      changes.push(say("Someone else has cancelled this auction.", "ألغى شخص آخر هذا المزاد."));
    if (now.auction.state === "open")
      changes.push(say("The auction is open again.", "أُعيد فتح المزاد."));
  }
  const had = before.lot?.left ?? 0,
    has = now.lot?.left ?? 0;
  if (before.auction.state === now.auction.state && had !== has)
    changes.push(
      has === 0
        ? say("Someone else has already decided about the rest.", "حسم شخص آخر أمر المتبقي بالفعل.")
        : say(`${has} left now, not ${had}.`, `المتبقي الآن ${has} وليس ${had}.`),
    );
  for (const bid of now.bids) {
    const old = before.bids.find((one) => one.id === bid.id);
    if (!old)
      changes.push(say(`${bid.person.name} has sent a bid.`, `وصل عرض من ${bid.person.name}.`));
    else if (old.state !== "withdrawn" && bid.state === "withdrawn")
      changes.push(say(`${bid.person.name} withdrew their bid.`, `سُحب عرض ${bid.person.name}.`));
    else if (!old.set_aside && bid.set_aside)
      changes.push(
        say(
          `${bid.person.name} is now banned from bidding, so that bid is set aside.`,
          `${bid.person.name}: صدر حظر من التقديم، فوُضع العرض جانبًا.`,
        ),
      );
    else if (old.set_aside && !bid.set_aside)
      changes.push(
        say(
          `The ban on ${bid.person.name} was lifted, so that bid counts again.`,
          `رُفع الحظر عن ${bid.person.name} وعاد العرض محسوبًا.`,
        ),
      );
    else if (old.still_member && !bid.still_member)
      changes.push(
        say(
          `${bid.person.name} no longer takes part in this house.`,
          `لم تعد الدار تضم ${bid.person.name}.`,
        ),
      );
    else if (old.room !== bid.room && bid.room === 0)
      changes.push(
        say(
          `${bid.person.name} is now at the open-task limit.`,
          `${bid.person.name}: بلغ عدد المهام المفتوحة الحد.`,
        ),
      );
  }
  return changes;
}
