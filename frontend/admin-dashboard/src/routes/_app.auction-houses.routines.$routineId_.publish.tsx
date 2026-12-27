import { createFileRoute } from "@tanstack/react-router";
import { NextVersionPage } from "@/features/auction-houses/components/TaskFormPage";

// The underscore keeps this page from being drawn inside the results. The address is /auction-houses/routines/{id}/publish.
export const Route = createFileRoute("/_app/auction-houses/routines/$routineId_/publish")({
  component: function PublishVersionRoute() {
    const { routineId } = Route.useParams();
    return <NextVersionPage key={routineId} routineId={routineId} />;
  },
});
