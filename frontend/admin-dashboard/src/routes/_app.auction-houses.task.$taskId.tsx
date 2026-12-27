import { createFileRoute } from "@tanstack/react-router";
import { OpenTask } from "@/features/auction-houses/components/OpenTask";

// Notifications carry only the task. This finds its house and opens it on that board.
export const Route = createFileRoute("/_app/auction-houses/task/$taskId")({
  component: function OpenTaskRoute() {
    const { taskId } = Route.useParams();
    return <OpenTask key={taskId} taskId={taskId} />;
  },
});
