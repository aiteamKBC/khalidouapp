import { createFileRoute } from "@tanstack/react-router";
import { HouseColumnPage } from "@/features/auction-houses/components/HouseColumnPage";
import { parseBoardSearch } from "@/features/auction-houses/model/access";
import { parseColumnSearch } from "@/features/auction-houses/model/column-page";

// The underscore keeps this page from being drawn inside the board. The view, the search, the filters and the order are
// in the address, so a link opens the same page. The address is /auction-houses/{id}/column/{column}.
export const Route = createFileRoute("/_app/auction-houses/$houseId_/column/$columnId")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...parseColumnSearch(search),
    ...parseBoardSearch(search),
  }),
  component: function ColumnRoute() {
    const { houseId, columnId } = Route.useParams();
    const { task, ...search } = Route.useSearch();
    return (
      <HouseColumnPage
        key={`${houseId}/${columnId}`}
        houseId={houseId}
        columnId={columnId}
        search={search}
        taskId={task}
      />
    );
  },
});
