import { TaskJournal } from "./TaskJournal";
import { useText } from "../kit/i18n";
import { useQuietRefresh } from "../employee/useQuietRefresh";
import { calm } from "../kit/hero";
import type { PageSearch } from "../model/access";
import { pickedOf } from "../model/performance";
import { Statistics } from "../performance/Statistics";
import { useAsked, usePerson } from "../performance/usePerformance";
import { LIVE_EVERY } from "../queries/houses";
import { usePerformanceCalls } from "../queries/performance";
import { PerformanceTop } from "./performance-links";
import { useAddress, useOpening } from "./use-address";

type Props = { search: PageSearch; onSearch: (search: PageSearch) => void };

/** Everyone against the average, and the months of the person picked from the faces, the bars or the table. */
export function StatisticsPage({ search, onSearch }: Props) {
  const { opening, write } = useOpening(search, onSearch);
  return <Opened key={opening} search={search} onSearch={write} />;
}

function Opened({ search, onSearch }: Props) {
  const { t } = useText();
  const calls = usePerformanceCalls();
  const { refresh, ...asked } = useAsked(calls.statistics, true, {
    period: search.period ?? null,
    houseId: search.house ?? null,
    everyHouse: true,
  });
  useAddress(asked, search, onSearch);
  useQuietRefresh(refresh, LIVE_EVERY, true);
  const { data } = asked;
  const who = search.who ?? null;
  const picked = data && pickedOf(data.rows, who);
  const person = usePerson(
    calls.person,
    picked?.person.id ?? null,
    data?.period ?? null,
    data?.house_id ?? null,
    data,
  );
  const pick = (id: string) => {
    onSearch({ ...search, who: id });
    // The person is drawn between the bars and the table, so whoever presses a name is taken there.
    requestAnimationFrame(() =>
      document
        .querySelector(".statistics-page .person")
        ?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }),
    );
  };
  return (
    <>
      <Statistics
        {...asked}
        exportable
        who={who}
        onWho={pick}
        person={person}
        top={<PerformanceTop here="statistics" search={search} />}
      />
      {data && (
        <TaskJournal
          key={[data.house_id, data.period, who].join("/")}
          ar={t("en", "ar") === "ar"}
          house={data.house_id ?? undefined}
          employee={who ?? undefined}
          period={data.period}
        />
      )}
    </>
  );
}
