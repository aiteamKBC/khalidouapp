/** Request bodies for auction houses, M1 to M5. They mirror backend/app/schemas/auction_houses.py. */
import type { Arms, Level, Name, Priority, SettingValue } from "./types";

/** `reason`: why the agreed points of the present holder change. */
export type AssignBody = {
  employee_id: string;
  points: number;
  over_limit_reason?: string;
  reason?: string;
};
export type TaskFieldsBody = {
  description?: string | null;
  start_date?: string | null;
  deadline?: string | null;
  estimated_minutes?: number | null;
  labels?: string[];
  priority?: Priority | null;
  metrics?: { metric_id: string; score: number }[];
};
export type Audience = "house" | "teams" | "people";
export type PartTermsBody = {
  title: string;
  description?: string;
  deadline?: string;
  min_points?: number;
  max_points?: number;
};
/** What bidders agree to. Whatever is left out follows the rules. `bulk` or `parts` or neither: in a bulk task
 *  the minimum and maximum are for one unit, and in a split one each part has its own. */
export type AuctionTermsBody = {
  min_points?: number;
  max_points?: number;
  bulk?: { units: number; unit: Name; least: number; most: number | null };
  parts?: PartTermsBody[];
  whole_bids?: boolean;
  length_hours?: number;
  negotiable?: boolean;
  audience?: Audience;
  team_ids?: string[];
  employee_ids?: string[];
};
export type {
  AssignRestDraft as AssignRestBody,
  AwardPartsDraft as AwardPartsBody,
  AwardUnitsDraft as AwardUnitsBody,
  RelistDraft as RelistBody,
  RestOf as DropRestBody,
} from "./types";
export type AwardBody = { bid_id: string; choice_reason?: string; over_limit_reason?: string };
/** The whole list of helpers. Whoever is left out has no share any more. */
export type SetSharesBody = {
  shares: { employee_id: string; percent: number; job: string | null }[];
  reason: string;
};
/** `step_id`: the turn on the screen, so a second press never skips the next person too. */
export type SkipStepBody = { step_id: string; reason: string };
export type DecideShareBody = { approve: boolean; reason?: string | null };
export type NewTaskBody = TaskFieldsBody & {
  title: string;
  checklist?: string[];
  depends_on?: string[];
  task_settings?: Record<string, SettingValue>;
  house_settings?: Record<string, SettingValue>;
  /** Never both: this task becomes version 1 of a new routine, or the next version of one that exists. */
  new_routine?: Name;
  next_version?: { routine_id: string; number: number; file_ids: string[] };
};
/** Exactly one of the two: given to a person, or published. */
export type CreateTaskBody = NewTaskBody & {
  deadline_time?: string;
  deliverable?: "link" | "file" | "checklist";
  repeat?: { frequency: "daily" | "weekly" | "monthly"; until: string };
  creation_token?: string;
  estimated_points?: number;
  execution_mode?: import("./plan").Execution;
  crew?: import("./plan").Crew;
} & ({ assignment: AssignBody } | { auction: AuctionTermsBody });
export type MakeRoutineBody = { name: Name };
/** Only what changes. `active` false: no new versions. */
export type RoutineUpdateBody = { name?: Name; active?: boolean };
/** `confirm_closes`: the manager has read what else this closes. */
export type ArchiveTaskBody = { reason: string; confirm_closes?: true };
/** `reason` is null when the house lets it be left out. */
export type FailTaskBody = { reason: string | null };
/** `seen`: how many strikes the form showed. Another number means someone else was first. */
export type GiveStrikeBody = {
  employee_id: string;
  house_id: string;
  task_id?: string;
  reason: string | null;
  seen: number;
};
export type CancelStrikeBody = { reason: string };
export type LiftBanBody = { note: string | null };
/** Only what changes. */
export type UpdateTaskBody = TaskFieldsBody & {
  deadline_time?: string | null;
  seen_at?: string;
  title?: string;
  /** Why the deadline or the metrics of work somebody holds change. */ reason?: string;
};

/** `manager_ids` are employees. */
export type HouseCreateBody = {
  name: Name;
  everyone: boolean;
  team_ids: string[];
  manager_ids: string[];
};
/** `unlinked_manager_ids`: accounts linked to nobody that stay managers of this house. Only ones it already has. */
export type HouseUpdateBody = Partial<HouseCreateBody> & {
  unlinked_manager_ids?: string[];
  status?: "active" | "archived";
};
export type ArmsBody = Arms;
export type SettingsBody = {
  level: Level;
  /** The house or the task. Null for the company. */
  owner_id: string | null;
  set: Record<string, SettingValue>;
  clear: string[];
  /** For the rules of a task somebody holds. */
  reason?: string;
};
