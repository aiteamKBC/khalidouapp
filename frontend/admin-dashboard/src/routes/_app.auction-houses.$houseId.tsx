import { createFileRoute } from "@tanstack/react-router";
import { HouseBoardPage } from "@/features/auction-houses/components/HouseBoardPage";
import { parseBoardSearch } from "@/features/auction-houses/model/access";

// `task` in the address opens that task, so it can be linked to and Back closes it.
export const Route = createFileRoute("/_app/auction-houses/$houseId")({
  validateSearch: parseBoardSearch,
  component: function BoardRoute() {
    const { houseId } = Route.useParams();
    const { task } = Route.useSearch();
    return <HouseBoardPage key={houseId} houseId={houseId} taskId={task} />;
  },
});
