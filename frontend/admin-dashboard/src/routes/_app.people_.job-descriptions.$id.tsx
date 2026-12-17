import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { JobDescriptionDetailPage } from "@/features/job-descriptions/components/admin/JobDescriptionDetailPage";
import {
  parseDetailSearch,
  type DetailSearch,
} from "@/features/job-descriptions/model/detail-search";

// Spec 022: one job description: editor, preview, versions, timeline. The
// version shown and the editor/preview mode live in the URL (v, mode).
export const Route = createFileRoute("/_app/people_/job-descriptions/$id")({
  validateSearch: (search: Record<string, unknown>): DetailSearch => parseDetailSearch(search),
  component: JobDescriptionDetailRoute,
});

function JobDescriptionDetailRoute() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <JobDescriptionDetailPage
      key={id}
      id={id}
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
