import { useCallback, useState, type ReactNode } from "react";
import { toHouseError } from "../model/errors";
import { pickedOf } from "../model/performance";
import type { EmployeeClient, Period } from "../model/types";
import { Leaderboard } from "../performance/Leaderboard";
import { Statistics } from "../performance/Statistics";
import { useAsked, usePerson } from "../performance/usePerformance";
import { useQuietRefresh } from "./useQuietRefresh";

const EVERY = 300_000;

/** The month and the house stay while another view is open. The page itself is drawn anew, so its stage rises once
 *  each time it is opened. */
export function LeaderboardView({
  client,
  active,
  tabs,
  toasts,
}: {
  client: EmployeeClient;
  active: boolean;
  tabs: ReactNode;
  toasts: ReactNode;
}) {
  const load = useCallback(
    (period: Period | "all" | undefined, houseId: string | null) =>
      client.leaderboard(period ?? null, houseId),
    [client],
  );
  const { refresh, ...asked } = useAsked(load, active);
  useQuietRefresh(refresh, EVERY, active);
  return active ? (
    <>
      <Leaderboard {...asked} top={tabs} />
      {toasts}
    </>
  ) : null;
}

/** The reader's own numbers, and everyone's where a house shows them. */
export function StatisticsView({
  client,
  active,
  all,
  tabs,
  toasts,
}: {
  client: EmployeeClient;
  active: boolean;
  all: boolean;
  tabs: ReactNode;
  toasts: ReactNode;
}) {
  const [wide, setWide] = useState(false);
  /** Houses may show everyone's statistics and keep the page about oneself off. */
  const [ownClosed, setOwnClosed] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  const everyone = all && (wide || ownClosed);
  const load = useCallback(
    async (period: Period | "all" | undefined, houseId: string | null) => {
      try {
        return await client.statistics(period ?? null, houseId, everyone);
      } catch (error) {
        if (everyone || !all || toHouseError(error).code !== "NOT_FOUND") throw error;
        setOwnClosed(true);
        // The question is asked again, about everyone; this one has no answer.
        return new Promise<never>(() => {});
      }
    },
    [client, all, everyone],
  );
  const { refresh, ...asked } = useAsked(load, active);
  useQuietRefresh(refresh, EVERY, active);
  const { data } = asked;
  const timeline = useCallback(
    (personId: string, period: Period | "all", houseId: string | null) =>
      client.personStatistics(personId, period, houseId),
    [client],
  );
  const person = usePerson(
    timeline,
    data && (pickedOf(data.rows, who)?.person.id ?? null),
    data && data.period,
    data && data.house_id,
    data,
  );
  return active ? (
    <>
      <Statistics
        {...asked}
        own={!everyone}
        who={who}
        onWho={setWho}
        person={person}
        top={tabs}
        {...(all && !ownClosed ? { everyone: { on: wide, onChange: setWide } } : {})}
      />
      {toasts}
    </>
  ) : null;
}
