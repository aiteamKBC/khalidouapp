import { createFileRoute } from "@tanstack/react-router";
import { ReviewsPage } from "@/features/auction-houses/components/ReviewsPage";
import { parseBoardSearch } from "@/features/auction-houses/model/access";

// `task` in the address opens that work, which is how a notice leads here.
export const Route = createFileRoute("/_app/auction-houses/reviews")({
  validateSearch: parseBoardSearch,
  component: function ReviewsRoute() {
    const { task } = Route.useSearch();
    return <ReviewsPage taskId={task} />;
  },
});
