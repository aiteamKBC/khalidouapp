/** Work a person asks for, without an auction. A request is named by its task's id. */
import type { HouseBadge, Person, Priority } from "./types.ts";
import type { Name } from "./types.ts";
import type { SettingValue } from "./types-settings.ts";

/** `offered`: a manager answered and the person has not said yes yet. `refused`: the person said no to it. */
export type RequestState = "waiting" | "offered" | "agreed" | "declined" | "refused" | "withdrawn";
export type RequestLine = {
  task_id: string;
  title: string;
  house: HouseBadge;
  /** Who asked. */
  person: Person | null;
  state: RequestState;
  /** Goes up with every answer, so nobody decides about terms they have not seen. */
  version: number;
  /** Null when the person left the number to the manager. */
  asked_points: number | null;
  points: number | null;
  deadline: string | null;
  sent_at: string;
  decided_at: string | null;
  closed_at: string | null;
};
/** Everything both sides agree to, except the rules. `metrics`: a score by the metric's id. */
export type RequestTerms = {
  title: string;
  points: number | null;
  deadline: string | null;
  start_date: string | null;
  description: string | null;
  estimated_minutes: number | null;
  priority: Priority | null;
  labels: string[];
  metrics: Record<string, number>;
  checklist: string[];
};
export type TermName = keyof RequestTerms;
export type RequestFile = {
  id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
};
export type RequestDetail = RequestLine & {
  asked: RequestTerms;
  /** As they stand now. For an agreed request: what was agreed. */
  terms: RequestTerms;
  /** What the manager changed, while the request is open. */
  changes: TermName[];
  /** Null on a side that has no short form in words. */
  rule_changes: { key: string; label: Name; before: Name | null; after: Name | null }[];
  metrics: { id: string; name: Name }[];
  /** Empty once agreed: the files are on the task then. */
  files: RequestFile[];
  /** The manager's words: a note with an answer, or the reason for declining. */
  note: string | null;
  /** The person's reason for saying no to the changes. */
  reply: string | null;
  decided_by: Person | null;
  tracked_seconds: number;
};
export type OwnRequest = RequestDetail & {
  can: { withdraw: boolean; answer: boolean; track: boolean };
};
/** `track`: their time may be linked to it while it waits. Only on open requests. */
export type OwnRequests = {
  open: (RequestLine & { track: boolean })[];
  closed: RequestLine[];
  next: string | null;
  can_ask: boolean;
};
/** Why this house takes no request from the reader right now. */
export type AskBlock = { reason: "limit"; waiting: number; limit: number } | { reason: "banned" };
export type RequestHouse = {
  house: HouseBadge;
  settings: Record<string, SettingValue>;
  blocked: AskBlock | null;
};
export type RequestForm = { houses: RequestHouse[] };

export type RequestFields = {
  title: string;
  description?: string;
  start_date?: string;
  deadline?: string;
  estimated_minutes?: number | null;
  labels?: string[];
  priority?: Priority;
  metrics?: { metric_id: string; score: number }[];
  checklist?: string[];
};
export type AskBody = RequestFields & { house_id: string; points?: number };
/** The complete terms: a field that is left out is empty from then on. `task_settings` is every rule of this task alone. */
export type AnswerBody = RequestFields & {
  version: number;
  points: number;
  task_settings: Record<string, SettingValue>;
  over_limit_reason?: string;
  note?: string;
};

/** The manager's side. */
export type RequestTab = "waiting" | "offered" | "closed";
export type ManagedRequests = {
  /** `own`: the reader asked for it, so somebody else decides. */
  items: (RequestLine & { own: boolean })[];
  next: string | null;
  counts: { waiting: number; offered: number };
};
export type ManagedRequest = RequestDetail & {
  own: boolean;
  task_settings: Record<string, SettingValue>;
  asker: { open_tasks: number; at_limit: boolean; banned: boolean };
  can: { decide: boolean; decline: boolean };
};
