import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { JobDescriptionsPage } from "@/features/job-descriptions/components/admin/JobDescriptionsPage";
import { parseJdSearch, type JdSearch } from "@/features/job-descriptions/model/list-search";

// Spec 022: People > Job descriptions (HR and general admin; the page says so
// to anyone else and the server answers 403). Not nested in the People page
// (it has no outlet). q, state, department, team, view and page live in the
// URL; invalid values are dropped.
export const Route = createFileRoute("/_app/people_/job-descriptions/")({
  validateSearch: (search: Record<string, unknown>): JdSearch => parseJdSearch(search),
  component: JobDescriptionsRoute,
});

function JobDescriptionsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <JobDescriptionsPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
