/** The rules: what can be set, where, and what changed (contract-m1.md). Import these from `types.ts`. */
import type { Column, HouseBadge, Level, Meaning, Name } from "./types.ts";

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
  /** Accounts that run this house (or, for the company, any house) and are linked to no employee record. */
  unlinked: { id: string; name: string; role: "manager" | "admin" }[];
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
