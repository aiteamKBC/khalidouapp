/** Rules the bid screens follow. The server decides; these only say it early and in words. Nothing here
 *  knows anything about another person's bid except how many there are. */
import { toHouseError, explain } from "./errors.ts";
import type { AuctionDetail, AuctionLot, Auctions, BidDraft, HouseBadge, Name } from "./types.ts";

const say = (en: string, ar: string): Name => ({ en, ar });
const DAY = 86_400_000, MAX_POINTS = 1_000_000;

/* ---------- time ---------- */

/** What to add to this computer's clock to get the server's. A wrong clock must not hide or prolong an auction. */
export function skewOf(serverTime: string, receivedAt = Date.now()): number {
  const server = Date.parse(serverTime);
  return Number.isNaN(server) ? 0 : server - receivedAt;
}
/** The closing time decides, whatever the state still says. */
export const isShut = (lot: Pick<AuctionLot, "state" | "closes_at">, now: number) =>
  lot.state !== "open" || Date.parse(lot.closes_at) <= now;

/** Calendar days as yyyy-mm-dd, counted in UTC so that a change of clocks never loses one. */
export const dayOf = (now: number) => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/* ---------- where the reader stands ---------- */

export type Standing =
  | "bid" | "sealed" | "waiting" | "won" | "lost" | "cancelled" | "withdrawn" | "withdrew_before" | "closed";
type Seen = Pick<AuctionLot, "state" | "closes_at" | "my_bid" | "can_bid"> & { withdrew_before?: boolean };
export function standing(lot: Seen, now: number): Standing {
  const mine = lot.my_bid?.state;
  if (mine === "won" || mine === "lost" || mine === "withdrawn") return mine;
  if (lot.state === "cancelled") return "cancelled";
  const shut = isShut(lot, now);
  if (mine === "sent") return shut ? "waiting" : "sealed";
  if (shut) return "closed";
  if (lot.can_bid) return "bid";
  // A lot has no such field: with no bid of one's own, an earlier withdrawal is the only reason left.
  return lot.withdrew_before === false ? "closed" : "withdrew_before";
}
export const STANDING_NAMES: Record<Exclude<Standing, "bid">, Name> = {
  sealed: say("Sealed", "مغلق"),
  waiting: say("Waiting for the result", "بانتظار النتيجة"),
  won: say("Won", "فائز"),
  lost: say("Not chosen", "لم يُختر"),
  cancelled: say("Cancelled", "أُلغي المزاد"),
  withdrawn: say("Withdrawn", "مسحوب"),
  withdrew_before: say("You withdrew", "سبق سحب عرضك"),
  closed: say("Closed", "أُغلق"),
};

/** Open for this person and not yet bid on. */
export const openToBid = (auctions: Auctions, now: number) => auctions.open.filter((lot) => standing(lot, now) === "bid").length;
export const soonestFirst = (lots: AuctionLot[]) => [...lots].sort((a, b) => Date.parse(a.closes_at) - Date.parse(b.closes_at));
export const inHouse = (lots: AuctionLot[], houseId: string) => (houseId ? lots.filter((lot) => lot.house.id === houseId) : lots);

/** An auction's answer put into the list, so the list is right before its next read. */
export function withLot(auctions: Auctions, fresh: AuctionDetail): Auctions {
  const put = (lots: AuctionLot[]) =>
    lots.map((lot) => (lot.task_id === fresh.task_id
      ? { ...lot, state: fresh.state, closes_at: fresh.closes_at, bidder_count: fresh.bidder_count, my_bid: fresh.my_bid, can_bid: fresh.can_bid }
      : lot));
  return { ...auctions, open: put(auctions.open), past: put(auctions.past) };
}
/** Houses in the filter: the server's list, and any house an auction names that is not in it. */
export function housesOf(auctions: Auctions): HouseBadge[] {
  const all = new Map(auctions.houses.map((house) => [house.id, house]));
  for (const lot of [...auctions.open, ...auctions.past]) if (!all.has(lot.house.id)) all.set(lot.house.id, lot.house);
  return [...all.values()];
}

/* ---------- the bid while it is being written ---------- */

export type BidField = "points" | "deadline" | "reason" | "proposal" | "link" | "files";
export const BID_FIELDS: readonly BidField[] = ["points", "deadline", "reason", "proposal", "link", "files"];
type Attached = { name: string; size: number };
export type Draft<F extends Attached = File> = {
  points: string;
  deadline: string;
  reason: string;
  proposal: string;
  link: string;
  files: F[];
};
/** What the form needs to know about an auction. */
export type Terms = Pick<AuctionDetail, "min_points" | "max_points" | "deadline" | "negotiable" | "form">;

/** The lowest and highest values that are inside the range and on the house's step. */
export function pointsRange({ min_points: min, max_points: max, form }: Terms) {
  const step = form.points_step;
  return {
    step,
    low: min === null ? step : Math.max(step, Math.ceil(min / step) * step),
    high: max === null ? null : Math.floor(max / step) * step,
  };
}
export const asksDeadline = (terms: Terms) => terms.negotiable && terms.deadline !== null && terms.form.deadline !== "off";
const movesDeadline = (draft: Draft<Attached>, terms: Terms) => asksDeadline(terms) && draft.deadline !== "" && draft.deadline !== terms.deadline;
export const asksReason = movesDeadline;

export function newDraft(terms: Terms): Draft<never> {
  const { low, high, step } = pointsRange(terms);
  const start = terms.min_points === null ? null : high === null ? low : Math.round((low + high) / 2 / step) * step;
  return { points: start === null ? "" : String(start), deadline: terms.deadline ?? "", reason: "", proposal: "", link: "", files: [] };
}

/** Reads what a person types, Arabic digits and either decimal mark included. */
export function readPoints(text: string): number | null {
  const plain = text.trim()
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/[,\u066b]/g, ".");
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
}
/** One step up or down, landing on the step and inside the range. */
export function stepPoints(text: string, by: 1 | -1, terms: Terms): string {
  const { low, high, step } = pointsRange(terms);
  const now = readPoints(text);
  if (now === null) return String(low);
  const next = (by === 1 ? Math.floor(now / step) + 1 : Math.ceil(now / step) - 1) * step;
  return String(Math.max(low, high === null ? next : Math.min(high, next)));
}

/** A bare address is completed, so nobody has to know what https is. */
export function tidyLink(text: string): string {
  const link = text.trim();
  return /^[^\s:/]+\.[^\s:/]+(\/\S*)?$/.test(link) ? `https://${link}` : link;
}

function pointsProblem(text: string, terms: Terms): Name | undefined {
  const { min_points: min, max_points: max, form } = terms;
  const points = readPoints(text);
  const outside = points === null || points <= 0 || points > MAX_POINTS || (min !== null && points < min) || (max !== null && points > max);
  if (outside) {
    if (min !== null && max !== null) return say(`Enter points from ${min} to ${max}.`, `المسموح من ${min} إلى ${max} نقطة.`);
    if (min !== null) return say(`Enter ${min} points or more.`, `أقل عدد مسموح ${min} نقطة.`);
    if (max !== null) return say(`Enter points up to ${max}.`, `أكبر عدد مسموح ${max} نقطة.`);
    return say("Enter the points you ask for.", "المطلوب كتابة عدد النقاط.");
  }
  if (!Number.isInteger(points / form.points_step))
    return form.points_step === 1
      ? say("Use a whole number of points.", "تُكتب النقاط هنا بأرقام صحيحة فقط.")
      : say("Use whole or half points, such as 12 or 12.5.", "تُكتب النقاط بأرقام صحيحة أو أنصاف، مثل 12 أو 12.5.");
  return undefined;
}

const NEEDED = say("This house asks for this in every bid.", "هذا الحقل مطلوب في كل عرض لهذه الدار.");
/** Every problem in the draft, by field. `today` is yyyy-mm-dd. */
export function bidProblems(draft: Draft<Attached>, terms: Terms, today: string): Partial<Record<BidField, Name>> {
  const { form } = terms;
  const problems: Partial<Record<BidField, Name>> = {};
  const points = pointsProblem(draft.points, terms);
  if (points) problems.points = points;
  if (asksDeadline(terms)) {
    const moved = movesDeadline(draft, terms);
    if (!draft.deadline && form.deadline === "required") problems.deadline = say("Choose the date you will deliver on.", "المطلوب اختيار موعد التسليم.");
    else if (draft.deadline < today && (moved || form.deadline === "required") && draft.deadline)
      problems.deadline = say("This date has passed. Choose today or later.", "انقضى هذا التاريخ. المتاح من اليوم فصاعدًا.");
    if (moved && !draft.reason.trim()) problems.reason = say("Explain why another date is better.", "المطلوب توضيح سبب اقتراح موعد آخر.");
  }
  if (form.text === "required" && !draft.proposal.trim()) problems.proposal = NEEDED;
  if (form.link !== "off") {
    const link = tidyLink(draft.link);
    if (!link && form.link === "required") problems.link = NEEDED;
    else if (link && !/^https?:\/\/[^\s/]+\S*$/i.test(link)) problems.link = say("Enter a web address, such as https://example.com.", "المطلوب عنوان موقع، مثل https://example.com.");
  }
  if (form.files !== "off") {
    if (!draft.files.length && form.files === "required") problems.files = say("Attach at least one file. This house asks for it.", "هذه الدار تطلب إرفاق ملف واحد على الأقل.");
    else if (draft.files.length > form.max_files || draft.files.some((file) => file.size > form.max_file_mb * 1024 * 1024))
      problems.files = say(`Up to ${form.max_files} files, ${form.max_file_mb} MB each. Remove the extra ones.`, `الحد ${form.max_files} ملفات، ${form.max_file_mb} ميغابايت لكل ملف. يلزم حذف الزائد.`);
  }
  return problems;
}

/** What is sent. The manager's own date is not a proposal, unless the house wants a date in every bid. */
export function bidFrom(draft: Draft<Attached>, terms: Terms): BidDraft {
  const moved = movesDeadline(draft, terms);
  const written = (text: string, asked: boolean) => (asked && text.trim() ? text.trim() : null);
  return {
    points: readPoints(draft.points) ?? 0,
    proposed_deadline: asksDeadline(terms) && draft.deadline && (moved || terms.form.deadline === "required") ? draft.deadline : null,
    deadline_reason: written(draft.reason, moved),
    proposal: written(draft.proposal, terms.form.text !== "off"),
    link: written(tidyLink(draft.link), terms.form.link !== "off"),
  };
}

/** Adds chosen files inside the house's limits, and says which were left out and why. */
export function addFiles<F extends Attached>(have: F[], chosen: F[], form: Pick<AuctionDetail["form"], "max_files" | "max_file_mb">): { files: F[]; left: Name | null } {
  const big = chosen.filter((file) => file.size > form.max_file_mb * 1024 * 1024);
  const empty = chosen.filter((file) => file.size === 0);
  const fits = chosen.filter((file) => file.size > 0 && !big.includes(file));
  const files = [...have, ...fits].slice(0, form.max_files);
  const names = (list: F[]) => list.map((file) => file.name);
  const parts: Name[] = [];
  if (big.length) parts.push(say(`Over ${form.max_file_mb} MB, not added: ${names(big).join(", ")}.`, `أكبر من ${form.max_file_mb} ميغابايت ولم يُضف: ${names(big).join("، ")}.`));
  if (empty.length) parts.push(say(`Empty, not added: ${names(empty).join(", ")}.`, `فارغ ولم يُضف: ${names(empty).join("، ")}.`));
  if (have.length + fits.length > files.length)
    parts.push(say(`A bid here holds ${form.max_files} files at most. The extra ones were not added.`, `الحد الأقصى للملفات في العرض هنا ${form.max_files}. لم تُضف الملفات الزائدة.`));
  return { files, left: parts.length ? { en: parts.map((one) => one.en).join(" "), ar: parts.map((one) => one.ar).join(" ") } : null };
}

/* ---------- refusals ---------- */

const FIELD_OF = new Map<string, BidField>(Object.entries({
  BID_TOO_LOW: "points", BID_TOO_HIGH: "points", POINTS_PRECISION: "points",
  DEADLINE_NOT_NEGOTIABLE: "deadline", DEADLINE_PAST: "deadline", DEADLINE_REASON_REQUIRED: "reason",
  TOO_MANY_FILES: "files", ATTACHMENT_TOO_LARGE: "files", EMPTY_ATTACHMENT: "files", FILE_UNREADABLE: "files",
}));
const NAMED = new Map<string, BidField>(Object.entries({
  points: "points", deadline: "deadline", proposed_deadline: "deadline", deadline_reason: "reason",
  proposal: "proposal", text: "proposal", link: "link", files: "files",
}));
const LOST = new Set(["NETWORK", "NETWORK_ERROR", "NETWORK_TIMEOUT"]);
export type Refusal = { field: BidField | null; text: Name };
/** Why a bid was not taken, and the field to go back to when one can fix it. */
export function refusal(error: unknown, terms: Terms): Refusal {
  const { code, details } = toHouseError(error);
  const field = FIELD_OF.get(code) ?? NAMED.get(String(details.field)) ?? null;
  if (LOST.has(code))
    return { field: null, text: say("We could not confirm that your bid arrived. Everything you wrote is still here. Check your connection and send it again.", "تعذّر التأكد من وصول عرضك. كل ما كتبته ما زال هنا. يلزم التحقق من الاتصال ثم إعادة الإرسال.") };
  if (code === "FIELD_REQUIRED") return { field, text: NEEDED };
  if (code === "ATTACHMENT_TOO_LARGE")
    return { field, text: say(`Each file can be up to ${terms.form.max_file_mb} MB. Remove the larger ones.`, `الحد الأقصى لكل ملف ${terms.form.max_file_mb} ميغابايت. يلزم حذف الأكبر منها.`) };
  if (code === "TOO_MANY_FILES")
    return { field, text: say(`A bid here holds ${terms.form.max_files} files at most.`, `الحد الأقصى للملفات في العرض هنا ${terms.form.max_files}.`) };
  if (code === "FIELD_HIDDEN")
    return { field: null, text: say("The house changed what a bid contains while you were writing. Check your bid and send it again.", "غيّرت الدار محتوى العرض أثناء الكتابة. يلزم مراجعة العرض ثم إعادة إرساله.") };
  return { field, text: explain(error) };
}
/** The reader may not open this auction, or it is no longer there. */
export const isGone = (error: unknown) => ["AUCTION_NOT_FOUND", "TASK_NOT_FOUND", "NOT_FOUND"].includes(toHouseError(error).code);
