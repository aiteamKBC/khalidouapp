import type { Crew, Execution, Invite, Option, TeamView } from "./plan";
/** Response shapes for auction houses, M1 to M7. The same file serves the dashboard, the portal and the
 *  desktop app, and mirrors specs/023-auction-houses/contract-m1.md to
 *  contract-m7.md. Four parts have their own files; everything is imported from here. */
import type {
  Delivery,
  HandInDraft,
  MaybeHidden,
  Offers,
  ReviewClient,
  ShareBoard,
  ShareOfferDraft,
  Shares,
  TicketReplyDraft,
} from "./types-delivery.ts";
import type {
  Leaderboard,
  MyPoints,
  Period,
  PersonStatistics,
  PointHistory,
  Statistics,
} from "./types-performance.ts";
import type { AskBody, OwnRequest, OwnRequests, RequestForm } from "./types-requests.ts";
import type { OwnVersion, RoutineRef } from "./types-routines.ts";
import type { SettingValue } from "./types-settings.ts";

export type * from "./types-delivery.ts";
export type * from "./types-performance.ts";
export type * from "./types-requests.ts";
export type * from "./types-routines.ts";
export type * from "./types-settings.ts";

export type Lang = "en" | "ar";
export type Name = { en: string; ar: string };
export type Meaning = "auction" | "held" | "working" | "submitted" | "review" | "done";
export type Level = "company" | "house" | "task";

export type ColorId =
  "violet" | "magenta" | "green" | "amber" | "blue" | "crimson" | "plum" | "graphite";
export type ShapeId =
  | "chevron"
  | "bend"
  | "pale"
  | "fess"
  | "lozenge"
  | "saltire"
  | "cross"
  | "chief"
  | "pile"
  | "roundel";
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
export type CardAuction = {
  state: "open" | "closed";
  opens_at: string;
  closes_at: string;
  /** Null for a manager who bid or may still bid, when the house hides the count. */
  bid_count: number | null;
};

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
  from: {
    task_id: string | null;
    title: string;
    n: number | null;
    of: number | null;
    units: number | null;
  } | null;
};
/** A part as the people doing the work read it. */
export type LotPart = {
  id: string;
  n: number;
  title: string;
  description: string | null;
  deadline: string | null;
};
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
  deadline_time?: string | null;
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
  /** Its first holder asked for it and a manager agreed. There was no auction. */
  requested: boolean;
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
  choose_plan?: boolean;
  plan_confirmed?: boolean;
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
  deliverable?: "file" | "link" | "checklist" | null;
  seen_at?: string;
  waiting_on?: string | null;
  blocked_at?: string | null;
  targets?: { key: string; name: string }[];
  extension?: {
    id: string;
    state: "pending" | "approved" | "declined";
    date: string;
    time: string | null;
    reason: string;
  } | null;
  returned: Returned | null;
  /** Managers: what archiving also closes. Null when nothing. The server then asks for `confirm_closes`. */
  archive_closes: {
    units: number | null;
    parts: number;
    waiting: { id: string; title: string }[];
  } | null;
  house: HouseBadge;
  columns: Column[];
  description: string | null;
  start_date: string | null;
  estimated_minutes: number | null;
  blocked_reason: string | null;
  tracked_seconds: number;
  metrics: { id: string; name: Name; score: number }[];
  checklist_items: {
    id: string;
    title: string;
    completed: boolean;
    position: number;
    can_change: boolean;
  }[];
  /** `private`: only managers see it. */
  comments: {
    revision?: number;
    reply_to?: string | null;
    mention?: string | null;
    mine?: boolean;
    id: string;
    body: string;
    author: Person | null;
    created_at: string;
    private: boolean;
  }[];
  /** A comment written now is kept from the people on the work unless its writer shows it to them. */
  comment_private: boolean;
  attachments: {
    id: string;
    file_name: string;
    content_type: string | null;
    size_bytes: number;
    created_at: string;
  }[];
  /** Employees see only the title and whether it is finished, never who holds it. */
  dependencies: { id: string; task_id: string; title: string; done: boolean }[];
  /** `text` is ready to read; managers get every entry, employees only their own task's plain events. */
  activity: {
    id: string;
    action: string;
    actor: string | null;
    created_at: string;
    details: Record<string, unknown>;
  }[];
  shares: Shares<MaybeHidden>;
  delivery: Delivery;
  /** The parts of a split task, also for the person who won it whole. */
  parts: LotPart[];
  can: Can;
};

/** The tracker's own list; the portal has its bell. */
export type HouseNotice = {
  /** `task_id` is null for a strike without a task, a ban and a lifted ban: open by `type`. */
  id: string;
  task_id: string | null;
  type: string;
  title: string;
  message: string;
  title_ar: string | null;
  message_ar: string | null;
  created_at: string;
  read: boolean;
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
  changeItem(
    id: string,
    itemId: string,
    change: { title?: string; completed?: boolean; position?: number },
  ): Promise<TaskDetail>;
  removeItem(id: string, itemId: string): Promise<TaskDetail>;
  comment(
    id: string,
    body: string,
    forWorker?: boolean,
    reply_to?: string,
    mention?: string,
  ): Promise<TaskDetail>;
  editComment(id: string, comment: string, body: string, revision: number): Promise<TaskDetail>;
  revisions(id: string, comment: string): Promise<{ body: string; edited_at: string }[]>;
  extension(
    id: string,
    body:
      | { date_requested: string; time_requested?: string; reason: string }
      | { request_id: string; approve: boolean },
  ): Promise<TaskDetail>;
  attach(id: string, file: File): Promise<TaskDetail>;
  /** Saves or opens the file, whichever the host does. */
  openFile(id: string, attachmentId: string, fileName: string): Promise<void>;
  block(id: string, reason: string, waiting_on?: string): Promise<TaskDetail>;
  unblock(id: string, note?: string): Promise<TaskDetail>;
};
/** One price: `points` (single or whole task), `units` with `unit_points`, or `parts`. The rest null. */
export type BidDraft = {
  crew?: Crew;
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
export type EmployeeClient = SharedTaskCalls &
  ReviewClient & {
    /** What this person may open, and their own strikes. */
    status(): Promise<EmployeeStatus>;
    auctions(): Promise<Auctions>;
    auction(taskId: string): Promise<AuctionDetail>;
    /** Final once sent. The files travel with the bid, so a bid is never half sent. */
    sendBid(taskId: string, bid: BidDraft, files: File[]): Promise<AuctionDetail>;
    taskBalance(): Promise<{ balance: number }>;
    workHistory(offset: number, period?: string): Promise<import("./plan").WorkHistory>;
    teammates(taskId: string, search: string): Promise<Option[]>;
    replaceInvitation(
      taskId: string,
      inviteId: string,
      replacement: string | null,
    ): Promise<AuctionDetail>;
    respondToTeam(taskId: string, inviteId: string, accept: boolean): Promise<AuctionDetail>;
    withdrawBid(taskId: string): Promise<AuctionDetail>;
    /** A file on the task, for someone who may bid on it. */
    openAuctionFile(taskId: string, attachmentId: string, fileName: string): Promise<void>;
    /** A file of the reader's own bid. */
    openBidFile(taskId: string, fileId: string, fileName: string): Promise<void>;
    choosePlan(
      taskId: string,
      version: string,
      points: number,
      crew: Crew | null,
    ): Promise<ShareBoard>;
    shareBoard(taskId: string): Promise<ShareBoard>;
    offerShares(taskId: string, offers: ShareOfferDraft[]): Promise<ShareBoard>;
    /** Take back an offer, or drop a declined one. A share in force stays. */
    dropOffer(taskId: string, employeeId: string): Promise<ShareBoard>;
    offers(): Promise<Offers>;
    acceptShare(taskId: string, share: { share_id: string; points: number }): Promise<Offers>;
    declineShare(
      taskId: string,
      share: { share_id: string; reason: string | null },
    ): Promise<Offers>;
    handIn(taskId: string, body: HandInDraft, files: File[]): Promise<TaskDetail>;
    openDeliveryFile(
      taskId: string,
      submissionId: string,
      fileId: string,
      fileName: string,
    ): Promise<void>;
    replyToTicket(taskId: string, ticketId: string, body: TicketReplyDraft): Promise<TaskDetail>;
    points(): Promise<MyPoints>;
    pointHistory(before?: string): Promise<PointHistory>;
    leaderboard(period: Period | "all" | null, houseId: string | null): Promise<Leaderboard>;
    /** Own numbers only, unless the house shows statistics to everyone: `everyone` then asks for all rows. */
    statistics(
      period: Period | "all" | null,
      houseId: string | null,
      everyone: boolean,
    ): Promise<Statistics>;
    personStatistics(
      personId: string,
      period: Period | "all" | null,
      houseId: string | null,
    ): Promise<PersonStatistics>;
    /** Marks this person's notices about the task as read. Failing is harmless and is not shown. */
    seen(taskId: string): Promise<void>;
    /** Only the tracker has these two. */
    notices?(before?: string): Promise<HouseNotices>;
    noticesSeen?(what: { notice_id: string } | { all: true }): Promise<void>;
    requests(before?: string): Promise<OwnRequests>;
    /** The houses that take requests, each with the rules of its form. */
    requestForm(): Promise<RequestForm>;
    /** The files travel with it, so a request is never half sent. */
    askForTask(body: AskBody, files: File[]): Promise<OwnRequest>;
    request(taskId: string): Promise<OwnRequest>;
    withdrawRequest(taskId: string): Promise<OwnRequest>;
    acceptRequest(taskId: string, version: number): Promise<OwnRequest>;
    refuseRequest(taskId: string, version: number, reason: string | null): Promise<OwnRequest>;
    openRequestFile(taskId: string, fileId: string, fileName: string): Promise<void>;
    /** Which screen shows this task to this person now. A notification may be older than the answer. */
    place(taskId: string): Promise<Place>;
    work(houseId?: string): Promise<MyWork>;
    /** One column of a house in full, 50 at a time from `start`. */
    column(
      houseId: string,
      columnId: string,
      wanted: ColumnWanted,
      start: number,
    ): Promise<ColumnPage>;
    move(id: string, columnId: string): Promise<TaskDetail>;
    /** Portal: leaves a request for the tracker. Desktop: switches the running session. */
    setFocus(taskId: string | null): Promise<void>;
  };

/* ---------- employee surfaces ---------- */
export type EmployeeStatus = {
  enabled: boolean;
  /** Who is reading. This device keeps some choices apart by it. */
  employee_id?: string;
  house_count: number;
  work_count: number;
  /** Open for this person and not yet bid on. */
  auction_count: number;
  /** Shares offered and not answered. */
  offer_count: number;
  /** Work whose acceptance is this person's turn. */
  review_count: number;
  /** Which of these pages this person may open. `statistics_all`: everyone's, not only their own. */
  leaderboard: boolean;
  statistics: boolean;
  statistics_all: boolean;
  /** Null without a strike and without a ban. */
  standing: Standing | null;
  /** For somebody who runs houses with this sign-in. Null for everyone else. */
  manages: {
    house_count: number;
    unread_count: number;
    review_count: number;
    request_count: number;
  } | null;
  /** They may ask for work somewhere, or they asked before. `request_count`: how many need their answer. */
  requests: boolean;
  request_count: number;
};
export type Place = { view: "work" | "auction" | "offer" | "review" | "points" | "request" | null };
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
  deadline_time?: string;
  deliverable?: "link" | "file" | "checklist";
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
export type AuctionDetail = AuctionLot &
  TeamView & {
    execution_mode?: Execution;
    keep_percent?: number;
    max_people?: number;
    invitations?: Invite[];
    /** Only when the task is a version of a routine. */
    my_versions: OwnVersion[];
    description: string | null;
    start_date: string | null;
    estimated_minutes: number | null;
    metrics: { id: string; name: Name; score: number }[];
    checklist: string[];
    /** Split only. `deadline` is the part's own or the task's. */
    parts: OpenPart[];
    attachments: {
      id: string;
      file_name: string;
      content_type: string | null;
      size_bytes: number;
    }[];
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
export type BidFile = {
  id: string;
  file_name: string;
  content_type: string | null;
  size_bytes: number;
};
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
  parts:
    { part_id: string; points: number; proposed_deadline: string | null; won: boolean }[] | null;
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
  tracker_running: boolean;
  /** Offered with one click while the tracker has no task. Never selected without being asked. */
  last_task: { id: string; title: string; house: Name } | null;
  /** Chosen in the portal and not yet picked up by the tracker. */
  pending: { task_id: string | null; requested_at: string } | null;
};
export type MyWork = {
  houses: HouseBadge[];
  /** Set when one house was asked for; empty for the mixed list. */
  columns: Column[];
  /** One house: every column in full, while `cards` are only the first ones of each. Empty for the mixed list. */
  counts: Record<string, number>;
  cards: Card[];
  offer_count: number;
  review_count: number;
  focus: Focus;
};

/* ---------- one column on a page of its own ---------- */
export type ColumnSort =
  "task" | "holder" | "points" | "deadline" | "priority" | "labels" | "kind" | "status";
export type ColumnKind = "single" | "bulk" | "part" | "routine";
export type ColumnLook = "cards" | "list";
/** Filters and order, all optional. No `sort` is the order of the board. */
export type ColumnWanted = {
  q?: string;
  /** An employee's id, or "none". */
  holder?: string;
  label?: string;
  priority?: Priority;
  due?: "overdue" | "week";
  blocked?: true;
  kind?: ColumnKind;
  sort?: ColumnSort;
  descending?: true;
};
export type ColumnSearch = ColumnWanted & { show?: ColumnLook };
export type ColumnPage = {
  house: HouseBadge;
  column: Column;
  cards: Card[];
  /** All of the column, and how many the filters leave. */
  total: number;
  found: number;
  /** Where the next page starts, or null after the last one. */
  next: number | null;
  /** What the filters can offer. */
  holders: { id: string; name: string }[];
  labels: string[];
};

/** The same for the managers of the house. */
export type ManagedColumn = Omit<ColumnPage, "house"> & { house: HouseCard };

/* ---------- dashboard ---------- */
/** `review_count`: work whose acceptance is this account's turn, also for a named acceptor who
 *  manages no house. `reviews`: they manage a house, or are or were named, so the queue is shown. */
export type AdminStatus = {
  enabled: boolean;
  account_id: string;
  is_admin: boolean;
  house_count: number;
  review_count: number;
  reviews: boolean;
  strikes: boolean;
  /** Requests for work that wait for this reader's decision. */ request_count: number;
};
/** `id` is the account they manage with. `employee_id` is null for an older account that is linked to nobody.
 *  Without `has_account` they manage from the employee portal. */
export type Manager = Person & { employee_id: string | null; has_account: boolean };
export type HouseCard = HouseBadge & {
  status: "active" | "archived";
  managers: Manager[];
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
  rules: {
    reason_for_non_lowest: boolean;
    limit_action: "warn" | "block";
    max_open_tasks: number | null;
  };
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
  rules: {
    award_fewer: "asked" | "always" | "never";
    relist_lot: number | null;
    points_step: 1 | 0.5;
    assign: boolean;
  };
};
export type ManagedBid = Omit<OwnBid, "state"> &
  TeamView & {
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
export type AwardUnitsDraft = {
  picks: { bid_id: string; units: number }[];
  choice_reason: string | null;
  over_limit_reason: string | null;
};
export type AwardPartsDraft = {
  picks: { part_id: string; bid_id: string }[];
  choice_reason: string | null;
  over_limit_reason: string | null;
};
/** One part, or units with the number the screen showed as left. */
export type RestOf = { part_id: string; left?: null } | { part_id?: null; left: number };
export type RelistDraft = RestOf & {
  lot_size: number | null;
  min_points: number | null;
  max_points: number | null;
  length_hours: number | null;
};
export type AssignRestDraft = RestOf & {
  employee_id: string;
  points: number | null;
  units: number | null;
  unit_points: number | null;
  over_limit_reason: string | null;
};
/* ---------- failure, strikes and bans (M6) ---------- */
/** Work that came back and that nobody has taken since. Managers only. */
export type Returned = {
  person: Person;
  reason: string | null;
  at: string;
  by: string;
  strikes: number | null;
  banned: boolean;
  /** This manager may still bid on it, so what it cost before stays closed until they choose to read it. */
  sealed: boolean;
  /** Everyone who bid on it before, cheapest first, one line a person: their last standing bid. Empty while bids are sealed for the reader. */
  earlier: {
    person: Person;
    points: number;
    units: number | null;
    unit_points: number | null;
    deadline: string | null;
    /** They held it and it came back. */ had_it: boolean;
    banned: boolean;
    still_member: boolean;
    open_tasks: number | null;
    at_limit: boolean;
  }[];
};
/** `reason` is null when none was written; `reason_hidden` when it is another house's business. */
export type Strike = {
  id: string;
  house: HouseBadge | null;
  task: { id: string; title: string } | null;
  reason: string | null;
  reason_hidden: boolean;
  by: string | null;
  at: string;
};
export type PersonStrikes = {
  person: Person;
  count: number;
  banned_since: string | null;
  strikes: Strike[];
  can: { strike: boolean; lift: boolean; cancel: boolean };
};
export type StrikeBoard = {
  rules: { ban_at: number; reason_required: boolean };
  /** The houses in which the reader may give a strike. Empty: they may not. */
  give_in: HouseBadge[];
  banned: PersonStrikes[];
  marked: PersonStrikes[];
};
export type StrikePeople = { person: Person; count: number; banned: boolean }[];
/** The employee's own. Always with the reasons. */
export type Standing = {
  count: number;
  ban_at: number;
  banned_since: string | null;
  strikes: Strike[];
};
/** `cards`: the first ones of each column. `counts`: every column in full, by its id. */
export type Board = {
  house: HouseCard;
  columns: Column[];
  counts: Record<string, number>;
  cards: Card[];
};
/** `is_you`: nobody gives work to themselves. `banned`: cannot bid, but may be given work. */
export type Member = Person & {
  away?: boolean;
  workload?: { open: number; weight: number; sized: number } | null;
  open_tasks: number;
  at_limit: boolean;
  is_you: boolean;
  can_assign_self?: boolean;
  banned: boolean;
};
export type TaskForm = {
  house: HouseCard;
  /** Resolved for this house (or for the task being edited). */
  settings: Record<string, SettingValue>;
  members: Member[];
  /** Other tasks in this house that a task may depend on. */
  tasks: { id: string; title: string; done: boolean }[];
};
export type Colleague = Person & { job_title: string | null; has_account: boolean };
/** `leaders`: the team leaders already set in Khaliduo. */
export type Directory = {
  teams: Team[];
  admins: Person[];
  employees: Colleague[];
  leaders: { team_id: string; employee_id: string }[];
};
/** In the unlinked list `employee` is the one with the same email, as a suggestion. */
export type Account = {
  id: string;
  name: string;
  email: string;
  role: string;
  is_admin: boolean;
  houses: Name[];
  employee: Person | null;
  can_change: boolean;
};
export type AccountList = { unlinked: Account[]; linked: Account[] };
