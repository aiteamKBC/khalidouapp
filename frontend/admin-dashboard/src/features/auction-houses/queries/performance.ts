import { useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as api from "../api/performance";
import type { Period, PersonStatistics } from "../model/types";
import type { Load } from "../performance/usePerformance";
import type { Leaderboard, Statistics } from "../model/types";
import { useHouseKeys } from "./keys";

/** The three calls of the leaderboard and the statistics, for `useAsked` and `usePerson`, which need them to stay the
 *  same from one drawing to the next. Points are posted by other people and on other screens, so an answer is never
 *  taken from an earlier visit; and a month that was left before it arrived is not waited for. */
export function usePerformanceCalls() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const latest = useRef(keys);
  latest.current = keys;
  // Another account starts over with its own calls.
  const who = keys.root.join("|");
  return useMemo(() => {
    const about = (period: Period | undefined, houseId: string | null) => ({
      ...(period && { period }),
      ...(houseId && { house: houseId }),
    });
    const leaderboard: Load<Leaderboard> = (period, houseId) => {
      const queryKey = latest.current.leaderboard;
      void client.cancelQueries({ queryKey });
      return client.fetchQuery({
        queryKey: [...queryKey, period ?? "now", houseId],
        queryFn: ({ signal }) => api.readLeaderboard(about(period, houseId), signal),
        staleTime: 0,
      });
    };
    const statistics: Load<Statistics> = (period, houseId) => {
      const queryKey = latest.current.statistics;
      void client.cancelQueries({ queryKey });
      return client.fetchQuery({
        queryKey: [...queryKey, period ?? "now", houseId],
        queryFn: ({ signal }) => api.readStatistics(about(period, houseId), signal),
        staleTime: 0,
      });
    };
    const person = (
      personId: string,
      period: Period,
      houseId: string | null,
    ): Promise<PersonStatistics> =>
      client.fetchQuery({
        queryKey: [...latest.current.personStatistics, personId, period, houseId],
        queryFn: ({ signal }) => api.readPersonStatistics(personId, about(period, houseId), signal),
        staleTime: 0,
      });
    return { leaderboard, statistics, person };
    // `who` stands for the keys, which are new objects each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, who]);
}
