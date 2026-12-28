import { calm } from "../kit/hero";
import type { PageSearch } from "../model/access";
import { explain } from "../model/messages";
import { pickedOf } from "../model/performance";
import { Statistics } from "../performance/Statistics";
import { usePersonStatistics, useStatistics } from "../queries/performance";
import { PerformanceTop } from "./performance-links";
import { useShown } from "./use-shown";

type Props = { search: PageSearch; onSearch: (search: PageSearch) => void };

/** Everyone against the average, and the months of the person picked from the faces, the bars or the table. */
export function StatisticsPage({ search, onSearch }: Props) {
  const shown = useShown(useStatistics(search), search, onSearch);
  const { data } = shown;
  const picked = data && pickedOf(data.rows, search.who ?? null);
  const months = usePersonStatistics(data && picked && { personId: picked.person.id, period: data.period, houseId: data.house_id });
  const pick = (who: string) => {
    onSearch({ ...search, who });
    // The person is drawn between the bars and the table, so whoever presses a name is taken there.
    requestAnimationFrame(() => document.querySelector(".statistics-page .person")?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }));
  };
  return (
    <Statistics {...shown} exportable who={search.who ?? null} onWho={pick} top={<PerformanceTop here="statistics" search={search} />}
      person={{ data: months.data ?? null, trouble: months.error ? explain(months.error) : null, busy: false, onRetry: () => void months.refetch() }} />
  );
}
