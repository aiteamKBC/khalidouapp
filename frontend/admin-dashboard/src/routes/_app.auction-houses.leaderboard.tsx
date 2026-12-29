import { createFileRoute } from "@tanstack/react-router";
import { LeaderboardPage } from "@/features/auction-houses/components/LeaderboardPage";
import { parsePageSearch } from "@/features/auction-houses/model/access";

export const Route = createFileRoute("/_app/auction-houses/leaderboard")({
  validateSearch: parsePageSearch,
  component: function LeaderboardRoute() {
    const navigate = Route.useNavigate();
    return (
      <LeaderboardPage
        search={Route.useSearch()}
        onSearch={(search) => void navigate({ search, replace: true, resetScroll: false })}
      />
    );
  },
});
