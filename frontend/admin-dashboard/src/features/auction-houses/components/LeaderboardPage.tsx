import type { PageSearch } from "../model/access";
import { Leaderboard } from "../performance/Leaderboard";
import { useLeaderboard } from "../queries/performance";
import { PerformanceTop } from "./performance-links";
import { useShown } from "./use-shown";

type Props = { search: PageSearch; onSearch: (search: PageSearch) => void };

export function LeaderboardPage({ search, onSearch }: Props) {
  const shown = useShown(useLeaderboard(search), search, onSearch);
  return <Leaderboard {...shown} top={<PerformanceTop here="leaderboard" search={search} />} />;
}
