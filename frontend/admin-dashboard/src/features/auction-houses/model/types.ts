/** Response shapes for auction houses, M1 to M4. The same file serves the dashboard, the portal and the
 *  desktop app, and mirrors specs/023-auction-houses/contract-m1.md, contract-m2.md, contract-m3.md
 *  and contract-m4.md. */
export type Lang = "en" | "ar";
export type Name = { en: string; ar: string };
export type Meaning = "auction" | "held" | "working" | "submitted" | "review" | "done";
export type Level = "company" | "house" | "task";

export type ColorId =
  | "violet" | "magenta" | "green" | "amber" | "blue" | "crimson" | "plum" | "graphite";
export type ShapeId =
  | "chevron" | "bend" | "pale" | "fess" | "lozenge" | "saltire" | "cross" | "chief" | "pile" | "roundel";
export type Arms = { color: ColorId; shape: ShapeId };
export type Team = { id: string; name: string; arms: Arms; member_count: number };
/** `kind` is "admin" for a dashboard account and "employee" for a tracked person. */
export type Person = {
  id: string;
  kind: "employee" | "admin";
  name: string;
  avatar_url: string | null;
  /** First active team by name, for the colour behind the initials. */
  team_id: string | null;
  arms: Arms | null;
};

/** Enough to draw a crest and a name anywhere. `teams` is empty when `everyone` is true. */
export type HouseBadge = { id: string; name: Name; everyone: boolean; teams: Team[] };
export type Column = { id: string; name: Name; meaning: Meaning };
export type Priority = "low" | "medium" | "high" | "urgent";

/** A board card's auction, for managers. Null when no round is open or waiting for a decision. */
export type CardAuction = { state: "open" | "closed"; opens_at: string; closes_at: string;
  /** Null for a manager who bid or may still bid, when the house hides the count. */
  bid_count: number | null };

/** `bulk`: many of the same. `split`: parts. `single`: everything else, also one person's piece. */
export type Kind = "single" | "bulk" | "split";
/** On a card that is bulk, split, or a piece of either; an ordinary task has none. */
export type CardLot = {
  kind: Kind;
  /** On offer in a bulk task, or this person's quantity. */
  units: number | null;
  unit: Name | null;
  /** A bulk or split task: units or parts nobody has yet. Managers only. */
  left: number | null;
  /** How many parts a split task has. */
  parts: number | null;
  /** The task this was cut from. `n` of `of` for a part, `units` in total for a quantity.
   *  `task_id` is null for employees, who cannot open that task. */
  from: { task_id: string | null; title: string; n: number | null; of: number | null; units: number | null } | null;
};
/** A part as the people doing the work read it. */
export type LotPart = { id: string; n: number; title: string; description: string | null; deadline: string | null };
/** A part with its range, for bidders and managers. */
export type OpenPart = LotPart & { min_points: number | null; max_points: number | null };

export type Card = {
  id: string;
  house_id: string;
  title: string;
  meaning: Meaning;
  column_id: string;
  position: number;
  priority: Priority | null;
  labels: string[];
  blocked: boolean;
  deadline: string | null; // yyyy-mm-dd
  /** Agreed for the whole task. */
  points: number | null;
  /** The reader's own work: whether they hold it or help, and exactly what they would receive now.
   *  Null for managers. */
  mine: { role: "holder" | "helper"; percent: number; points: number } | null;
  /** Managers and the holder: how many people have a share in force beside the holder. */
  helpers: number;
  /** Tickets not closed yet. */
  open_tickets: number;
  checklist: { done: number; total: number };
  holder: Person | null;
  /** This viewer may drag it between "held" and "working" columns. */
  can_move: boolean;
  /** Always null in an employee's own work. */
  auction: CardAuction | null;
  lot: CardLot | null;
  /** The version of a routine this task is, or was cut from. */
  routine: RoutineRef | null;
  /** Managers: the last person did not finish it and nobody has it now. */
  came_back: boolean;
  /** A manager who may still bid on related work: `points` is null until they bid or give up bidding. */
  points_hidden: boolean;
};

export type Can = {
  move: boolean;
  tick_checklist: boolean;
  edit_checklist: boolean;
  block: boolean;
  comment: boolean;
  attach: boolean;
  track: boolean;
  /** The holder only, both. `hand_in` is true also while something still has to be settled first;
   *  `delivery.waiting_for` says what. */
  hand_in: boolean;
  share: boolean;
  /** Managers and admins only, from here on. Setting shares needs a reason. */
  edit_shares: boolean;
  /** Pass over the named person whose turn it is. */
  skip_step: boolean;
  edit: boolean;
  /** The deadline, the metrics and the task's own rules, the acceptance steps among them. False with `edit` true:
   *  the reader holds the task or has a share in it, so another manager does it (the words of `OWN_WORK`). */
  edit_terms: boolean;
  assign: boolean;
  archive: boolean;
  /** Publish it for bids: nobody holds it and no round is live. */
  publish: boolean;
  /** A round is live: read the bids, close, add time, cancel, choose the winner. */
  run_auction: boolean;
  /** Bulk or split, no round is live and something is left: decide about the rest. */
  rest: boolean;
  /** Not a piece, not in a routine yet, and the house uses routines. */
  make_routine: boolean;
  /** Someone holds it, it is not finished, and it is not the reader's own work. */
  take_back: boolean;
  /** The reader may give the person who holds it, or had it last, a strike. */
  strike: boolean;
};
export type TaskDetail = Card & {
  returned: Returned | null;
  /** Managers: what archiving also closes. Null when nothing. The server then asks for `confirm_closes`. */
  archive_closes: { units: number | null; parts: number; waiting: { id: string; title: string }[] } | null;
  house: HouseBadge;
  columns: Column[];
  description: string | null;
  start_date: string | null;
  estimated_minutes: number | null;
  blocked_reason: string | null;
  tracked_seconds: number;
  metrics: { id: string; name: Name; score: number }[];
  checklist_items: { id: string; title: string; completed: boolean; position: number; can_change: boolean }[];
  comments: { id: string; body: string; author: Person | null; created_at: string }[];
  attachments: { id: string; file_name: string; content_type: string | null; size_bytes: number; created_at: string }[];
  /** Employees see only the title and whether it is finished, never who holds it. */
  dependencies: { id: string; task_id: string; title: string; done: boolean }[];
  /** `text` is ready to read; managers get every entry, employees only their own task's plain events. */
  activity: { id: string; action: string; actor: string | null; created_at: string; details: Record<string, unknown> }[];
  shares: Shares<MaybeHidden>;
  delivery: Delivery;
  /** The parts of a split task, also for the person who won it whole. */
  parts: LotPart[];
  can: Can;
};

/* ---------- shares, delivery, acceptance, tickets (M3) ---------- */
/** `waiting`: the helper has not answered. `approval`: they accepted, the manager decides. */
export type ShareState = "waiting" | "approval" | "accepted" | "declined";
/** Null: hidden from a manager who may still bid on related work, never 0. An employee always gets the number. */
export type MaybeHidden = number | null;
export type ShareTerms<P extends MaybeHidden = number> = { id: string; percent: number; points: P; job: string | null; state: ShareState; reason: string | null };
/** One helper. `now` is the share in force, `offer` the one beside it that is not settled.
 *  At least one of the two is set. */
export type ShareLine<P extends MaybeHidden = number> = { person: Person; now: ShareTerms<P> | null; offer: ShareTerms<P> | null };
/** `points` everywhere is exact to the cent and is what would be posted without a bonus. */
export type Shares<P extends MaybeHidden = number> = {
  total: P;
  owner: { person: Person; percent: number; points: P } | null;
  /** For a helper in a house that hides the others: only their own line, and `hidden` is true. */
  helpers: ShareLine<P>[];
  hidden: boolean;
};
/** The winner's screen. */
export type ShareBoard = {
  task: { id: string; title: string; deadline: string | null };
  house: HouseBadge;
  shares: Shares;
  rules: { max_people: number | null; keep_percent: number; must_accept: boolean; manager_approves: boolean };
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

export type DeliveryFile = { id: string; file_name: string; content_type: string | null; size_bytes: number };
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
export type Posted = { total: MaybeHidden; bonus_percent: number; bonus_reason: string | null; creative: boolean; payouts: Payout[]; posted_at: string };
export type Delivery = {
  /** `none`: not handed in yet. `returned`: tickets have to be fixed. */
  state: "none" | "review" | "returned" | "accepted";
  form: { documentation: FieldRule; creativity: Creativity; max_files: number; max_file_mb: number };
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
export type AcceptDraft = { submission_id: string; step_id: string; bonus_percent: number; bonus_reason: string | null; creative: boolean };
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
  openReviewFile(taskId: string, submissionId: string | null, fileId: string, fileName: string): Promise<void>;
};
/** The one balance and where it comes from. Posted house points only. */
export type MyPoints = {
  balance: number; pending: number; houses: { house: HouseBadge; points: number; pending: number }[];
  month: Period; this_month: number; last_month: number | null; best: { month: Period; points: number } | null;
};
/** The tracker's own list; the portal has its bell. */
export type HouseNotice = {
  /** `task_id` is null for a strike without a task, a ban and a lifted ban: open by `type`. */
  id: string; task_id: string | null; type: string; title: string; message: string;
  title_ar: string | null; message_ar: string | null; created_at: string; read: boolean;
};
export type HouseNotices = { unread_count: number; items: HouseNotice[]; next: string | null };
/** Everything an employee screen needs from its host. The portal and the desktop app each supply one;
 *  the screens never know which. A rejected promise carries the server's `code` and a message to show. */
export class HouseError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
export type SharedTaskCalls = {
  task(id: string): Promise<TaskDetail>;
  addItem(id: string, title: string): Promise<TaskDetail>;
  changeItem(id: string, itemId: string, change: { title?: string; completed?: boolean; position?: number }): Promise<TaskDetail>;
  removeItem(id: string, itemId: string): Promise<TaskDetail>;
  comment(id: string, body: string): Promise<TaskDetail>;
  attach(id: string, file: File): Promise<TaskDetail>;
  /** Saves or opens the file, whichever the host does. */
  openFile(id: string, attachmentId: string, fileName: string): Promise<void>;
  block(id: string, reason: string): Promise<TaskDetail>;
  unblock(id: string, note?: string): Promise<TaskDetail>;
};
/** One price: `points` (single or whole task), `units` with `unit_points`, or `parts`. The rest null. */
export type BidDraft = {
  points: number | null;
  units: number | null;
  unit_points: number | null;
  /** Null when the house does not ask. */
  take_fewer: boolean | null;
  parts: { part_id: string; points: number; proposed_deadline: string | null }[] | null;
  proposed_deadline: string | null;
  deadline_reason: string | null;
  proposal: string | null;
  link: string | null;
};
export type EmployeeClient = SharedTaskCalls & ReviewClient & {
  /** What this person may open, and their own strikes. */
  status(): Promise<EmployeeStatus>;
  auctions(): Promise<Auctions>;
  auction(taskId: string): Promise<AuctionDetail>;
  /** Final once sent. The files travel with the bid, so a bid is never half sent. */
  sendBid(taskId: string, bid: BidDraft, files: File[]): Promise<AuctionDetail>;
  withdrawBid(taskId: string): Promise<AuctionDetail>;
  /** A file on the task, for someone who may bid on it. */
  openAuctionFile(taskId: string, attachmentId: string, fileName: string): Promise<void>;
  /** A file of the reader's own bid. */
  openBidFile(taskId: string, fileId: string, fileName: string): Promise<void>;
  shareBoard(taskId: string): Promise<ShareBoard>;
  offerShares(taskId: string, offers: ShareOfferDraft[]): Promise<ShareBoard>;
  /** Take back an offer, or drop a declined one. A share in force stays. */
  dropOffer(taskId: string, employeeId: string): Promise<ShareBoard>;
  offers(): Promise<Offers>;
  acceptShare(taskId: string, share: { share_id: string; points: number }): Promise<Offers>;
  declineShare(taskId: string, share: { share_id: string; reason: string | null }): Promise<Offers>;
  handIn(taskId: string, body: HandInDraft, files: File[]): Promise<TaskDetail>;
  openDeliveryFile(taskId: string, submissionId: string, fileId: string, fileName: string): Promise<void>;
  replyToTicket(taskId: string, ticketId: string, body: TicketReplyDraft): Promise<TaskDetail>;
  points(): Promise<MyPoints>;
  pointHistory(before?: string): Promise<PointHistory>;
  leaderboard(period: Period | "all" | null, houseId: string | null): Promise<Leaderboard>;
  /** Own numbers only, unless the house shows statistics to everyone: `everyone` then asks for all rows. */
  statistics(period: Period | "all" | null, houseId: string | null, everyone: boolean): Promise<Statistics>;
  personStatistics(personId: string, period: Period | "all" | null, houseId: string | null): Promise<PersonStatistics>;
  /** Marks this person's notices about the task as read. Failing is harmless and is not shown. */
  seen(taskId: string): Promise<void>;
  /** Only the tracker has these two. */
  notices?(before?: string): Promise<HouseNotices>;
  noticesSeen?(what: { notice_id: string } | { all: true }): Promise<void>;
  /** Which screen shows this task to this person now. A notification may be older than the answer. */
  place(taskId: string): Promise<Place>;
  work(houseId?: string): Promise<MyWork>;
  move(id: string, columnId: string): Promise<TaskDetail>;
  /** Portal: leaves a request for the tracker. Desktop: switches the running session. */
  setFocus(taskId: string | null): Promise<void>;
};

/* ---------- employee surfaces ---------- */
export type EmployeeStatus = {
  enabled: boolean;
  house_count: number;
  work_count: number;
  /** Open for this person and not yet bid on. */
  auction_count: number;
  /** Shares offered and not answered. */
  offer_count: number;
  /** Work whose acceptance is this person's turn. */
  review_count: number;
  /** Which of these pages this person may open. `statistics_all`: everyone's, not only their own. */
  leaderboard: boolean; statistics: boolean; statistics_all: boolean;
  /** Null without a strike and without a ban. */
  standing: Standing | null;
};
export type Place = { view: "work" | "auction" | "offer" | "review" | "points" | null };
export type BidState = "sent" | "withdrawn" | "won" | "lost";
/** One auction as the people who may bid see it. Nothing here comes from another person's bid
 *  except the number of bidders. */
export type AuctionLot = {
  routine: RoutineRef | null;
  task_id: string;
  house: HouseBadge;
  title: string;
  priority: Priority | null;
  labels: string[];
  state: "open" | "closed" | "awarded" | "cancelled";
  opens_at: string;
  closes_at: string;
  /** Hours before closing at which the clock lights up. */
  closing_soon_hours: number;
  kind: Kind;
  /** Bulk only: how many are on offer, and the least and most one person may take. */
  units: number | null;
  unit: Name | null;
  least_units: number | null;
  most_units: number | null;
  /** Split only. */
  part_count: number | null;
  /** For one unit in a bulk task; the sum of the parts in a split one. */
  min_points: number | null;
  max_points: number | null;
  deadline: string | null;
  negotiable: boolean;
  /** Null when the house hides it. */
  bidder_count: number | null;
  my_bid: { state: BidState; points: number; won_points: number | null; sent_at: string } | null;
  /** False after bidding, withdrawing or closing, and while banned. */
  can_bid: boolean;
};
export type Auctions = {
  houses: HouseBadge[];
  /** Open for this person, soonest to close first, with those already bid on. */
  open: AuctionLot[];
  /** Closed rounds this person bid on, newest first, at most 50. */
  past: AuctionLot[];
  server_time: string;
};
export type FieldRule = "off" | "shown" | "required";
export type AuctionDetail = AuctionLot & {
  /** Only when the task is a version of a routine. */
  my_versions: OwnVersion[];
  description: string | null;
  start_date: string | null;
  estimated_minutes: number | null;
  metrics: { id: string; name: Name; score: number }[];
  checklist: string[];
  /** Split only. `deadline` is the part's own or the task's. */
  parts: OpenPart[];
  attachments: { id: string; file_name: string; content_type: string | null; size_bytes: number }[];
  form: {
    /** 0.01 for the points of one unit. */
    points_step: 1 | 0.5 | 0.01;
    /** Bulk only: ask whether they would take fewer at the same price. */
    ask_fewer: boolean;
    /** Split only: one total for every part is accepted. */
    whole_bids: boolean;
    deadline: FieldRule;
    text: FieldRule;
    link: FieldRule;
    files: FieldRule;
    max_files: number;
    max_file_mb: number;
  };
  /** The reader's own bid in full. */
  bid: OwnBid | null;
  can_withdraw: boolean;
  /** They withdrew from an earlier round of this task, so they cannot bid on it again. */
  withdrew_before: boolean;
  /** The reader, so a half-written bid is kept for them alone on a shared computer. */
  me: Person;
  server_time: string;
};
export type BidFile = { id: string; file_name: string; content_type: string | null; size_bytes: number };
export type OwnBid = {
  state: BidState;
  /** The whole bid: units times their price, or all its parts. */
  points: number;
  units: number | null;
  unit_points: number | null;
  take_fewer: boolean | null;
  /** What they got: units, and points for the units or parts they won. Null unless `won`. */
  won_units: number | null;
  won_points: number | null;
  /** Null unless they priced parts one by one. */
  parts: { part_id: string; points: number; proposed_deadline: string | null; won: boolean }[] | null;
  proposed_deadline: string | null;
  deadline_reason: string | null;
  proposal: string | null;
  link: string | null;
  files: BidFile[];
  sent_at: string;
  withdrawn_at: string | null;
};
export type Focus = {
  /** The house task the running tracker session is linked to, if any. */
  current_task_id: string | null;
  /** The running session is linked to a task from the old projects. */
  other_work: boolean;
  tracker_running: boolean;
  /** Offered with one click while the tracker has no task. Never selected without being asked. */
  last_task: { id: string; title: string; house: Name | null } | null;
  /** Chosen in the portal and not yet picked up by the tracker. */
  pending: { task_id: string | null; requested_at: string } | null;
};
export type MyWork = {
  houses: HouseBadge[];
  /** Set when one house was asked for; empty for the mixed list. */
  columns: Column[];
  cards: Card[];
  offer_count: number;
  review_count: number;
  focus: Focus;
};

/* ---------- dashboard ---------- */
/** `review_count`: work whose acceptance is this account's turn, also for a named acceptor who
 *  manages no house. `reviews`: they manage a house, or are or were named, so the queue is shown. */
export type AdminStatus = { enabled: boolean; is_admin: boolean; house_count: number; review_count: number; reviews: boolean; strikes: boolean };
export type HouseCard = HouseBadge & {
  status: "active" | "archived";
  managers: Person[];
  can_manage: boolean;
  counts: Record<Meaning, number>;
  open_auctions: number;
  /** Closed and still without a winner. */
  waiting_decisions: number;
  next_close: string | null;
  closing_soon_hours: number;
};
export type HouseList = {
  summary: { open_auctions: number; closing_soon: number; points_this_month: number };
  houses: HouseCard[];
};
/** Every bid on the live or latest round. Managers and admins only.
 *  `reader`: sees the bids and decides. `may_bid`: this account's person may still bid, so the bids
 *  stay sealed until they choose to read them, which ends their right to bid on this task.
 *  `bidder`: they bid on this task, so `bids` holds only their own and every `can` is false. */
export type Comparison = {
  viewer: "reader" | "may_bid" | "bidder";
  /** Bids that stand. Set when `viewer` is not `reader` and the house shows the count. */
  bid_count: number | null;
  task: { id: string; title: string; deadline: string | null };
  house: HouseBadge;
  /** Null for a single task. */
  lot: ManagedLot | null;
  auction: {
    id: string;
    state: "open" | "closed" | "awarded" | "cancelled";
    opens_at: string;
    closes_at: string;
    closing_soon_hours: number;
    min_points: number | null;
    max_points: number | null;
    negotiable: boolean;
    audience: "house" | "teams" | "people";
    teams: Team[];
    people: Person[];
    /** How many people may bid. */
    invited_count: number;
    cancel_reason: string | null;
  };
  rules: { reason_for_non_lowest: boolean; limit_action: "warn" | "block"; max_open_tasks: number | null };
  /** Lowest points first (for one unit in a bulk task); withdrawn bids last. */
  bids: ManagedBid[];
  can: { close: boolean; extend: boolean; cancel: boolean; award: boolean; rest: boolean };
  server_time: string;
};
export type LotPiece = {
  task_id: string;
  part_id: string | null;
  units: number | null;
  /** Null while its own auction runs. */
  person: Person | null;
  points: number | null;
  state: "auction" | "held" | "done" | "archived";
};
export type ManagedLot = {
  kind: "bulk" | "split";
  units: number | null;
  unit: Name | null;
  least_units: number | null;
  most_units: number | null;
  /** Units, or parts, that nobody has and that were not closed. */
  left: number;
  dropped_units: number;
  /** `decided`: given out, back in auction on its own, or closed. */
  parts: (OpenPart & { decided: "given" | "auction" | "dropped" | null })[];
  /** In the order they were cut. Empty when someone won the whole task. */
  pieces: LotPiece[];
  whole_bids: boolean;
  /** For the form that puts the rest back in auction: the range of the round before. */
  min_points: number | null;
  max_points: number | null;
  rules: { award_fewer: "asked" | "always" | "never"; relist_lot: number | null; points_step: 1 | 0.5; assign: boolean };
};
export type ManagedBid = Omit<OwnBid, "state"> & {
  id: string;
  state: BidState;
  person: Person;
  /** Among the bids that still stand. Ties are all lowest. By the price of one unit in a bulk task;
   *  in a split one, among the bids on the whole task. */
  lowest: boolean;
  /** More pieces this person may be given before the open-task limit. Null: no limit. */
  room: number | null;
  /** Null when the house does not show it. */
  open_tasks: number | null;
  at_limit: boolean;
  /** False when they left the house or the company. */
  still_member: boolean;
  /** Banned from bidding now. `set_aside`: the bid cannot be chosen until the ban is lifted. */
  banned: boolean;
  set_aside: boolean;
  /** Written by the manager with the award. */
  choice_reason: string | null;
  over_limit_reason: string | null;
};
export type AwardUnitsDraft = { picks: { bid_id: string; units: number }[]; choice_reason: string | null; over_limit_reason: string | null };
export type AwardPartsDraft = { picks: { part_id: string; bid_id: string }[]; choice_reason: string | null; over_limit_reason: string | null };
/** One part, or units with the number the screen showed as left. */
export type RestOf = { part_id: string; left?: null } | { part_id?: null; left: number };
export type RelistDraft = RestOf & { lot_size: number | null; min_points: number | null; max_points: number | null; length_hours: number | null };
export type AssignRestDraft = RestOf & {
  employee_id: string; points: number | null; units: number | null; unit_points: number | null; over_limit_reason: string | null;
};
/* ---------- failure, strikes and bans (M6) ---------- */
/** Work that came back and that nobody has taken since. Managers only. */
export type Returned = {
  person: Person; reason: string | null; at: string; by: string;
  strikes: number | null; banned: boolean;
  /** Everyone who bid on it before, cheapest first, one line a person: their last standing bid. Empty while bids are sealed for the reader. */
  earlier: { person: Person; points: number; units: number | null; unit_points: number | null; deadline: string | null;
    /** They held it and it came back. */ had_it: boolean; banned: boolean; still_member: boolean; open_tasks: number | null; at_limit: boolean }[];
};
/** `reason` is null when none was written; `reason_hidden` when it is another house's business. */
export type Strike = {
  id: string; house: HouseBadge | null; task: { id: string; title: string } | null; reason: string | null; reason_hidden: boolean;
  by: string | null; at: string;
};
export type PersonStrikes = {
  person: Person; count: number; banned_since: string | null; strikes: Strike[];
  can: { strike: boolean; lift: boolean; cancel: boolean };
};
export type StrikeBoard = {
  rules: { ban_at: number; reason_required: boolean };
  /** The houses in which the reader may give a strike. Empty: they may not. */
  give_in: HouseBadge[];
  banned: PersonStrikes[]; marked: PersonStrikes[];
};
export type StrikePeople = { person: Person; count: number; banned: boolean }[];
/** The employee's own. Always with the reasons. */
export type Standing = { count: number; ban_at: number; banned_since: string | null; strikes: Strike[] };
/* ---------- points, leaderboard and statistics (M7) ---------- */
/** "yyyy-mm" in the company's time zone, or everything. */
export type Period = string;
export type PeriodInfo = { period: Period; now: Period; /** The first month with points; `now` when there are none. */ first: Period };
export type LeaderRow = {
  place: number; person: Person; team: Name | null; points: number;
  /** Places gained since the month before. Null for all time, the first month, and someone new. */
  moved: number | null; gain: number | null;
  /** Six months, oldest first, ending with the month shown (all time: this month). */
  trend: number[];
};
export type Leaderboard = PeriodInfo & {
  /** The houses the reader may choose; `house_id` null: every one of them together. */
  houses: HouseBadge[]; house_id: string | null;
  /** Houses that keep their leaderboard from this reader. Their points are not in these rows. */
  left_out: number;
  /** Equal points share a place. Only people with points. */
  rows: LeaderRow[];
  me: string | null;
};
export type Band = "far_above" | "above" | "on" | "below";
export type Measures = {
  bids: number; won: number; done: number; on_time: number; with_deadline: number; returns: number; tickets: number;
  /** Null when this reader may not see them. */ strikes: number | null; tracked_seconds: number | null;
};
export type StatRow = {
  person: Person; team: Name | null; points: number;
  /** What this person is compared with, and points over it. Null: too few people to show an average. */
  average: number | null; ratio: number | null; band: Band | null;
  measures: Measures;
};
export type StatMonth = { month: Period; points: number; average: number | null; measures: Measures };
export type StatTotals = { points: number; average: number | null; done: number; on_time: number; with_deadline: number };
export type Statistics = PeriodInfo & {
  houses: HouseBadge[]; house_id: string | null;
  bands: { far_above: number; above: number; below: number };
  average_of: "house" | "company";
  totals: StatTotals; /** The month before. Null for all time and the first month. */ before: StatTotals | null;
  /** Everyone who takes part, most points first. An employee's own page: one row. */
  rows: StatRow[];
};
/** Twelve months, oldest first, ending with the month shown. */
export type PersonStatistics = { person: Person; months: StatMonth[] };
export type PointEntry = {
  id: string; task: { id: string; title: string }; house: HouseBadge; at: string;
  percent: number; bonus: number; points: number; role: "holder" | "helper";
};
export type PointHistory = { items: PointEntry[]; next: string | null };
/* ---------- routine tasks (M5) ---------- */
export type RoutineRef = { id: string; name: Name; number: number };
/** One difference from the version before. `from` and `to` are ready to show; null means it was not set. */
export type VersionChange = {
  field: "title" | "description" | "kind" | "units" | "unit" | "parts" | "min_points" | "max_points" | "days" | "length_hours" | "negotiable" | "audience" | "priority" | "metrics";
  from: string | number | boolean | null; to: string | number | boolean | null;
};
export type RoutineVersion = {
  task_id: string; number: number; title: string; kind: Kind;
  /** `closed`: archived, or everything left was closed, without any accepted work. */
  state: Meaning | "closed";
  published_at: string;
  /** Who did it, holders and helpers, in the order they were given it. */
  people: Person[];
  /** Posted points, bonus included, of the version and every piece of it. Null until something is posted. */
  points: number | null;
  /** Bulk only: the points of one unit on average, two decimals. */
  unit_points: number | null;
  points_hidden: boolean;
  bids: number | null;
  /** From the first person given the work to the last acceptance. */
  days: number | null;
  /** Days after the deadline of the first hand-in. 0: on time. Null: no deadline or nothing handed in. */
  late_days: number | null;
  tracked_seconds: number;
  returns: number;
  tickets: number;
  accepted_at: string | null;
  changes: VersionChange[];
};
/** Finished versions only. Averages have up to two decimals and are null when nothing counts. */
export type RoutineTotals = {
  finished: number; points: number | null; average_points: number | null; average_unit_points: number | null; average_days: number | null;
  average_bids: number | null; on_time: number; with_deadline: number; tracked_seconds: number; returns: number; tickets: number;
};
export type Routine = {
  id: string; house: HouseBadge; name: Name; active: boolean; next_number: number;
  /** Oldest first. The list sends the last 12, one routine all of them (at most 200). */
  versions: RoutineVersion[];
  totals: RoutineTotals;
  /** The newest version when it is not finished. */
  unfinished: { task_id: string; number: number; state: Meaning } | null;
  overlap: "warn" | "block";
  can: { publish: boolean; edit: boolean };
};
export type RoutineList = { house: HouseBadge; items: Routine[]; next: string | null };
export type RoutineDetail = Routine & { people: { person: Person; versions: number; points: number | null }[] };
/** The publish form, filled in from the last version. */
export type RoutineNext = {
  routine: { id: string; name: Name; number: number };
  from: { task_id: string; number: number };
  overlap: "warn" | "block";
  unfinished: Routine["unfinished"];
  title: string; description: string | null; labels: string[]; priority: Priority | null; estimated_minutes: number | null;
  /** From publishing to the deadline. The form turns it into a date. */
  days: number | null;
  metrics: { metric_id: string; score: number }[];
  checklist: string[];
  files: { id: string; file_name: string; size_bytes: number }[];
  task_settings: Record<string, SettingValue>;
  kind: Kind;
  min_points: number | null; max_points: number | null;
  bulk: { units: number; unit: Name; least: number | null; most: number | null } | null;
  parts: { title: string; description: string | null; days: number | null; min_points: number | null; max_points: number | null }[];
  whole_bids: boolean; negotiable: boolean; length_hours: number | null;
  audience: "house" | "teams" | "people"; team_ids: string[]; employee_ids: string[];
  /** What the last three finished versions really cost, newest first. Empty while hidden. */
  last_points: { number: number; points: number; unit_points: number | null }[];
  points_hidden: boolean;
};
/** The bidder's own earlier versions, newest first. Never anyone else's. */
export type OwnVersion = { number: number; points: number; units: number | null; days: number | null; accepted_at: string };
export type Board = { house: HouseCard; columns: Column[]; cards: Card[] };
/** `is_you`: nobody gives work to themselves. `banned`: cannot bid, but may be given work. */
export type Member = Person & { open_tasks: number; at_limit: boolean; is_you: boolean; banned: boolean };
export type TaskForm = {
  house: HouseCard;
  /** Resolved for this house (or for the task being edited). */
  settings: Record<string, SettingValue>;
  members: Member[];
  /** Other tasks in this house that a task may depend on. */
  tasks: { id: string; title: string; done: boolean }[];
};
export type Directory = { teams: Team[]; admins: Person[]; employees: Person[] };

/* ---------- settings ---------- */
export type Metric = { id: string; name: Name; active: boolean };
export type SettingValue = boolean | number | null | string | string[] | Name | Metric[] | Column[];
export type SettingKind =
  | "switch" | "field" | "choice" | "number" | "name" | "people" | "event" | "metrics" | "columns";
export type Setting = {
  key: string;
  group: string;
  kind: SettingKind;
  label: Name;
  help: Name | null;
  default: SettingValue;
  levels: Level[];
  needs: string | null;
  options: { value: string; label: Name }[];
  unit: Name | null;
  minimum: number | null;
  maximum: number | null;
  none: Name | null;
};
export type SettingGroup = { id: string; icon: string; name: Name; about: Name };
export type Catalogue = {
  groups: SettingGroup[];
  settings: Setting[];
  meanings: Record<Meaning, Name>;
  own_moves: Meaning[];
};
export type SettingsAt = {
  level: Level;
  owner_id: string | null;
  house: HouseBadge | null;
  task: { id: string; title: string } | null;
  /** Only what is saved at this level. A missing key means "inherit". */
  own: Record<string, SettingValue>;
  /** What applies when nothing is saved here, and where that comes from. */
  inherited: Record<string, { value: SettingValue; source: Level | "default" }>;
  /** Company level only: which houses differ, by rule. */
  differs: Record<string, string[]>;
};
export type SettingChange = {
  id: string;
  key: string;
  level: Level;
  owner_name: Name | null;
  /** {} means "inherit". */
  before: { value?: SettingValue };
  after: { value?: SettingValue };
  changed_by: string;
  created_at: string;
};
