/** Rules of the "Share this work" screen, and the words for a share. The server decides; these only say it
 *  early. The arithmetic itself is in points.ts and nowhere else. */
import { keptPercent, keptPoints, shareOf } from "./points.ts";
import type {
  MaybeHidden,
  Name,
  Person,
  ShareBoard,
  ShareLine,
  ShareOfferDraft,
  Shares,
  ShareState,
  ShareTerms,
} from "./types.ts";

const say = (en: string, ar: string): Name => ({ en, ar });

/** A share being prepared. Nobody but the winner sees it until it is sent. */
export type ShareEdit = { percent: number; job: string };
/** By employee id, in the order they were started. */
export type ShareEdits = Record<string, ShareEdit>;

const open = <P extends MaybeHidden>(line: ShareLine<P>) =>
  line.offer && line.offer.state !== "declined" ? line.offer : null;

/** For the employee's own screens: the server hides amounts from managers only, so theirs is always a number. */
export const known = (terms: ShareTerms<MaybeHidden>) => terms as ShareTerms;

/** What a pennon is drawn at: the share in force first, else the one offered. */
export const drawn = <P extends MaybeHidden>(line: ShareLine<P>) => line.now ?? line.offer!;
/** Nothing here waits for anyone. */
export const isSettled = (shares: Shares<MaybeHidden>) =>
  shares.helpers.every((line) => !line.offer);

/** What the owner keeps when every offer that still stands is accepted. A declined part is back with them. */
export function ownerKeeps(shares: Shares): { percent: number; points: number };
export function ownerKeeps(shares: Shares<MaybeHidden>): { percent: number; points: MaybeHidden };
export function ownerKeeps(shares: Shares<MaybeHidden>): { percent: number; points: MaybeHidden } {
  const parts = shares.helpers.flatMap((line) =>
    line.now || open(line) ? [drawn(line).percent] : [],
  );
  return { percent: keptPercent(parts), points: keptPoints(shares.total, parts) };
}

/** The room a person takes up: the larger of the share in force and the one offered or being prepared. */
function taken(line: ShareLine | undefined, edit: ShareEdit | undefined): number {
  return Math.max(
    line?.now?.percent ?? 0,
    edit ? edit.percent : line ? (open(line)?.percent ?? 0) : 0,
  );
}
const ids = (shares: Shares, edits: ShareEdits) => [
  ...new Set([...shares.helpers.map((line) => line.person.id), ...Object.keys(edits)]),
];
const lineOf = (shares: Shares, id: string) => shares.helpers.find((line) => line.person.id === id);

/** The most this person can be offered while the winner still keeps the house's least. */
export function mostFor(id: string, shares: Shares, edits: ShareEdits, keep: number): number {
  const others = ids(shares, edits)
    .filter((one) => one !== id)
    .reduce((sum, one) => sum + taken(lineOf(shares, one), edits[one]), 0);
  return Math.max(0, 100 - keep - others);
}
/** What a new helper could still be offered. */
export const roomLeft = (shares: Shares, edits: ShareEdits, keep: number) =>
  mostFor("", shares, edits, keep);
/** People who count towards the house's limit. Someone who declined and has no share does not. */
export const headcount = (shares: Shares, edits: ShareEdits) =>
  ids(shares, edits).filter(
    (id) =>
      edits[id] || lineOf(shares, id)?.now || (lineOf(shares, id) && open(lineOf(shares, id)!)),
  ).length;

/** A first suggestion: a fifth, or whatever is left. */
export const firstPercent = (room: number) => Math.max(1, Math.min(20, room));

/** The same as the share in force, so there is nothing to ask. */
export function isSame(line: ShareLine | undefined, edit: ShareEdit): boolean {
  return (
    Boolean(line?.now) &&
    line!.now!.percent === edit.percent &&
    (line!.now!.job ?? "") === edit.job.trim()
  );
}

/** The board with what is being prepared put in as if it were offered, for the pennons above the list. */
export function preview(board: ShareBoard, added: Person[], edits: ShareEdits): Shares {
  const { shares } = board;
  const draft = (id: string, edit: ShareEdit) => ({
    id: `draft-${id}`,
    percent: edit.percent,
    points: shareOf(shares.total, edit.percent),
    job: edit.job || null,
    state: "waiting" as const,
    reason: null,
  });
  const helpers = shares.helpers.map((line) => {
    const edit = edits[line.person.id];
    if (!edit) return line;
    return { ...line, offer: isSame(line, edit) ? null : draft(line.person.id, edit) };
  });
  for (const person of added) {
    const edit = edits[person.id];
    if (edit && !lineOf(shares, person.id))
      helpers.push({ person, now: null, offer: draft(person.id, edit) });
  }
  return { ...shares, helpers };
}

/** What is sent: only what changes something. */
export const offersFrom = (shares: Shares, edits: ShareEdits): ShareOfferDraft[] =>
  Object.entries(edits)
    .filter(([id, edit]) => !isSame(lineOf(shares, id), edit))
    .map(([id, edit]) => ({
      employee_id: id,
      percent: edit.percent,
      job: edit.job.trim() || null,
    }));

export const SHARE_STATES: Record<
  ShareState | "draft",
  { tone: "good" | "warn" | "bad" | "quiet"; name: Name }
> = {
  draft: { tone: "quiet", name: say("Not sent yet", "لم تُرسل بعد") },
  waiting: { tone: "warn", name: say("Waiting for an answer", "بانتظار الرد") },
  approval: { tone: "warn", name: say("Waiting for the manager", "بانتظار موافقة الإدارة") },
  accepted: { tone: "good", name: say("Accepted", "مقبولة") },
  declined: { tone: "bad", name: say("Declined", "مرفوضة") },
};

/** An exact figure as it is written everywhere: 16.5, never 17 and never 16.50. */
export const exact = (points: number) =>
  points.toLocaleString("en-GB", { maximumFractionDigits: 2 });
