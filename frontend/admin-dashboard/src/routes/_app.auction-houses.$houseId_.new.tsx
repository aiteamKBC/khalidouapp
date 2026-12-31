import { createFileRoute } from "@tanstack/react-router";
import { TaskFormPage } from "@/features/auction-houses/components/TaskFormPage";

// The underscore keeps this page from being drawn inside the board. The address is /auction-houses/{id}/new.
export const Route = createFileRoute("/_app/auction-houses/$houseId_/new")({
  component: function NewTaskRoute() {
    const { houseId } = Route.useParams();
    return <TaskFormPage key={houseId} houseId={houseId} />;
  },
});
