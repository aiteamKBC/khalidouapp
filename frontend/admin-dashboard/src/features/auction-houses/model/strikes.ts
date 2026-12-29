/** Giving a strike, cancelling one and lifting a ban: what will happen, and what is sent. The limit is the
 *  company's own and always comes from the server. */
import type { CancelStrikeBody, FailTaskBody, GiveStrikeBody } from "./requests";
import type { HouseBadge, Name, PersonStrikes, StrikeBoard, StrikePeople } from "./types";

const say = (en: string, ar: string): Name => ({ en, ar });
export const MOST_LETTERS = 2000;

/** What one more strike does. A limit that was lowered later may already lie behind the count. */
export const strikeAfter = (count: number, banAt: number): { next: number; bans: boolean } => ({
  next: count + 1,
  bans: count + 1 >= banAt,
});

/** The sentence beside the seal, before anything is given. */
export function effectOf(name: string, count: number, banAt: number): Name {
  const { next, bans } = strikeAfter(count, banAt);
  const place =
    next > banAt
      ? say(
          `This is strike ${next}, and the limit is ${banAt}.`,
          `هذا الإنذار رقم ${next}، والحد ${banAt}.`,
        )
      : say(`This is strike ${next} of ${banAt}.`, `هذا الإنذار ${next} من ${banAt}.`);
  if (bans)
    return say(
      `${place.en} ${name} will be banned from bidding in every house until an admin lifts the ban. Work already held continues.`,
      `${place.ar} سيُحظر ${name} من التقديم في كل الدور حتى يرفع أحد المسؤولين الحظر. يستمر العمل الذي لديه.`,
    );
  const left = banAt - next;
  return left === 1
    ? say(
        `${place.en} ${name} can still bid. One more bans them from bidding in every house.`,
        `${place.ar} ما زال بإمكان ${name} التقديم. إنذار واحد آخر يمنعه من التقديم في كل الدور.`,
      )
    : say(
        `${place.en} ${name} can still bid. At ${banAt} bidding stops in every house.`,
        `${place.ar} ما زال بإمكان ${name} التقديم. عند ${banAt} يتوقف التقديم في كل الدور.`,
      );
}

/** The house a new strike starts from: where the last one was given, or the only one there is. */
export function firstHouse(giveIn: HouseBadge[], own?: PersonStrikes): string | null {
  const last = own?.strikes.find((one) => giveIn.some((house) => house.id === one.house?.id))?.house
    ?.id;
  return last ?? (giveIn.length === 1 ? giveIn[0]!.id : null);
}

/** How many strikes someone has, from the freshest list that names them. `known`: the server's own answer to a try. */
export function countOf(
  who: string,
  {
    known,
    people,
    board,
    returned,
  }: {
    known?: { id: string; count: number } | null;
    people?: StrikePeople;
    board?: StrikeBoard;
    returned?: number | null;
  },
): number {
  if (known?.id === who) return known.count;
  return (
    people?.find((one) => one.person.id === who)?.count ??
    [...(board?.banned ?? []), ...(board?.marked ?? [])].find((one) => one.person.id === who)
      ?.count ??
    returned ??
    0
  );
}

/** What is wrong with a written reason. Null when it is fine. */
export function reasonProblem(text: string, required: boolean): Name | null {
  if (required && !text.trim()) return say("Write the reason.", "اكتب السبب.");
  return text.trim().length > MOST_LETTERS
    ? say("Keep the reason under 2,000 letters.", "اجعل السبب أقل من 2000 حرف.")
    : null;
}

export type GiveErrors = { house?: Name; person?: Name; reason?: Name };
/** `away`: the chosen person takes no part in the chosen house. */
export function checkGive(
  input: { house: string | null; person: string | null; away: boolean; reason: string },
  reasonRequired: boolean,
): GiveErrors {
  const errors: GiveErrors = {};
  if (!input.house) errors.house = say("Choose the house this is about.", "اختر الدار المعنية.");
  else if (input.away)
    errors.house = say(
      "This person does not take part in this house. Choose another one.",
      "لا يشارك هذا الشخص في هذه الدار. اختر دارًا أخرى.",
    );
  if (!input.person) errors.person = say("Choose who gets the strike.", "اختر من يأخذ الإنذار.");
  const reason = reasonProblem(input.reason, reasonRequired);
  if (reason) errors.reason = reason;
  return errors;
}
export const giveBody = (input: {
  person: string;
  house: string;
  task?: string;
  reason: string;
  seen: number;
}): GiveStrikeBody => ({
  employee_id: input.person,
  house_id: input.house,
  ...(input.task ? { task_id: input.task } : {}),
  reason: input.reason.trim() || null,
  seen: input.seen,
});
export const cancelBody = (reason: string): CancelStrikeBody => ({ reason: reason.trim() });
export const failBody = (reason: string): FailTaskBody => ({ reason: reason.trim() || null });
