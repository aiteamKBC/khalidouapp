import type { Leaderboard, Period, PersonStatistics, Statistics } from "../model/types";
import { get, part } from "./http";

type About = { period?: Period; house?: string };
const about = ({ period, house }: About) => {
  const query = new URLSearchParams({
    ...(period && { period }),
    ...(house && { house_id: house }),
  }).toString();
  return query && `?${query}`;
};
export const readLeaderboard = (what: About, signal?: AbortSignal) =>
  get<Leaderboard>(`/leaderboard${about(what)}`, signal);
export const readStatistics = (what: About, signal?: AbortSignal) =>
  get<Statistics>(`/statistics${about(what)}`, signal);
/** Twelve months of one person. */
export const readPersonStatistics = (personId: string, what: About, signal?: AbortSignal) =>
  get<PersonStatistics>(`/statistics/${part(personId)}${about(what)}`, signal);
