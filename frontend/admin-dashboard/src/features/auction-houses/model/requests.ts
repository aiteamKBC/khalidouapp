/** Request bodies for auction houses, M1 to M3. They mirror backend/app/schemas/auction_houses.py. */
import type { Arms, Level, Name, Priority, SettingValue } from "./types";

export type AssignBody = { employee_id: string; points: number; over_limit_reason?: string };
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
/** What bidders agree to. Whatever is left out follows the rules. */
export type AuctionTermsBody = {
  min_points?: number;
  max_points?: number;
  length_hours?: number;
  negotiable?: boolean;
  audience?: Audience;
  team_ids?: string[];
  employee_ids?: string[];
};
export type AwardBody = { bid_id: string; choice_reason?: string; over_limit_reason?: string };
/** The whole list of helpers. Whoever is left out has no share any more. */
export type SetSharesBody = { shares: { employee_id: string; percent: number; job: string | null }[]; reason: string };
/** `step_id`: the turn on the screen, so a second press never skips the next person too. */
export type SkipStepBody = { step_id: string; reason: string };
export type DecideShareBody = { approve: boolean; reason?: string | null };
export type NewTaskBody = TaskFieldsBody & {
  title: string;
  checklist?: string[];
  depends_on?: string[];
  task_settings?: Record<string, SettingValue>;
  house_settings?: Record<string, SettingValue>;
};
/** Exactly one of the two: given to a person, or published. */
export type CreateTaskBody = NewTaskBody & ({ assignment: AssignBody } | { auction: AuctionTermsBody });
/** Only what changes. */
export type UpdateTaskBody = TaskFieldsBody & { title?: string };

export type HouseCreateBody = { name: Name; everyone: boolean; team_ids: string[]; manager_ids: string[] };
export type HouseUpdateBody = Partial<HouseCreateBody> & { status?: "active" | "archived" };
export type ArmsBody = Arms;
export type SettingsBody = {
  level: Level;
  /** The house or the task. Null for the company. */
  owner_id: string | null;
  set: Record<string, SettingValue>;
  clear: string[];
};
