import { useQuery } from "@tanstack/react-query";
import * as api from "../api/performance";
import type { PageSearch } from "../model/access";
import type { Period } from "../model/types";
import { useHouseKeys } from "./keys";

/* Points are posted from other screens and by other people, so these ask again each time they open. */
const FRESH = { staleTime: 0, refetchOnWindowFocus: true } as const;

export function useLeaderboard({ period, house }: PageSearch) {
  const keys = useHouseKeys();
  return useQuery({ queryKey: keys.leaderboard({ period, house }), queryFn: ({ signal }) => api.readLeaderboard({ period, house }, signal), ...FRESH });
}
export function useStatistics({ period, house }: PageSearch) {
  const keys = useHouseKeys();
  return useQuery({ queryKey: keys.statistics({ period, house }), queryFn: ({ signal }) => api.readStatistics({ period, house }, signal), ...FRESH });
}
/** The months of one person, asked for only once the page knows whom it draws. */
export function usePersonStatistics(about: { personId: string; period: Period; houseId: string | null } | null) {
  const keys = useHouseKeys();
  return useQuery({
    queryKey: keys.personStatistics(about?.personId ?? "", about?.period ?? "", about?.houseId ?? null),
    queryFn: ({ signal }) => api.readPersonStatistics(about!.personId, { period: about!.period, ...(about!.houseId && { house: about!.houseId }) }, signal),
    enabled: about !== null,
    ...FRESH,
  });
}
