/** Comparing sealed bids and choosing one. Managers and admins only. */
import type { AwardBody } from "./requests";
import type { Comparison, ManagedBid, Name } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });
export const HOUR = 3_600_000;

type Round = Pick<Comparison["auction"], "state" | "closes_at">;
/** The closing time decides, not the recorded state: the job that writes "closed" may run a little late. */
export const phaseOf = (auction: Round, now: number): Comparison["auction"]["state"] =>
  auction.state === "open" && Date.parse(auction.closes_at) <= now ? "closed" : auction.state;

/** 1 for a bid that waits for its bidder's ban to be lifted. */
export const aside = (bid: Pick<ManagedBid, "set_aside">): 0 | 1 => (bid.set_aside ? 1 : 0);
/** Lowest first, then who was first. Withdrawn bids are kept apart, because they can no longer win. */
export function sortBids(bids: ManagedBid[]): { standing: ManagedBid[]; withdrawn: ManagedBid[] } {
  // A bid on a quantity is judged by the points for one unit.
  const price = (bid: ManagedBid) => bid.unit_points ?? bid.points;
  // Set aside by a ban: it stays readable, but after the ones that can win.
  const byPoints = (a: ManagedBid, b: ManagedBid) =>
    aside(a) - aside(b) || price(a) - price(b) || Date.parse(a.sent_at) - Date.parse(b.sent_at);
  return {
    standing: bids.filter((bid) => bid.state !== "withdrawn").sort(byPoints),
    withdrawn: bids.filter((bid) => bid.state === "withdrawn").sort(byPoints),
  };
}

export type Mark = { points: number; bids: ManagedBid[]; at: number; lane: number };
/** Every bid on one line. Equal bids share a mark; marks too close to read are raised to another lane.
 *  `at` is a percentage from the reading side. Without limits the line runs from the lowest to the highest bid. */
export function scale(
  standing: ManagedBid[],
  min: number | null,
  max: number | null,
  gap = 9,
): { low: number; high: number; marks: Mark[]; lanes: number } {
  const all = standing.map((bid) => bid.points);
  const low = Math.min(min ?? Infinity, ...all),
    high = Math.max(max ?? -Infinity, ...all);
  if (!Number.isFinite(low) || !Number.isFinite(high))
    return { low: min ?? max ?? 0, high: max ?? min ?? 0, marks: [], lanes: 1 };
  const marks: Mark[] = [];
  const last: number[] = [];
  for (const points of [...new Set(all)].sort((a, b) => a - b)) {
    const at = high === low ? 50 : ((points - low) / (high - low)) * 100;
    let lane = last.findIndex((taken) => at - taken >= gap);
    if (lane < 0) lane = last.length < 3 ? last.length : last.indexOf(Math.min(...last));
    last[lane] = at;
    marks.push({ points, bids: standing.filter((bid) => bid.points === points), at, lane });
  }
  return { low, high, marks, lanes: Math.max(1, last.length) };
}

export type Refused = "team" | "withdrawn" | "banned" | "left" | "limit";
export type Choice = { refused: Refused | null; needsChoice: boolean; needsLimit: boolean };
/** Whether a bid can win, and which written reasons it takes. */
export function choiceOf(bid: ManagedBid, rules: Comparison["rules"]): Choice {
  const refused: Refused | null =
    bid.state === "withdrawn"
      ? "withdrawn"
      : bid.participants?.some((person) => person.state !== "accepted")
        ? "team"
        : bid.set_aside
          ? "banned"
          : !bid.still_member
            ? "left"
            : bid.at_limit && rules.limit_action === "block"
              ? "limit"
              : null;
  return {
    refused,
    needsChoice: !refused && rules.reason_for_non_lowest && !bid.lowest,
    needsLimit: !refused && bid.at_limit,
  };
}

export type Reasons = { choice: string; limit: string };
export type Asked = { choice: boolean; limit: boolean };
/** The server counted again under its lock and wants a reason our copy did not ask for. */
export function askedFor(code: string, details: Record<string, unknown> = {}): Asked {
  const also = JSON.stringify(details.also_needs ?? "").toLowerCase();
  return {
    choice: code === "CHOICE_REASON_REQUIRED" || also.includes("choice"),
    limit: code === "LIMIT_REASON_REQUIRED" || also.includes("limit"),
  };
}
export type AwardErrors = { choice?: Name; limit?: Name };
export function checkReasons(needs: Asked, reasons: Reasons): AwardErrors {
  const errors: AwardErrors = {};
  const problem = (text: string, missing: Name) =>
    !text.trim()
      ? missing
      : text.trim().length > 1000
        ? say("Keep the reason under 1,000 letters.", "اجعل السبب أقل من 1000 حرف.")
        : undefined;
  if (needs.choice)
    errors.choice = problem(
      reasons.choice,
      say("Write why the lowest bid is not the one you want.", "اكتب سبب عدم اختيار أقل عرض."),
    );
  if (needs.limit)
    errors.limit = problem(
      reasons.limit,
      say("Write why this task should go to them anyway.", "اكتب سبب إسناد المهمة رغم بلوغ الحد."),
    );
  if (!errors.choice) delete errors.choice;
  if (!errors.limit) delete errors.limit;
  return errors;
}
export function awardBody(bidId: string, needs: Asked, reasons: Reasons): AwardBody {
  const body: AwardBody = { bid_id: bidId };
  if (needs.choice) body.choice_reason = reasons.choice.trim();
  if (needs.limit) body.over_limit_reason = reasons.limit.trim();
  return body;
}

const day = (value: string) => {
  const [year, month, date] = value.split("-").map(Number);
  return Date.UTC(year!, month! - 1, date);
};
/** Days between the bidder's date and the task's: later is positive. Null when there is nothing to compare. */
export const shiftOf = (proposed: string | null, deadline: string | null): number | null =>
  proposed && deadline ? Math.round((day(proposed) - day(deadline)) / 86_400_000) : null;

/** Only a web address becomes a link. Anything else a bidder typed stays plain text. */
export function safeLink(text: string | null): { href: string; host: string } | null {
  if (!text) return null;
  try {
    const url = new URL(text.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return null;
    return { href: url.href, host: url.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

/* ---------- a later closing time ---------- */

/** Time is added to what is left; on a closed auction it runs from now. */
export const later = (closesAt: string, now: number, hours: number): number =>
  Math.max(Date.parse(closesAt), now) + hours * HOUR;
/** Which ready choices still fit under the 720-hour limit. */
export const extensions = (closesAt: string, now: number): number[] =>
  [1, 6, 24, 48].filter((hours) => later(closesAt, now, hours) <= now + 720 * HOUR);
export function checkClosing(to: number, closesAt: string, now: number): Name | null {
  if (!Number.isFinite(to)) return say("Choose a date and a time.", "اختر التاريخ والوقت.");
  if (to <= Math.max(now, Date.parse(closesAt)))
    return say(
      "Choose a time after the present closing time.",
      "اختر وقتًا بعد موعد الإغلاق الحالي.",
    );
  if (to > now + 720 * HOUR)
    return say(
      "An auction can stay open for up to 30 days from now.",
      "يمكن أن يبقى المزاد مفتوحًا حتى 30 يومًا من الآن.",
    );
  return null;
}
