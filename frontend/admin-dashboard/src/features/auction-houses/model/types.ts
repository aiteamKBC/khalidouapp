/** Response shapes for auction houses, M1 and M2. The same file serves the dashboard, the portal and the
 *  desktop app, and mirrors specs/023-auction-houses/contract-m1.md and contract-m2.md. */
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
export type CardAuction = { state: "open" | "closed"; opens_at: string; closes_at: string; bid_count: number };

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
  points: number | null;
  checklist: { done: number; total: number };
  holder: Person | null;
  /** This viewer may drag it between "held" and "working" columns. */
  can_move: boolean;
  /** Always null in an employee's own work. */
  auction: CardAuction | null;
};

export type Can = {
  move: boolean;
  tick_checklist: boolean;
  edit_checklist: boolean;
  block: boolean;
  comment: boolean;
  attach: boolean;
  track: boolean;
  /** Managers and admins only. */
  edit: boolean;
  assign: boolean;
  archive: boolean;
  /** Publish it for bids: nobody holds it and no round is live. */
  publish: boolean;
  /** A round is live: read the bids, close, add time, cancel, choose the winner. */
  run_auction: boolean;
};
export type TaskDetail = Card & {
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
  can: Can;
};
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
export type BidDraft = {
  points: number;
  proposed_deadline: string | null;
  deadline_reason: string | null;
  proposal: string | null;
  link: string | null;
};
export type EmployeeClient = SharedTaskCalls & {
  auctions(): Promise<Auctions>;
  auction(taskId: string): Promise<AuctionDetail>;
  /** Final once sent. The files travel with the bid, so a bid is never half sent. */
  sendBid(taskId: string, bid: BidDraft, files: File[]): Promise<AuctionDetail>;
  withdrawBid(taskId: string): Promise<AuctionDetail>;
  /** A file on the task, for someone who may bid on it. */
  openAuctionFile(taskId: string, attachmentId: string, fileName: string): Promise<void>;
  /** A file of the reader's own bid. */
  openBidFile(taskId: string, fileId: string, fileName: string): Promise<void>;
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
};
export type Place = { view: "work" | "auction" | null };
export type BidState = "sent" | "withdrawn" | "won" | "lost";
/** One auction as the people who may bid see it. Nothing here comes from another person's bid
 *  except the number of bidders. */
export type AuctionLot = {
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
  min_points: number | null;
  max_points: number | null;
  deadline: string | null;
  negotiable: boolean;
  /** Null when the house hides it. */
  bidder_count: number | null;
  my_bid: { state: BidState; points: number; sent_at: string } | null;
  /** False after bidding, withdrawing or closing. */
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
  description: string | null;
  start_date: string | null;
  estimated_minutes: number | null;
  metrics: { id: string; name: Name; score: number }[];
  checklist: string[];
  attachments: { id: string; file_name: string; content_type: string | null; size_bytes: number }[];
  form: {
    points_step: 1 | 0.5;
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
  server_time: string;
};
export type BidFile = { id: string; file_name: string; content_type: string | null; size_bytes: number };
export type OwnBid = {
  state: BidState;
  points: number;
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
  focus: Focus;
};

/* ---------- dashboard ---------- */
export type AdminStatus = { enabled: boolean; is_admin: boolean; house_count: number };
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
/** Every bid on the live or latest round. Managers and admins only. */
export type Comparison = {
  task: { id: string; title: string; deadline: string | null };
  house: HouseBadge;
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
  /** Lowest points first; withdrawn bids last. */
  bids: ManagedBid[];
  can: { close: boolean; extend: boolean; cancel: boolean; award: boolean };
  server_time: string;
};
export type ManagedBid = Omit<OwnBid, "state"> & {
  id: string;
  state: BidState;
  person: Person;
  /** Among the bids that still stand. Ties are all lowest. */
  lowest: boolean;
  /** Null when the house does not show it. */
  open_tasks: number | null;
  at_limit: boolean;
  /** False when they left the house or the company. */
  still_member: boolean;
  /** Written by the manager with the award. */
  choice_reason: string | null;
  over_limit_reason: string | null;
};
export type Board = { house: HouseCard; columns: Column[]; cards: Card[] };
export type Member = Person & { open_tasks: number; at_limit: boolean };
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
