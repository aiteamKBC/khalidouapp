import { createFileRoute } from "@tanstack/react-router";
import { RoutinePage } from "@/features/auction-houses/components/RoutinePage";

export const Route = createFileRoute("/_app/auction-houses/routines/$routineId")({
  component: function RoutineRoute() {
    const { routineId } = Route.useParams();
    return <RoutinePage key={routineId} routineId={routineId} />;
  },
});
