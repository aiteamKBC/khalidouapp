import { createFileRoute } from "@tanstack/react-router";
import { RoutinesPage } from "@/features/auction-houses/components/RoutinesPage";

export const Route = createFileRoute("/_app/auction-houses/$houseId_/routines")({
  component: function RoutinesRoute() {
    const { houseId } = Route.useParams();
    return <RoutinesPage key={houseId} houseId={houseId} />;
  },
});
