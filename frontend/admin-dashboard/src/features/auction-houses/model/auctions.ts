/** Rules the bid screens follow. The server decides; these only say it early and in words. Nothing here
 *  knows anything about another person's bid except how many there are. */
import { toHouseError, explain } from "./errors.ts";
import { MAX_TOTAL, addPoints, worth } from "./lots.ts";
import { latinNumber } from "./points.ts";
import type {
  AuctionDetail,
  AuctionLot,
  Auctions,
  BidDraft,
  HouseBadge,
  Kind,
  Name,
} from "./types.ts";

const say = (en: string, ar: string): Name => ({ en, ar });
const DAY = 86_400_000;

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
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/* ---------- where the reader stands ---------- */

export type Standing =
  | "bid"
  | "sealed"
  | "waiting"
  | "won"
  | "lost"
  | "cancelled"
  | "withdrawn"
  | "withdrew_before"
  | "banned"
  | "closed";
type Seen = Pick<AuctionLot, "state" | "closes_at" | "my_bid" | "can_bid"> & {
  withdrew_before?: boolean;
};
/** An open auction that refuses this person with no bid of their own and no earlier withdrawal: only a ban does that. */
const banHolds = (lot: Seen) =>
  lot.state === "open" && !lot.my_bid && !lot.can_bid && lot.withdrew_before === false;
/** `banned` helps with a lot from the list, which does not say why it refuses. Null: not known yet. */
export function standing(lot: Seen, now: number, banned: boolean | null = false): Standing {
  const mine = lot.my_bid?.state;
  if (mine === "won" || mine === "lost" || mine === "withdrawn") return mine;
  if (lot.state === "cancelled") return "cancelled";
  const shut = isShut(lot, now);
  if (mine === "sent") return shut ? "waiting" : "sealed";
  if (shut) return "closed";
  if (lot.can_bid) return "bid";
  if (banHolds(lot)) return "banned";
  // Without the field, an earlier withdrawal is the only reason left once a ban is ruled out.
  return lot.withdrew_before || banned === false ? "withdrew_before" : banned ? "banned" : "closed";
}
/** No bid can follow on this auction, ever, so a half-written one is of no more use. A ban may be lifted. */
export const draftIsOver = (lot: Seen) => !lot.can_bid && !banHolds(lot);
export const STANDING_NAMES: Record<Exclude<Standing, "bid">, Name> = {
  sealed: say("Sealed", "مغلق"),
  waiting: say("Waiting for the result", "بانتظار النتيجة"),
  won: say("Won", "فائز"),
  lost: say("Not chosen", "لم يُختر"),
  cancelled: say("Cancelled", "أُلغي المزاد"),
  withdrawn: say("Withdrawn", "مسحوب"),
  withdrew_before: say("You withdrew", "سبق سحب عرضك"),
  banned: say("Bidding is closed to you", "التقديم مغلق أمامك"),
  closed: say("Closed", "أُغلق"),
};

/** Open for this person and not yet bid on. */
export const openToBid = (auctions: Auctions, now: number) =>
  auctions.open.filter((lot) => standing(lot, now) === "bid").length;
export const soonestFirst = (lots: AuctionLot[]) =>
  [...lots].sort((a, b) => Date.parse(a.closes_at) - Date.parse(b.closes_at));
export const inHouse = (lots: AuctionLot[], houseId: string) =>
  houseId ? lots.filter((lot) => lot.house.id === houseId) : lots;

/** An auction's answer put into the list, so the list is right before its next read. */
export function withLot(auctions: Auctions, fresh: AuctionDetail): Auctions {
  const put = (lots: AuctionLot[]) =>
    lots.map((lot) =>
      lot.task_id === fresh.task_id
        ? {
            ...lot,
            state: fresh.state,
            closes_at: fresh.closes_at,
            bidder_count: fresh.bidder_count,
            my_bid: fresh.my_bid,
            can_bid: fresh.can_bid,
          }
        : lot,
    );
  return { ...auctions, open: put(auctions.open), past: put(auctions.past) };
}
/** Houses in the filter: the server's list, and any house an auction names that is not in it. */
export function housesOf(auctions: Auctions): HouseBadge[] {
  const all = new Map(auctions.houses.map((house) => [house.id, house]));
  for (const lot of [...auctions.open, ...auctions.past])
    if (!all.has(lot.house.id)) all.set(lot.house.id, lot.house);
  return [...all.values()];
}

/* ---------- the bid while it is being written ---------- */

/** `part:` and `date:` carry the id of the part they belong to. */
export type BidField =
  | "points"
  | "units"
  | "unit_points"
  | "parts"
  | `part:${string}`
  | `date:${string}`
  | "deadline"
  | "reason"
  | "proposal"
  | "link"
  | "files";
type Attached = { name: string; size: number };
/** One chosen part. An empty `deadline` is the date already asked for. */
export type PartPrice = { points: number | null; deadline: string };
export type Draft<F extends Attached = File> = {
  crew?: BidDraft["crew"];
  /** What it was written for, so that it is never used for another kind of auction. */
  kind: Kind;
  /** One price for everything: a single task, or the whole of a split one. */
  points: string;
  units: number | null;
  unit_points: number | null;
  take_fewer: boolean;
  /** Split only: one price for the whole task instead of the chosen parts. */
  whole: boolean;
  /** The chosen parts, by id. */
  parts: Record<string, PartPrice>;
  deadline: string;
  reason: string;
  proposal: string;
  link: string;
  files: F[];
};
/** What the form needs to know about an auction. */
export type Terms = Pick<
  AuctionDetail,
  | "kind"
  | "execution_mode"
  | "units"
  | "least_units"
  | "most_units"
  | "min_points"
  | "max_points"
  | "deadline"
  | "negotiable"
  | "parts"
  | "form"
>;
type Bounds = Pick<AuctionDetail, "min_points" | "max_points">;
type Priced = Pick<Draft<Attached>, "whole" | "parts">;

/** Which price this bid carries. */
export const pricedBy = (
  draft: Pick<Priced, "whole">,
  terms: Pick<Terms, "kind" | "form">,
): "points" | "units" | "parts" =>
  terms.kind === "bulk"
    ? "units"
    : terms.kind === "split" && !(draft.whole && terms.form.whole_bids)
      ? "parts"
      : "points";
/** The chosen parts that are still in this auction, in its own order. */
export const chosenParts = (draft: Priced, terms: Pick<Terms, "parts">) =>
  terms.parts.filter((part) => Object.hasOwn(draft.parts, part.id));

const cents = (points: number) => Math.round(points * 100);
/** The lowest and highest values that are inside the range and on the house's step. */
export function rangeOf({ min_points: min, max_points: max }: Bounds, step: number) {
  const by = cents(step);
  return {
    step,
    low: min === null ? step : (Math.max(1, Math.ceil(cents(min) / by)) * by) / 100,
    high: max === null ? null : (Math.floor(cents(max) / by) * by) / 100,
  };
}
export const pointsRange = (terms: Bounds & Pick<Terms, "form">) =>
  rangeOf(terms, terms.form.points_step);
/** The least and most one person may take of a quantity. */
export function unitsRange(terms: Pick<Terms, "units" | "least_units" | "most_units">) {
  const all = terms.units ?? 1;
  return { low: terms.least_units ?? 1, high: Math.min(terms.most_units ?? all, all) };
}
/** The middle of the range, on the step. Null without a minimum: then the bidder says the first number. */
export function middlePoints(bounds: Bounds, step: number): number | null {
  const { low, high } = rangeOf(bounds, step),
    by = cents(step);
  return bounds.min_points === null
    ? null
    : high === null
      ? low
      : (Math.round((cents(low) + cents(high)) / 2 / by) * by) / 100;
}

/** Whether a bid may name another date than `asked`. In a split task one part may have a date and another none. */
export const asksDate = (
  terms: Pick<Terms, "kind" | "negotiable" | "form">,
  asked: string | null,
) =>
  terms.negotiable && terms.form.deadline !== "off" && (asked !== null || terms.kind === "split");
export const asksDeadline = (terms: Terms) => asksDate(terms, terms.deadline);
const moves = (date: string, asked: string | null) => date !== "" && date !== asked;
/** Another date anywhere in the bid needs one reason. */
export const asksReason = (draft: Draft<Attached>, terms: Terms) =>
  pricedBy(draft, terms) === "parts"
    ? chosenParts(draft, terms).some(
        (part) =>
          asksDate(terms, part.deadline) && moves(draft.parts[part.id]!.deadline, part.deadline),
      )
    : asksDeadline(terms) && moves(draft.deadline, terms.deadline);

export function newDraft(terms: Terms): Draft<never> {
  const { low, high } = unitsRange(terms),
    start = middlePoints(terms, terms.form.points_step);
  return {
    kind: terms.kind,
    points: start === null ? "" : String(start),
    units: terms.kind === "bulk" ? Math.round((low + high) / 2) : null,
    unit_points: terms.kind === "bulk" ? start : null,
    take_fewer: true,
    whole: false,
    parts: {},
    deadline: terms.deadline ?? "",
    reason: "",
    proposal: "",
    link: "",
    files: [],
  };
}
/** A kept draft made to fit the auction as it is now. Null when it was written for another kind, or before kinds
 *  existed; parts that are gone are dropped. */
export function fitDraft<F extends Attached>(draft: Draft<F>, terms: Terms): Draft<F> | null {
  if (draft.kind !== terms.kind || !draft.parts) return null;
  return {
    ...draft,
    ...(draft.crew && !["team", "either"].includes(terms.execution_mode ?? "")
      ? { crew: undefined }
      : {}),
    whole: draft.whole && terms.form.whole_bids,
    parts: Object.fromEntries(
      chosenParts(draft, terms).map((part) => [part.id, draft.parts[part.id]!]),
    ),
  };
}

/** Reads what a person types, Arabic digits and either decimal mark included. */
export function readPoints(text: string): number | null {
  const plain = latinNumber(text.trim());
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
}
/** One step up or down, landing on the step and inside the range. */
export function stepPoints(text: string, by: 1 | -1, terms: Terms): string {
  const { low, high, step } = pointsRange(terms);
  const now = readPoints(text);
  if (now === null) return String(low);
  const steps = cents(now) / cents(step);
  const next = ((by === 1 ? Math.floor(steps) + 1 : Math.ceil(steps) - 1) * cents(step)) / 100;
  return String(Math.max(low, high === null ? next : Math.min(high, next)));
}
/** What the whole bid adds up to, exact to the cent. Whatever is still empty counts as nothing. */
export function bidTotal(draft: Draft<Attached>, terms: Terms): number {
  const by = pricedBy(draft, terms);
  return by === "units"
    ? worth(draft.units ?? 0, draft.unit_points ?? 0)
    : by === "parts"
      ? addPoints(chosenParts(draft, terms).map((part) => draft.parts[part.id]!.points ?? 0))
      : (readPoints(draft.points) ?? 0);
}

/** A bare address is completed, so nobody has to know what https is. */
export function tidyLink(text: string): string {
  const link = text.trim();
  return /^[^\s:/]+\.[^\s:/]+(\/\S*)?$/.test(link) ? `https://${link}` : link;
}

function pointsProblem(
  points: number | null,
  { min_points: min, max_points: max }: Bounds,
  step: number,
): Name | undefined {
  const outside =
    points === null ||
    points <= 0 ||
    points > MAX_TOTAL ||
    (min !== null && points < min) ||
    (max !== null && points > max);
  if (outside) {
    const show = (n: number) => (step === 0.01 ? n.toFixed(2) : String(n));
    if (min !== null && max !== null)
      return say(
        `Enter points from ${show(min)} to ${show(max)}.`,
        `المسموح من ${show(min)} إلى ${show(max)} نقطة.`,
      );
    if (min !== null)
      return say(`Enter ${show(min)} points or more.`, `أقل عدد مسموح ${show(min)} نقطة.`);
    if (max !== null)
      return say(`Enter points up to ${show(max)}.`, `أكبر عدد مسموح ${show(max)} نقطة.`);
    return say("Enter the points you ask for.", "المطلوب كتابة عدد النقاط.");
  }
  const steps = (points * 100) / cents(step);
  if (Math.abs(steps - Math.round(steps)) > 1e-6)
    return step === 1
      ? say("Use a whole number of points.", "تُكتب النقاط هنا بأرقام صحيحة فقط.")
      : step === 0.5
        ? say(
            "Use whole or half points, such as 12 or 12.5.",
            "تُكتب النقاط بأرقام صحيحة أو أنصاف، مثل 12 أو 12.5.",
          )
        : say("Use up to two decimals, such as 0.15.", "الحد الأقصى خانتان عشريتان، مثل 0.15.");
  return undefined;
}
/** Leaving the asked date alone proposes nothing, even when that date has already passed. */
function dateProblem(
  date: string,
  asked: string | null,
  required: boolean,
  today: string,
): Name | undefined {
  if (!date)
    return required
      ? say("Choose the date you will deliver on.", "المطلوب اختيار موعد التسليم.")
      : undefined;
  return date < today && (required || moves(date, asked))
    ? say(
        "This date has passed. Choose today or later.",
        "انقضى هذا التاريخ. المتاح من اليوم فصاعدًا.",
      )
    : undefined;
}

const NEEDED = say(
  "This house asks for this in every bid.",
  "هذا الحقل مطلوب في كل عرض لهذه الدار.",
);
const TOO_LARGE = say(
  "The whole bid can be up to 1,000,000 points. Lower it.",
  "الحد الأقصى للعرض كله 1,000,000 نقطة. يلزم خفضه.",
);
/** Every problem in the draft, by field, in the order the form shows them. `today` is yyyy-mm-dd. */
export function bidProblems(
  draft: Draft<Attached>,
  terms: Terms,
  today: string,
): Partial<Record<BidField, Name>> {
  const { form } = terms,
    by = pricedBy(draft, terms),
    step = form.points_step;
  const problems: Partial<Record<BidField, Name>> = {};
  const put = (field: BidField, problem: Name | undefined) => {
    if (problem) problems[field] = problem;
  };
  if (by === "parts") {
    const chosen = chosenParts(draft, terms);
    if (!chosen.length)
      put("parts", say("Choose at least one part.", "المطلوب اختيار جزء واحد على الأقل."));
    for (const part of chosen) {
      const { points, deadline } = draft.parts[part.id]!;
      put(`part:${part.id}`, pointsProblem(points, part, step));
      if (asksDate(terms, part.deadline))
        put(
          `date:${part.id}`,
          dateProblem(
            deadline || (part.deadline ?? ""),
            part.deadline,
            form.deadline === "required",
            today,
          ),
        );
    }
    if (bidTotal(draft, terms) > MAX_TOTAL) put("parts", TOO_LARGE);
  } else {
    if (by === "units") {
      const { low, high } = unitsRange(terms),
        { units } = draft;
      if (units === null || !Number.isInteger(units) || units < low || units > high)
        put(
          "units",
          low === high
            ? say(`Everyone takes ${low} here.`, `العدد هنا ${low} لكل شخص.`)
            : say(`Enter a number from ${low} to ${high}.`, `المسموح من ${low} إلى ${high}.`),
        );
      put(
        "unit_points",
        pointsProblem(draft.unit_points, terms, step) ??
          (bidTotal(draft, terms) > MAX_TOTAL ? TOO_LARGE : undefined),
      );
    } else put("points", pointsProblem(readPoints(draft.points), terms, step));
    if (asksDeadline(terms))
      put(
        "deadline",
        dateProblem(draft.deadline, terms.deadline, form.deadline === "required", today),
      );
  }
  if (asksReason(draft, terms) && !draft.reason.trim())
    put("reason", say("Explain why another date is better.", "المطلوب توضيح سبب اقتراح موعد آخر."));
  if (form.text === "required" && !draft.proposal.trim()) problems.proposal = NEEDED;
  if (form.link !== "off") {
    const link = tidyLink(draft.link);
    if (!link && form.link === "required") problems.link = NEEDED;
    else if (link && !/^https?:\/\/[^\s/]+\S*$/i.test(link))
      problems.link = say(
        "Enter a web address, such as https://example.com.",
        "المطلوب عنوان موقع، مثل https://example.com.",
      );
  }
  if (form.files !== "off") {
    if (!draft.files.length && form.files === "required")
      problems.files = say(
        "Attach at least one file. This house asks for it.",
        "هذه الدار تطلب إرفاق ملف واحد على الأقل.",
      );
    else if (
      draft.files.length > form.max_files ||
      draft.files.some((file) => file.size > form.max_file_mb * 1024 * 1024)
    )
      problems.files = say(
        `Up to ${form.max_files} files, ${form.max_file_mb} MB each. Remove the extra ones.`,
        `الحد ${form.max_files} ملفات، ${form.max_file_mb} ميغابايت لكل ملف. يلزم حذف الزائد.`,
      );
  }
  return problems;
}

/** What is sent, with exactly one kind of price. The manager's own date is not a proposal, unless the house wants a
 *  date in every bid. */
export function bidFrom(draft: Draft<Attached>, terms: Terms): BidDraft {
  const by = pricedBy(draft, terms),
    { form } = terms;
  const written = (text: string, asked: boolean) => (asked && text.trim() ? text.trim() : null);
  const proposed = (date: string, asked: string | null) =>
    !asksDate(terms, asked)
      ? null
      : moves(date, asked)
        ? date
        : form.deadline === "required"
          ? date || asked
          : null;
  return {
    ...(by === "points" && draft.crew ? { crew: draft.crew } : {}),
    points: by === "points" ? (readPoints(draft.points) ?? 0) : null,
    units: by === "units" ? draft.units : null,
    unit_points: by === "units" ? draft.unit_points : null,
    take_fewer: by === "units" && form.ask_fewer ? draft.take_fewer : null,
    parts:
      by === "parts"
        ? chosenParts(draft, terms).map((part) => {
            const price = draft.parts[part.id]!;
            return {
              part_id: part.id,
              points: price.points ?? 0,
              proposed_deadline: proposed(price.deadline, part.deadline),
            };
          })
        : null,
    proposed_deadline: by === "parts" ? null : proposed(draft.deadline, terms.deadline),
    deadline_reason: written(draft.reason, asksReason(draft, terms)),
    proposal: written(draft.proposal, form.text !== "off"),
    link: written(tidyLink(draft.link), form.link !== "off"),
  };
}

/** Adds chosen files inside the house's limits, and says which were left out and why. */
export function addFiles<F extends Attached>(
  have: F[],
  chosen: F[],
  form: Pick<AuctionDetail["form"], "max_files" | "max_file_mb">,
): { files: F[]; left: Name | null } {
  const big = chosen.filter((file) => file.size > form.max_file_mb * 1024 * 1024);
  const empty = chosen.filter((file) => file.size === 0);
  const fits = chosen.filter((file) => file.size > 0 && !big.includes(file));
  const files = [...have, ...fits].slice(0, form.max_files);
  const names = (list: F[]) => list.map((file) => file.name);
  const parts: Name[] = [];
  if (big.length)
    parts.push(
      say(
        `Over ${form.max_file_mb} MB, not added: ${names(big).join(", ")}.`,
        `أكبر من ${form.max_file_mb} ميغابايت ولم يُضف: ${names(big).join("، ")}.`,
      ),
    );
  if (empty.length)
    parts.push(
      say(
        `Empty, not added: ${names(empty).join(", ")}.`,
        `فارغ ولم يُضف: ${names(empty).join("، ")}.`,
      ),
    );
  if (have.length + fits.length > files.length)
    parts.push(
      say(
        `A bid here holds ${form.max_files} files at most. The extra ones were not added.`,
        `الحد الأقصى للملفات في العرض هنا ${form.max_files}. لم تُضف الملفات الزائدة.`,
      ),
    );
  return {
    files,
    left: parts.length
      ? { en: parts.map((one) => one.en).join(" "), ar: parts.map((one) => one.ar).join(" ") }
      : null,
  };
}

/* ---------- refusals ---------- */

const FIELD_OF = new Map<string, BidField>(
  Object.entries({
    BID_TOO_LOW: "points",
    BID_TOO_HIGH: "points",
    POINTS_PRECISION: "points",
    POINTS_TOO_LARGE: "points",
    UNITS_TOO_FEW: "units",
    UNITS_TOO_MANY: "units",
    UNKNOWN_PART: "parts",
    DEADLINE_NOT_NEGOTIABLE: "deadline",
    DEADLINE_PAST: "deadline",
    DEADLINE_REASON_REQUIRED: "reason",
    TOO_MANY_FILES: "files",
    ATTACHMENT_TOO_LARGE: "files",
    EMPTY_ATTACHMENT: "files",
    FILE_UNREADABLE: "files",
  } as const),
);
const NAMED = new Map<string, BidField>(
  Object.entries({
    points: "points",
    units: "units",
    unit_points: "unit_points",
    parts: "parts",
    deadline: "deadline",
    proposed_deadline: "deadline",
    deadline_reason: "reason",
    proposal: "proposal",
    text: "proposal",
    link: "link",
    files: "files",
  } as const),
);
const LOST = new Set(["NETWORK", "NETWORK_ERROR", "NETWORK_TIMEOUT"]);
export type Refusal = { field: BidField | null; text: Name };
/** The box a refusal belongs beside. The price has another box in each kind of bid, and every part its own. */
function refusedField(
  code: string,
  details: Record<string, unknown>,
  terms: Terms,
): BidField | null {
  const field = FIELD_OF.get(code) ?? NAMED.get(String(details.field)) ?? null;
  const part = code !== "UNKNOWN_PART" && terms.parts.find((one) => one.id === details.part_id);
  if (part && field === "deadline") return `date:${part.id}`;
  if (part && (field === "points" || field === "parts")) return `part:${part.id}`;
  if (field === "points" && terms.kind === "bulk") return "unit_points";
  return field === "points" && details.field === "parts" ? "parts" : field;
}
/** Why a bid was not taken, and the field to go back to when one can fix it. */
export function refusal(error: unknown, terms: Terms): Refusal {
  const { code, details } = toHouseError(error);
  const field = refusedField(code, details, terms);
  if (LOST.has(code))
    return {
      field: null,
      text: say(
        "We could not confirm that your bid arrived. Everything you wrote is still here. Check your connection and send it again.",
        "تعذّر التأكد من وصول عرضك. كل ما كتبته ما زال هنا. يلزم التحقق من الاتصال ثم إعادة الإرسال.",
      ),
    };
  // The question about taking fewer has no box of its own: it appears with the fresh copy of the form.
  if (code === "FIELD_REQUIRED" && details.field !== "take_fewer") return { field, text: NEEDED };
  if (code === "POINTS_TOO_LARGE") return { field, text: TOO_LARGE };
  if (code === "ATTACHMENT_TOO_LARGE")
    return {
      field,
      text: say(
        `Each file can be up to ${terms.form.max_file_mb} MB. Remove the larger ones.`,
        `الحد الأقصى لكل ملف ${terms.form.max_file_mb} ميغابايت. يلزم حذف الأكبر منها.`,
      ),
    };
  // The dashboard has another meaning for this code, so the words are here.
  if (code === "BANNED")
    return {
      field: null,
      text: say(
        "You have reached the limit of strikes, so you cannot bid at the moment. What you wrote is kept.",
        "بلغت حد الإنذارات، فلا يمكنك التقديم حاليًا. ما كتبته محفوظ.",
      ),
    };
  if (code === "TOO_MANY_FILES")
    return {
      field,
      text: say(
        `A bid here holds ${terms.form.max_files} files at most.`,
        `الحد الأقصى للملفات في العرض هنا ${terms.form.max_files}.`,
      ),
    };
  if (code === "FIELD_HIDDEN" || code === "FIELD_REQUIRED" || code === "BID_KIND")
    return {
      field: null,
      text: say(
        "The house changed what a bid contains while you were writing. Check your bid and send it again.",
        "غيّرت الدار محتوى العرض أثناء الكتابة. يلزم مراجعة العرض ثم إعادة إرساله.",
      ),
    };
  return { field, text: explain(error) };
}
/** The reader may not open this auction, or it is no longer there. */
export const isGone = (error: unknown) =>
  ["AUCTION_NOT_FOUND", "TASK_NOT_FOUND", "NOT_FOUND"].includes(toHouseError(error).code);
