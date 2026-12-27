import type { AdminStatus } from "./types";

/** The feature exists in the dashboard only for admins and for people who manage a house. */
export const showsAuctionHouses = (status: AdminStatus | undefined): boolean =>
  Boolean(status?.enabled && (status.is_admin || status.house_count > 0));

export type SettingsSearch = {
  /** Open on this house's rules, or on this task's. Neither means the company, or the first house. */
  house?: string;
  task?: string;
  /** A rule group from the catalogue, for example "award". */
  group?: string;
  /** Open the form for a new house. */
  new?: boolean;
  /** The other two settings pages, for admins. Neither means the rules. */
  view?: "crests" | "houses";
};
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);
/** Reads the settings address and drops anything it does not know. */
export function parseSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const found: SettingsSearch = {};
  const house = text(search.house), task = text(search.task), group = text(search.group);
  if (house) found.house = house;
  if (task) found.task = task;
  if (group) found.group = group;
  if (search.new === true || search.new === "true") found.new = true;
  if (search.view === "crests" || search.view === "houses") found.view = search.view;
  return found;
}
export type BoardSearch = { task?: string };
export const parseBoardSearch = (search: Record<string, unknown>): BoardSearch => {
  const task = text(search.task);
  return task ? { task } : {};
};
