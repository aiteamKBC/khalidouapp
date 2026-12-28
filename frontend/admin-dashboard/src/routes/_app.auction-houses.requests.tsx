import { createFileRoute } from "@tanstack/react-router";
import { RequestsPage } from "@/features/auction-houses/components/RequestsPage";
import { parseBoardSearch } from "@/features/auction-houses/model/access";

// `task` in the address opens that request, which is how a notice leads here.
export const Route = createFileRoute("/_app/auction-houses/requests")({
  validateSearch: parseBoardSearch,
  component: function RequestsRoute() {
    const { task } = Route.useSearch();
    return <RequestsPage taskId={task} />;
  },
});
