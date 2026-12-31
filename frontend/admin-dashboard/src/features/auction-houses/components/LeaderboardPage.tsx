import { useQuietRefresh } from "../employee/useQuietRefresh";
import type { PageSearch } from "../model/access";
import { Leaderboard } from "../performance/Leaderboard";
import { useAsked } from "../performance/usePerformance";
import { LIVE_EVERY } from "../queries/houses";
import { usePerformanceCalls } from "../queries/performance";
import { PerformanceTop } from "./performance-links";
import { useAddress, useOpening } from "./use-address";

type Props = { search: PageSearch; onSearch: (search: PageSearch) => void };

export function LeaderboardPage({ search, onSearch }: Props) {
  const { opening, write } = useOpening(search, onSearch);
  return <Opened key={opening} search={search} onSearch={write} />;
}

function Opened({ search, onSearch }: Props) {
  // Whoever has this page in the dashboard may always see their houses together.
  const { refresh, ...asked } = useAsked(usePerformanceCalls().leaderboard, true, {
    period: search.period ?? null,
    houseId: search.house ?? null,
    everyHouse: true,
  });
  useAddress(asked, search, onSearch);
  useQuietRefresh(refresh, LIVE_EVERY, true);
  return (
    <Leaderboard
      {...asked}
      exportable
      top={<PerformanceTop here="leaderboard" search={search} />}
    />
  );
}
