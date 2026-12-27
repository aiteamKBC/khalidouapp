import { createFileRoute } from "@tanstack/react-router";
import { ComparePage } from "@/features/auction-houses/components/ComparePage";

// The underscore keeps this page from being drawn inside the redirect above it.
export const Route = createFileRoute("/_app/auction-houses/task/$taskId_/bids")({
  component: function BidsRoute() {
    const { taskId } = Route.useParams();
    return <ComparePage key={taskId} taskId={taskId} />;
  },
});
