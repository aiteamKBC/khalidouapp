/** Handing in, checking and tickets: what a screen says and checks before it asks the server. */
import { addFiles } from "./auctions.ts";
import { explain, toHouseError } from "./errors.ts";
import { keptPercent, keptPoints, shareOf, withBonus } from "./points.ts";
import { exact } from "./helper-shares.ts";
import type {
  AcceptDraft,
  Delivery,
  HandInDraft,
  MaybeHidden,
  Name,
  Payout,
  Person,
  ReviewDetail,
  ReviewQueue,
  Shares,
  Step,
  Submission,
  Ticket,
  TicketState,
  WaitingFor,
} from "./types.ts";

const say = (en: string, ar: string): Name => ({ en, ar });

/* ---------- handing in ---------- */

export type HandIn = { note: string; creativity: string; files: File[] };
export const emptyHandIn = (): HandIn => ({ note: "", creativity: "", files: [] });
export type HandInField = "note" | "creativity" | "files";

export function handInProblems(
  draft: Omit<HandIn, "files"> & { files: { size: number }[] },
  form: Delivery["form"],
): Partial<Record<HandInField, Name>> {
  const problems: Partial<Record<HandInField, Name>> = {};
  if (form.documentation === "required" && !draft.note.trim() && !draft.files.length)
    problems.note = say(
      "Write what you did, or attach a file. This house asks for one of them.",
      "المطلوب كتابة ما أُنجز أو إرفاق ملف. هذه الدار تطلب أحدهما.",
    );
  if (form.creativity === "required" && !draft.creativity.trim())
    problems.creativity = say(
      "Write what is creative in this work. This house asks for it.",
      "المطلوب توضيح الجانب الإبداعي في العمل. هذه الدار تطلبه.",
    );
  if (
    draft.files.length > form.max_files ||
    draft.files.some((file) => file.size > form.max_file_mb * 1024 * 1024)
  )
    problems.files = say(
      `Up to ${form.max_files} files, ${form.max_file_mb} MB each. Remove the extra ones.`,
      `الحد ${form.max_files} ملفات، ${form.max_file_mb} ميغابايت لكل ملف. يلزم حذف الزائد.`,
    );
  return problems;
}
export const handInBody = (draft: HandIn, form: Delivery["form"]): HandInDraft => ({
  note: form.documentation === "off" ? null : draft.note.trim() || null,
  creativity: form.creativity === "off" ? null : draft.creativity.trim() || null,
});

/** Adds chosen files inside the house's limits, and says which were left out and why. */
export function addDelivered<F extends { name: string; size: number }>(
  have: F[],
  chosen: F[],
  form: Pick<Delivery["form"], "max_files" | "max_file_mb">,
): { files: F[]; left: Name | null } {
  // Size and emptiness are judged as for a bid; only the sentence about the number differs.
  const { files: fits, left } = addFiles<F>([], chosen, {
    max_files: Infinity,
    max_file_mb: form.max_file_mb,
  });
  const files = [...have, ...fits].slice(0, form.max_files);
  const extra =
    have.length + fits.length > files.length
      ? say(
          `A delivery here holds ${form.max_files} files at most. The extra ones were not added.`,
          `الحد الأقصى للملفات في التسليم هنا ${form.max_files}. لم تُضف الملفات الزائدة.`,
        )
      : null;
  const parts = [left, extra].filter((one) => one !== null);
  return {
    files,
    left: parts.length
      ? { en: parts.map((one) => one.en).join(" "), ar: parts.map((one) => one.ar).join(" ") }
      : null,
  };
}

export const WAITING: Record<WaitingFor, Name> = {
  blocked: say("The task is blocked.", "المهمة متوقفة."),
  dependencies: say("Other tasks have to finish first.", "يجب أن تكتمل مهام أخرى أولًا."),
  tickets: say(
    "Some tickets are still open. Fix each one and mark it fixed.",
    "ما زالت هناك تذاكر مفتوحة. أصلح كل واحدة وحدّدها كمُصلَحة.",
  ),
  shares: say(
    "A share is still waiting. It has to be accepted or taken back.",
    "ما زالت حصة بلا حسم. يجب قبولها أو سحبها.",
  ),
};

/* ---------- tickets and the chain ---------- */

export const TICKET_STATES: Record<TicketState, { tone: "warn" | "info" | "good"; name: Name }> = {
  open: { tone: "warn", name: say("Open", "مفتوحة") },
  fixed: { tone: "info", name: say("Marked fixed", "حُدّدت كمُصلَحة") },
  closed: { tone: "good", name: say("Closed", "مغلقة") },
};
export const STEP_STATES: Record<Step["state"], Name> = {
  accepted: say("Accepted", "قَبِل العمل"),
  skipped: say("Passed over", "جرى تخطيه"),
  now: say("Checking now", "المراجعة الآن"),
  next: say("Next", "التالي"),
};
export const unclosed = (tickets: Ticket[]) => tickets.filter((one) => one.state !== "closed");
/** Tickets that stop this acceptance: the last step needs every one closed, a named one only its own. */
export const blocking = (tickets: Ticket[], last: boolean) =>
  unclosed(tickets).filter((one) => last || one.can.close);
/** What still needs someone comes first; inside each group the newest first. */
export const ticketOrder = (tickets: Ticket[]) => {
  const rank: Record<TicketState, number> = { open: 0, fixed: 1, closed: 2 };
  return [...tickets].sort((a, b) => rank[a.state] - rank[b.state] || b.number - a.number);
};

/** The delivery on the reader's screen: the one an acceptance names. */
export const liveSubmission = (submissions: Submission[]) =>
  submissions.find((one) => one.state === "review" || one.state === "returned") ??
  submissions[0] ??
  null;

/* ---------- accepting ---------- */

/** Who receives what if it is accepted with this bonus. Only shares in force count. */
export function payouts(
  shares: Shares<MaybeHidden>,
  by: Person,
  agreed: MaybeHidden,
  bonusPercent: number,
): { total: MaybeHidden; people: Payout[] } {
  const total = withBonus(agreed, bonusPercent);
  const helpers = shares.helpers.flatMap((line) =>
    line.now
      ? [
          {
            person: line.person,
            percent: line.now.percent,
            points: shareOf(total, line.now.percent),
          },
        ]
      : [],
  );
  const parts = helpers.map((one) => one.percent);
  return {
    total,
    people: [
      {
        person: shares.owner?.person ?? by,
        percent: keptPercent(parts),
        points: keptPoints(total, parts),
      },
      ...helpers,
    ],
  };
}

export type Verdict = { quality?: number; bonus: number; why: string; creative: boolean };
export const emptyVerdict = (): Verdict => ({ bonus: 0, why: "", creative: false });
export type VerdictField = "why" | "creative";
export function verdictProblems(
  verdict: Verdict,
  detail: Pick<ReviewDetail, "bonus" | "creativity">,
  last: boolean,
): Partial<Record<VerdictField, Name>> {
  const problems: Partial<Record<VerdictField, Name>> = {};
  if (!last) return problems;
  if (detail.bonus?.reason_required && verdict.bonus > 0 && !verdict.why.trim())
    problems.why = say(
      "Write why this work earned a bonus.",
      "المطلوب كتابة سبب استحقاق المكافأة.",
    );
  if (detail.creativity === "required" && !verdict.creative)
    problems.creative = say(
      "This house accepts only creative work. Confirm it, or open a ticket and say what is missing.",
      "لا تقبل هذه الدار إلا العمل الإبداعي. يلزم تأكيد ذلك، أو فتح تذكرة توضح ما ينقص.",
    );
  return problems;
}
export const acceptBody = (
  verdict: Verdict,
  submissionId: string,
  step: Step & { id: string },
  detail: Pick<ReviewDetail, "bonus" | "creativity">,
): AcceptDraft => {
  const { last } = step;
  const bonus = last && detail.bonus ? verdict.bonus : 0;
  return {
    submission_id: submissionId,
    step_id: step.id,
    ...(last && verdict.quality ? { quality_stars: verdict.quality } : {}),
    bonus_percent: bonus,
    bonus_reason: bonus > 0 ? verdict.why.trim() || null : null,
    creative: last && detail.creativity !== "off" && verdict.creative,
  };
};

/** Work that waits for the reader first, oldest first; work that is being fixed after it. */
export const queueOrder = (queue: ReviewQueue) =>
  [...queue.items].sort(
    (a, b) =>
      Number(a.state === "returned") - Number(b.state === "returned") ||
      Date.parse(a.submitted_at) - Date.parse(b.submitted_at),
  );

/* ---------- refusals ---------- */

/** Said when a quiet refresh brought another delivery than the one on the screen. */
export const HANDED_IN_AGAIN = say(
  "The work was handed in again while you were reading. You are now looking at the new delivery.",
  "أُعيد تسليم العمل أثناء قراءتك. المعروض الآن هو التسليم الجديد.",
);

const SAY: Record<string, Name> = {
  DELIVERY_CHANGED: say(
    "This work changed while you were reading, so nothing was sent. You now see it as it is. Check it, then try again.",
    "تغيّر هذا العمل أثناء قراءتك، ولم يُرسل شيء. المعروض الآن هو وضعه الحالي. راجعه ثم حاول مرة أخرى.",
  ),
  TICKETS_OPEN: say(
    "A ticket is still open, so nothing was changed. The tickets below are up to date.",
    "ما زالت هناك تذكرة لم تُغلق، ولم يتغير شيء. التذاكر أدناه محدّثة.",
  ),
  REVIEW_NOT_FOUND: say(
    "This work no longer waits for you. It was accepted, passed on, or taken back.",
    "لم يعد هذا العمل بانتظارك. ربما قُبل أو انتقل إلى شخص آخر أو أُعيد.",
  ),
  POINTS_POSTED: say(
    "The points for this work were already posted. Nothing was posted twice.",
    "أُضيفت نقاط هذا العمل من قبل، ولم تُضف مرتين.",
  ),
  OWN_WORK: say(
    "You did part of this work, so someone else has to check it.",
    "شاركت في تنفيذ هذا العمل، لذلك يراجعه شخص آخر.",
  ),
  NOT_LAST_STEP: say(
    "A bonus is given only at the last step. The work was not passed on. Try again.",
    "تُمنح المكافأة في الخطوة الأخيرة فقط، ولم ينتقل العمل. حاول مرة أخرى.",
  ),
  BONUS_REASON_REQUIRED: say(
    "Write why this work earned a bonus.",
    "المطلوب كتابة سبب استحقاق المكافأة.",
  ),
  CREATIVITY_REQUIRED: say(
    "This house accepts only creative work. Confirm it, or open a ticket and say what is missing.",
    "لا تقبل هذه الدار إلا العمل الإبداعي. يلزم تأكيد ذلك، أو فتح تذكرة توضح ما ينقص.",
  ),
  TICKETS_OFF: say("This house does not use tickets.", "لا تستخدم هذه الدار التذاكر."),
  TICKET_CLOSED: say(
    "This ticket is closed, so it takes no more replies.",
    "هذه التذكرة مغلقة ولا تقبل ردودًا جديدة.",
  ),
  TICKET_NOT_FOUND: say("This ticket is no longer here.", "لم تعد هذه التذكرة موجودة."),
  NOT_YOUR_TICKET: say(
    "Only the person who opened this ticket can close it or open it again.",
    "لا يغلق هذه التذكرة أو يعيد فتحها إلا من فتحها.",
  ),
  SHARES_NOT_SETTLED: say(
    "One share is still waiting. Settle it, then hand in the work.",
    "ما زالت حصة بلا حسم. احسمها ثم سلّم العمل.",
  ),
  OFFER_CHANGED: say(
    "This offer changed while you were reading. Check the figures now, then answer.",
    "تغيّر هذا العرض أثناء قراءتك. راجع الأرقام الحالية ثم أجب.",
  ),
  SHARE_SAME: say(
    "This is the share they already have. Change the percentage or what they will do.",
    "هذه هي الحصة الحالية نفسها. غيّر النسبة أو العمل المطلوب.",
  ),
  SHARE_PERCENT: say("A share is at least 1%.", "أقل حصة 1%."),
  SHARE_NOT_FOUND: say(
    "This offer was already answered or taken back. The list is up to date now.",
    "سبق الرد على هذا العرض أو سحبه. القائمة الآن محدّثة.",
  ),
  NOT_IN_HOUSE: say(
    "One of these people is no longer in this house. Remove them and choose someone else.",
    "أحد المختارين لم يعد في هذه الدار. أزله واختر شخصًا آخر.",
  ),
};

/** `form` gives the house's own limits for delivered files. */
export function explainWork(error: unknown, form?: Delivery["form"]): Name {
  const { code, details } = toHouseError(error);
  const most = Number(details.most ?? NaN),
    limit = Number(details.limit ?? NaN);
  if (code === "SHARES_TOO_LARGE")
    return Number.isFinite(most)
      ? say(
          `That is too much together. The most you can share is ${most}%.`,
          `المجموع أكبر من المسموح. أقصى ما يمكن مشاركته ${most}%.`,
        )
      : say(
          "That is too much together. Lower a share.",
          "المجموع أكبر من المسموح. خفّض إحدى الحصص.",
        );
  if (code === "TOO_MANY_HELPERS")
    return Number.isFinite(limit)
      ? say(
          `This house allows ${limit} ${limit === 1 ? "helper" : "helpers"} on a task.`,
          `الحد الأقصى للمساعدين في المهمة هنا: ${limit}.`,
        )
      : say(
          "This task already has as many helpers as the house allows.",
          "وصلت المهمة إلى الحد الأقصى للمساعدين.",
        );
  if (code === "BONUS_TOO_LARGE")
    return Number.isFinite(most)
      ? say(`The largest bonus here is ${most}%.`, `أكبر مكافأة هنا ${most}%.`)
      : say("This house allows a smaller bonus.", "تسمح هذه الدار بمكافأة أصغر.");
  if (form && code === "ATTACHMENT_TOO_LARGE")
    return say(
      `Each file can be up to ${form.max_file_mb} MB. Remove the larger ones.`,
      `الحد الأقصى لكل ملف ${form.max_file_mb} ميغابايت. يلزم حذف الأكبر منها.`,
    );
  if (form && code === "TOO_MANY_FILES")
    return say(`Attach ${form.max_files} files at most.`, `الحد الأقصى للملفات ${form.max_files}.`);
  if (form && code === "FIELD_REQUIRED")
    return say(
      "This house asks for more with every delivery. Check the fields below.",
      "تطلب هذه الدار بيانات إضافية مع كل تسليم. راجع الحقول أدناه.",
    );
  if (code === "FIELD_HIDDEN")
    return say(
      "The house changed what a delivery contains while you were writing. Check the form and try again.",
      "غيّرت الدار محتوى التسليم أثناء الكتابة. راجع النموذج ثم حاول مرة أخرى.",
    );
  return SAY[code] ?? explain(error);
}

/* ---------- sentences ---------- */

const list = (names: string[], comma: string, and: string) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(comma)}${and}${names.at(-1)}`;
/** "38.5 points to Nour and 16.5 to Tarek", always the exact figures. */
export const postedLine = (people: Payout[]): Name => {
  const lines = people.map((one) =>
    one.points === null ? one.person.name : `${one.person.name} ${exact(one.points)}`,
  );
  return say(
    `Points added: ${list(lines, ", ", " and ")}.`,
    `أُضيفت النقاط: ${list(lines, "، ", "، ")}.`,
  );
};
