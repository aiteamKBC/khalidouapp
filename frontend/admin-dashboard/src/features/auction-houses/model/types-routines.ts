/** Routine tasks and their versions (contract-m5.md). Import these from `types.ts`. */
import type { HouseBadge, Kind, Meaning, Name, Person, Priority } from "./types.ts";
import type { SettingValue } from "./types-settings.ts";

export type RoutineRef = { id: string; name: Name; number: number };
/** One difference from the version before. `from` and `to` are ready to show; null means it was not set. */
export type VersionChange = {
  field:
    | "title"
    | "description"
    | "kind"
    | "units"
    | "unit"
    | "parts"
    | "min_points"
    | "max_points"
    | "days"
    | "length_hours"
    | "negotiable"
    | "audience"
    | "priority"
    | "metrics";
  from: string | number | boolean | null;
  to: string | number | boolean | null;
};
export type RoutineVersion = {
  task_id: string;
  number: number;
  title: string;
  kind: Kind;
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
  finished: number;
  points: number | null;
  average_points: number | null;
  average_unit_points: number | null;
  average_days: number | null;
  average_bids: number | null;
  on_time: number;
  with_deadline: number;
  tracked_seconds: number;
  returns: number;
  tickets: number;
};
export type Routine = {
  schedule?: {
    frequency: "daily" | "weekly" | "monthly";
    until: string;
    next: string | null;
    status: string | null;
  };
  id: string;
  house: HouseBadge;
  name: Name;
  active: boolean;
  next_number: number;
  /** Oldest first. The list sends the last 12, one routine all of them (at most 200). */
  versions: RoutineVersion[];
  totals: RoutineTotals;
  /** The newest version when it is not finished. */
  unfinished: { task_id: string; number: number; state: Meaning } | null;
  overlap: "warn" | "block";
  can: { publish: boolean; edit: boolean };
};
export type RoutineList = { house: HouseBadge; items: Routine[]; next: string | null };
export type RoutineDetail = Routine & {
  people: { person: Person; versions: number; points: number | null }[];
};
/** The publish form, filled in from the last version. */
export type RoutineNext = {
  routine: { id: string; name: Name; number: number };
  from: { task_id: string; number: number };
  overlap: "warn" | "block";
  unfinished: Routine["unfinished"];
  title: string;
  description: string | null;
  labels: string[];
  priority: Priority | null;
  estimated_minutes: number | null;
  /** From publishing to the deadline. The form turns it into a date. */
  days: number | null;
  metrics: { metric_id: string; score: number }[];
  checklist: string[];
  files: { id: string; file_name: string; size_bytes: number }[];
  task_settings: Record<string, SettingValue>;
  kind: Kind;
  min_points: number | null;
  max_points: number | null;
  bulk: { units: number; unit: Name; least: number | null; most: number | null } | null;
  parts: {
    title: string;
    description: string | null;
    days: number | null;
    min_points: number | null;
    max_points: number | null;
  }[];
  whole_bids: boolean;
  negotiable: boolean;
  length_hours: number | null;
  audience: "house" | "teams" | "people";
  team_ids: string[];
  employee_ids: string[];
  /** What the last three finished versions really cost, newest first. Empty while hidden. */
  last_points: { number: number; points: number; unit_points: number | null }[];
  points_hidden: boolean;
};
/** The bidder's own earlier versions, newest first. Never anyone else's. */
export type OwnVersion = {
  number: number;
  points: number;
  units: number | null;
  days: number | null;
  accepted_at: string;
};
