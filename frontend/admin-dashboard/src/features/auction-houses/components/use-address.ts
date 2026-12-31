import { useEffect, useRef } from "react";
import type { PageSearch } from "../model/access";
import type { Chosen, Loaded } from "../performance/parts";

const placeOf = ({ period, house }: PageSearch) => `${period ?? ""}|${house ?? ""}`;

/** The number of times the page was opened: a link to this same page with another month or house opens it anew, while
 *  the page's own changes of the address do not. */
export function useOpening(search: PageSearch, onSearch: (search: PageSearch) => void) {
  const place = placeOf(search);
  const seen = useRef(place),
    written = useRef(place),
    opening = useRef(0);
  if (seen.current !== place) {
    seen.current = place;
    if (written.current !== place) {
      written.current = place;
      opening.current += 1;
    }
  }
  return {
    opening: opening.current,
    write: (next: PageSearch) => {
      written.current = placeOf(next);
      onSearch(next);
    },
  };
}

/** Writes the month and the house that are on the page into its address, once they have arrived. */
export function useAddress(
  { data, busy, period, houseId }: Loaded<unknown> & Chosen,
  search: PageSearch,
  write: (search: PageSearch) => void,
) {
  const latest = useRef({ search, write });
  latest.current = { search, write };
  const settled = data !== null && !busy;
  useEffect(() => {
    if (!settled) return;
    const {
      search: { who, ...old },
      write: put,
    } = latest.current;
    const next = { ...(period && { period }), ...(houseId && { house: houseId }) };
    if (placeOf(old) !== placeOf(next)) put({ ...next, ...(who && { who }) });
  }, [settled, period, houseId]);
}
