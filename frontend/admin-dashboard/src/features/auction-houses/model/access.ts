import type { AdminStatus } from "./types";

/** The feature exists in the dashboard only for admins and for people who manage a house. */
export const showsAuctionHouses = (status: AdminStatus | undefined): boolean =>
  Boolean(status?.enabled && (status.is_admin || status.house_count > 0));
/** The queue of work to accept. A named acceptor has it without managing any house. */
export const showsReviews = (status: AdminStatus | undefined): boolean => Boolean(status?.enabled && status.reviews);
/** Strikes and bans, for whoever runs a house while the company uses them. */
export const showsStrikes = (status: AdminStatus | undefined): boolean => showsAuctionHouses(status) && Boolean(status?.strikes);
/** This account sees the review page and nothing else of the section. */
export const reviewsOnly = (status: AdminStatus | undefined): boolean => showsReviews(status) && !showsAuctionHouses(status);

export type Entry = { kind: "open" } | { kind: "reviews"; task?: string } | { kind: "missing" };
/** What an address inside the section leads to. An account that only accepts work is taken to the review page
 *  from the section's front door and from a notice about a task; every other address does not exist for it. */
export function entryTo(status: AdminStatus, pathname: string): Entry {
  if (showsAuctionHouses(status)) return { kind: "open" };
  if (!reviewsOnly(status)) return { kind: "missing" };
  const rest = pathname.replace(/\/+$/, "").split("/auction-houses").at(-1)!;
  if (rest === "/reviews") return { kind: "open" };
  if (rest === "") return { kind: "reviews" };
  const task = /^\/task\/([^/]+)$/.exec(rest)?.[1];
  return task ? { kind: "reviews", task: decodeURIComponent(task) } : { kind: "missing" };
}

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
/** The board and the review page both open one task from their address. */
export type BoardSearch = { task?: string };
export const parseBoardSearch = (search: Record<string, unknown>): BoardSearch => {
  const task = text(search.task);
  return task ? { task } : {};
};
/** The leaderboard and the statistics: the month (`yyyy-mm` or `all`; none is this month), the house (none is all of
 *  them) and, on the statistics, whose months are drawn. In the address, so a view can be sent to someone. */
export type PageSearch = { period?: string; house?: string; who?: string };
export function parsePageSearch(search: Record<string, unknown>): PageSearch {
  const found: PageSearch = {};
  const period = text(search.period), house = text(search.house), who = text(search.who);
  if (period && /^(all|\d{4}-(0[1-9]|1[0-2]))$/.test(period)) found.period = period;
  if (house) found.house = house;
  if (who) found.who = who;
  return found;
}
/** What to leave out of the address when the server refuses it: an old link to a house that is gone, or a month that
 *  has not come. Null: the refusal has another reason, and is shown. */
export function withoutRefused(search: PageSearch, code: string): PageSearch | null {
  const { period, house, ...rest } = search;
  if (code === "HOUSE_NOT_FOUND" && house) return { ...rest, ...(period && { period }) };
  if (code === "BAD_PERIOD" && period) return { ...rest, ...(house && { house }) };
  return null;
}
