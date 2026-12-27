/** Request bodies for auction houses, M1. They mirror backend/app/schemas/auction_houses.py. */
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
export type CreateTaskBody = TaskFieldsBody &
  AssignBody & {
    title: string;
    checklist?: string[];
    depends_on?: string[];
    task_settings?: Record<string, SettingValue>;
    house_settings?: Record<string, SettingValue>;
  };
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
