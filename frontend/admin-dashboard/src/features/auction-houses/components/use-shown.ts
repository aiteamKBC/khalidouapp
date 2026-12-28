import { useEffect, useRef } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { withoutRefused, type PageSearch } from "../model/access";
import { explain } from "../model/messages";
import { HouseError, type PeriodInfo } from "../model/types";
import type { Chosen, Loaded } from "../performance/parts";

type Answer = PeriodInfo & { house_id: string | null };

/** The month and the house from the address, and the answer to them. While another month is on its way the last one
 *  stays, and when it cannot be had the page says so above the month it still shows. */
export function useShown<T extends Answer>(query: UseQueryResult<T>, search: PageSearch, onSearch: (search: PageSearch) => void): Loaded<T> & Chosen {
  const last = useRef<T | null>(null);
  if (query.data) last.current = query.data;
  const shown = last.current;
  const code = query.error instanceof HouseError ? query.error.code : null;
  const change = useRef(onSearch);
  change.current = onSearch;
  useEffect(() => {
    const rest = code && withoutRefused(search, code);
    if (rest) change.current(rest);
  }, [code, search]);

  const stayed = query.isError && !query.data && shown;
  const period = stayed ? shown.period : (search.period ?? null), houseId = stayed ? shown.house_id : (search.house ?? null);
  const ask = (next: { period: string | null; houseId: string | null }) =>
    change.current({ ...(next.period && next.period !== shown?.now && { period: next.period }), ...(next.houseId && { house: next.houseId }), ...(search.who && { who: search.who }) });
  return {
    data: shown, trouble: query.error ? explain(query.error) : null, busy: query.isPending && shown !== null, onRetry: () => void query.refetch(),
    period, houseId,
    // Whoever has this page in the dashboard may always see their houses together.
    everyHouse: true,
    onPeriod: (next) => ask({ period: next, houseId }),
    onHouse: (next) => ask({ period, houseId: next }),
  };
}
