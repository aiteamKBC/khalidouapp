/** Shares of the work, handing it in, accepting it and its tickets (contract-m3.md). Import these from `types.ts`. */
import type { FieldRule, HouseBadge, Name, Person } from "./types.ts";

/** `waiting`: the helper has not answered. `approval`: they accepted, the manager decides. */
export type ShareState = "waiting" | "approval" | "accepted" | "declined";
/** Null: hidden from a manager who may still bid on related work, never 0. An employee always gets the number. */
export type MaybeHidden = number | null;
export type ShareTerms<P extends MaybeHidden = number> = {
  id: string;
  percent: number;
  points: P;
  job: string | null;
  state: ShareState;
  reason: string | null;
};
/** One helper. `now` is the share in force, `offer` the one beside it that is not settled.
 *  At least one of the two is set. */
export type ShareLine<P extends MaybeHidden = number> = {
  person: Person;
  now: ShareTerms<P> | null;
  offer: ShareTerms<P> | null;
};
/** `points` everywhere is exact to the cent and is what would be posted without a bonus. */
export type Shares<P extends MaybeHidden = number> = {
  total: P;
  owner: { job?: string; person: Person; percent: number; points: P } | null;
  /** For a helper in a house that hides the others: only their own line, and `hidden` is true. */
  helpers: ShareLine<P>[];
  hidden: boolean;
};
/** The winner's screen. */
export type ShareBoard = {
  choice?: { version: string; confirmed: boolean; team: boolean };
  task: { id: string; title: string; deadline: string | null };
  house: HouseBadge;
  shares: Shares;
  rules: {
    max_people: number | null;
    keep_percent: number;
    must_accept: boolean;
    manager_approves: boolean;
  };
  /** Members of the house who can still be asked. */
  people: Person[];
  /** False once the work is handed in, or when the house does not allow helpers. */
  can_change: boolean;
};
export type ShareOfferDraft = { employee_id: string; percent: number; job: string | null };
export type Offer = {
  task: { id: string; title: string; deadline: string | null };
  house: HouseBadge;
  from: Person;
  /** The share being offered, or the last answer. */
  share: ShareTerms;
  /** In force while they decide about a changed share. */
  now: ShareTerms | null;
  shares: Shares;
  sent_at: string;
};
/** Offers waiting for an answer first, then those answered on work not finished yet. */
export type Offers = { waiting: number; items: Offer[] };

export type DeliveryFile = {
  id: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number;
};
export type Submission = {
  id: string;
  revision: number;
  by: Person;
  note: string | null;
  creativity: string | null;
  files: DeliveryFile[];
  submitted_at: string;
  state: "review" | "returned" | "accepted" | "ended";
};
export type Step = {
  /** Null before the first hand-in, when no step has been written yet. */
  id: string | null;
  /** Null on the last step: any manager of the house. After acceptance, whoever accepted. */
  person: Person | null;
  last: boolean;
  state: "accepted" | "skipped" | "now" | "next";
  decided_at: string | null;
};
export type TicketState = "open" | "fixed" | "closed";
export type Ticket = {
  id: string;
  number: number;
  title: string;
  state: TicketState;
  opened_by: Person;
  opened_at: string;
  messages: { id: string; author: Person; mine: boolean; body: string; created_at: string }[];
  can: { reply: boolean; mark_fixed: boolean; close: boolean; reopen: boolean };
};
/** What must be settled before the work can be handed in, most pressing first. */
export type WaitingFor = "blocked" | "dependencies" | "tickets" | "shares";
export type Creativity = "off" | "optional" | "required";
export type Payout = { person: Person; percent: number; points: MaybeHidden };
export type Posted = {
  total: MaybeHidden;
  bonus_percent: number;
  bonus_reason: string | null;
  creative: boolean;
  payouts: Payout[];
  posted_at: string;
};
export type Delivery = {
  /** `none`: not handed in yet. `returned`: tickets have to be fixed. */
  state: "none" | "review" | "returned" | "accepted";
  form: {
    documentation: FieldRule;
    creativity: Creativity;
    max_files: number;
    max_file_mb: number;
  };
  waiting_for: WaitingFor[];
  /** Newest first. */
  submissions: Submission[];
  /** Before the first hand-in: who will accept, all `next`. */
  chain: Step[];
  tickets: Ticket[];
  posted: Posted | null;
};
export type HandInDraft = { note: string | null; creativity: string | null };

export type ReviewItem = {
  task_id: string;
  title: string;
  house: HouseBadge;
  by: Person;
  points: MaybeHidden;
  revision: number;
  submitted_at: string;
  /** `returned`: the person is fixing tickets this reader opened. */
  state: "review" | "returned";
  open_tickets: number;
};
/** Work whose turn is this reader's, oldest first; `returned` work after it. */
export type ReviewQueue = { waiting: number; points_pending: MaybeHidden; items: ReviewItem[] };
export type ReviewDetail = ReviewItem & {
  awaiting_test?: boolean;
  test_result?: { reviewer: string; note: string };
  description: string | null;
  deadline: string | null;
  metrics: { id: string; name: Name; score: number }[];
  checklist: { title: string; completed: boolean }[];
  attachments: DeliveryFile[];
  submissions: Submission[];
  chain: Step[];
  tickets: Ticket[];
  shares: Shares<MaybeHidden>;
  /** Null when the house does not show it to acceptors. */
  time: { total_seconds: number; people: { person: Person; seconds: number }[] } | null;
  /** Null when hidden. The pictures themselves come from `reviewShots`. */
  screenshots: number | null;
  /** Set on the last step only. */
  bonus: { max_percent: number; reason_required: boolean } | null;
  creativity: Creativity;
  can: { accept: boolean; open_ticket: boolean };
};
export type ReviewShot = { id: string; person: Person; captured_at: string };
export type ReviewShots = { items: ReviewShot[]; next: string | null };
/** `step_id` is the `now` step of `chain`. */
export type AcceptDraft = {
  quality_stars?: number;
  submission_id: string;
  step_id: string;
  bonus_percent: number;
  bonus_reason: string | null;
  creative: boolean;
};
export type Accepted = { posted: Posted | null; next: Person | null };
export type TicketDraft = { submission_id: string; title: string; body: string };
export type TicketReplyDraft = { body: string | null; action: "fixed" | "close" | "reopen" | null };
/** The same calls for an employee acceptor (portal, tracker) and for a dashboard account. */
export type ReviewClient = {
  reviews(): Promise<ReviewQueue>;
  review(taskId: string): Promise<ReviewDetail>;
  acceptWork(taskId: string, body: AcceptDraft): Promise<Accepted>;
  openTicket(taskId: string, body: TicketDraft): Promise<ReviewDetail>;
  replyAsReviewer(taskId: string, ticketId: string, body: TicketReplyDraft): Promise<ReviewDetail>;
  reviewShots(taskId: string, before?: string): Promise<ReviewShots>;
  /** An object URL the caller releases with `URL.revokeObjectURL`. */
  reviewShot(taskId: string, shotId: string, size: "thumbnail" | "file"): Promise<string>;
  /** `submissionId` null: a file of the task itself. */
  openReviewFile(
    taskId: string,
    submissionId: string | null,
    fileId: string,
    fileName: string,
  ): Promise<void>;
};
