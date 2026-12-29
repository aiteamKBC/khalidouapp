/** A manager setting the whole list of helpers: what is typed, what is checked and what is sent.
 *  The server checks again; this only answers sooner. */
import type { SetSharesBody } from "./requests";
import { keptPercent, keptPoints, shareOf } from "./points.ts";
import type { MaybeHidden, Name, Person, ShareLine, Shares } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });

/** One helper being edited. */
export type ShareRow = { person: Person; percent: string; job: string };
export type ShareRules = { keep: number; most: number | null };

/** Only shares in force are filled in. Offers nobody has settled end with the change, so they are not put
 *  in force by accident. */
export const rowsFrom = (shares: Shares<MaybeHidden>): ShareRow[] =>
  shares.helpers.flatMap(({ person, now }) =>
    now ? [{ person, percent: String(now.percent), job: now.job ?? "" }] : [],
  );
/** Offers still waiting for the helper or for a manager. */
export const unsettled = (shares: Shares<MaybeHidden>): ShareLine<MaybeHidden>[] =>
  shares.helpers.filter(({ offer }) => offer?.state === "waiting" || offer?.state === "approval");

export function shareRules(settings: Record<string, unknown>): ShareRules {
  const keep = settings["helpers.keep_percent"],
    most = settings["helpers.max_people"];
  return {
    keep: typeof keep === "number" ? keep : 1,
    most: typeof most === "number" ? most : null,
  };
}

/** Null while what is typed is not a share. Arabic digits count too. */
export function percentOf(text: string): number | null {
  const plain = text
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/\s*[%٪]$/, "");
  const value = /^\d{1,3}$/.test(plain) ? Number(plain) : NaN;
  return value >= 1 && value <= 99 ? value : null;
}

/** The most this helper could have while the others keep what is typed for them. */
export function roomFor(rows: ShareRow[], index: number, { keep }: ShareRules): number {
  const others = rows.reduce(
    (sum, row, i) => sum + (i === index ? 0 : (percentOf(row.percent) ?? 0)),
    0,
  );
  return Math.max(0, Math.min(99, 100 - keep - others));
}

export type ShareErrors = {
  rows: Record<string, Name>;
  people?: Name;
  total?: Name;
  reason?: Name;
};
export function checkShares(
  rows: ShareRow[],
  before: ShareRow[],
  reason: string,
  rules: ShareRules,
  pending = 0,
): ShareErrors {
  const errors: ShareErrors = { rows: {} };
  for (const row of rows)
    if (percentOf(row.percent) === null)
      errors.rows[row.person.id] = say(
        "Enter a whole percent from 1 to 99.",
        "اكتب نسبة صحيحة من 1 إلى 99.",
      );
  if (rules.most !== null && rows.length > rules.most)
    errors.people = say(
      `This house allows ${rules.most} on one task. Remove someone.`,
      `الحد في هذه الدار ${rules.most} للمهمة الواحدة. أزل أحد المساعدين.`,
    );
  const most = 100 - rules.keep;
  const total = rows.reduce((sum, row) => sum + (percentOf(row.percent) ?? 0), 0);
  if (total > most)
    errors.total = say(
      `Helpers have ${total}% together. The most they can have is ${most}%, so lower a share.`,
      `مجموع حصص المساعدين ${total}% والحد الأقصى ${most}%. خفّض إحدى الحصص.`,
    );
  else if (!pending && !Object.keys(errors.rows).length && sameRows(rows, before))
    errors.total = say(
      "Nothing is different yet. Change a share, add someone or remove someone.",
      "لم يتغير شيء بعد. عدّل حصة أو أضف شخصًا أو أزل شخصًا.",
    );
  if (!reason.trim())
    errors.reason = say(
      "Write why the shares change. Everyone affected is told about the new shares.",
      "اكتب سبب تغيير الحصص. سيصل إشعار بالحصص الجديدة إلى كل من يتأثر بها.",
    );
  return errors;
}
export const hasErrors = (errors: ShareErrors): boolean =>
  Boolean(errors.people || errors.total || errors.reason || Object.keys(errors.rows).length);

const plain = (rows: ShareRow[]) =>
  rows
    .map((row) => [row.person.id, row.percent.trim(), row.job.trim()].join("\n"))
    .sort()
    .join("\n\n");
export const sameRows = (a: ShareRow[], b: ShareRow[]): boolean => plain(a) === plain(b);

/** The shares as they would be posted, exact to the cent. A row without a usable percent counts as nothing. */
export function sharesNow(shares: Shares<MaybeHidden>, rows: ShareRow[]): Shares<MaybeHidden> {
  const given = rows.map((row) => percentOf(row.percent) ?? 0);
  const kept = keptPoints(shares.total, given);
  return {
    ...shares,
    owner: shares.owner && {
      person: shares.owner.person,
      percent: Math.max(0, keptPercent(given)),
      points: kept === null ? null : Math.max(0, kept),
    },
    helpers: rows.map((row, i) => ({
      person: row.person,
      now: {
        id: row.person.id,
        percent: given[i]!,
        points: shareOf(shares.total, given[i]!),
        job: row.job.trim() || null,
        state: "accepted",
        reason: null,
      },
      offer: null,
    })),
  };
}

export const sharesBody = (rows: ShareRow[], reason: string): SetSharesBody => ({
  shares: rows.map((row) => ({
    employee_id: row.person.id,
    percent: percentOf(row.percent)!,
    job: row.job.trim() || null,
  })),
  reason: reason.trim(),
});
