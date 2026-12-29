import { createFileRoute } from "@tanstack/react-router";
import { StatisticsPage } from "@/features/auction-houses/components/StatisticsPage";
import { parsePageSearch } from "@/features/auction-houses/model/access";

export const Route = createFileRoute("/_app/auction-houses/statistics")({
  validateSearch: parsePageSearch,
  component: function StatisticsRoute() {
    const navigate = Route.useNavigate();
    return (
      <StatisticsPage
        search={Route.useSearch()}
        onSearch={(search) => void navigate({ search, replace: true, resetScroll: false })}
      />
    );
  },
});
