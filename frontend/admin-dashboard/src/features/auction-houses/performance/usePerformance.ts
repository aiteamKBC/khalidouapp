import { useCallback, useEffect, useRef, useState } from "react";
import { explain, toHouseError } from "../model/errors";
import { mayJoin, type Asked } from "../model/performance";
import type { HouseBadge, Name, Period, PeriodInfo, PersonStatistics } from "../model/types";
import type { Chosen, Loaded } from "./parts";

type Answer = PeriodInfo & { houses: HouseBadge[]; house_id: string | null };
type Question = { period: Asked | null; houseId: string | null };
/** `null` as a period: whatever month it is now, so a page left open moves on with the calendar. */
export type Load<T> = (period: Period | "all" | undefined, houseId: string | null) => Promise<T>;

/** One page about a month and a house. The title of the month and the numbers under it always belong together: when a
 *  change of month fails, the page returns to the one it shows and "Try again" asks for the failed one again.
 *  `start`: what an address asked for; when that house or month is refused, the page opens on this month instead.
 *  Keep `load` stable; a new one starts over with the first house, in the same month. */
export function useAsked<T extends Answer>(
  load: Load<T>,
  active: boolean,
  start?: Question & { everyHouse: boolean },
): Loaded<T> & Chosen & { refresh: () => void } {
  const [first] = useState<Question>(() => ({
    period: start?.period ?? null,
    houseId: start?.houseId ?? null,
  }));
  const [shown, setShown] = useState<{ data: T; question: Question } | null>(null);
  const [asking, setAsking] = useState<Question | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [everyHouse, setEveryHouse] = useState(start?.everyHouse ?? false);
  const failed = useRef<Question | null>(null);
  const ticket = useRef(0);
  const read = useRef<Load<T> | null>(null);
  const current = useRef(shown);
  current.current = shown;

  const ask = useCallback(
    async (question: Question, quiet = false) => {
      const turn = ++ticket.current;
      if (!quiet) {
        setAsking(question);
        setTrouble(null);
      }
      try {
        const data = await load(question.period ?? undefined, question.houseId);
        if (turn !== ticket.current) return;
        failed.current = null;
        setEveryHouse((known) => mayJoin(data, question.houseId, known));
        // Someone who may not see all houses as one gets the first of theirs, and stays there.
        setShown({ data, question: { period: question.period, houseId: data.house_id } });
        setTrouble(null);
        setAsking(null);
      } catch (error) {
        if (turn !== ticket.current) return;
        // The house on the page was archived or closed to this reader: go on with what is left.
        if (quiet && question.houseId !== null && toHouseError(error).code === "HOUSE_NOT_FOUND")
          return void ask({ ...question, houseId: null });
        if (
          !current.current &&
          (question.period !== null || question.houseId !== null) &&
          ["HOUSE_NOT_FOUND", "BAD_PERIOD"].includes(toHouseError(error).code)
        )
          return void ask({ period: null, houseId: null });
        failed.current = question;
        setTrouble(explain(error));
        setAsking(null);
      }
    },
    [load],
  );

  useEffect(() => {
    if (!active || read.current === load) return;
    const again = read.current !== null;
    read.current = load;
    const period = again ? (current.current?.question.period ?? null) : null;
    if (again) {
      setShown(null);
      setEveryHouse(false);
    }
    void ask(again ? { period, houseId: null } : first);
  }, [active, load, ask, first]);

  const question = asking ?? shown?.question ?? first;
  return {
    data: shown?.data ?? null,
    trouble,
    busy: asking !== null && shown !== null,
    onRetry: () => void ask(failed.current ?? question),
    refresh: () => {
      if (shown && !asking && !failed.current) void ask(shown.question, true);
    },
    period: question.period,
    houseId: question.houseId,
    everyHouse,
    onPeriod: (period) =>
      void ask({ ...question, period: period === shown?.data.now ? null : period }),
    onHouse: (houseId) => void ask({ ...question, houseId }),
  };
}

/** The twelve months of one person, for the page they are drawn on. Null: nobody is picked. `version` is the page's
 *  data, so a refreshed page refreshes the drawing too. */
export function usePerson(
  load: (
    personId: string,
    period: Period | "all",
    houseId: string | null,
  ) => Promise<PersonStatistics>,
  personId: string | null,
  period: Asked | null,
  houseId: string | null,
  version: unknown,
): Loaded<PersonStatistics> {
  const key = personId && period && `${personId}|${period}|${houseId}`;
  const [answer, setAnswer] = useState<{ key: string; data: PersonStatistics } | null>(null);
  const [trouble, setTrouble] = useState<{ key: string; name: Name } | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!personId || !period || !key) return;
    let gone = false;
    load(personId, period, houseId).then(
      (data) => {
        if (!gone) {
          setAnswer({ key, data });
          setTrouble(null);
        }
      },
      (error) => {
        if (!gone) setTrouble({ key, name: explain(error) });
      },
    );
    return () => {
      gone = true;
    };
  }, [load, key, personId, period, houseId, version, again]);
  return {
    data: answer?.key === key ? answer!.data : null,
    trouble: trouble?.key === key ? trouble!.name : null,
    busy: false,
    onRetry: () => {
      setTrouble(null);
      setAgain((n) => n + 1);
    },
  };
}
