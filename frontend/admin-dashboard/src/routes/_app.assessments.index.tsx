import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { OverviewPage } from "@/features/assessments/components/admin/OverviewPage";
import { parseOverviewSearch, type OverviewSearch } from "@/features/assessments/model/overview";

// Spec 013 admin screen, spec 019 Overview. The parent route guards access, the
// server enforces it. Filters live in the URL: from, to, team, type (invalid
// values are dropped, so the page falls back to the last 30 days).
export const Route = createFileRoute("/_app/assessments/")({
  validateSearch: (search: Record<string, unknown>): OverviewSearch => parseOverviewSearch(search),
  component: OverviewRoute,
});

function OverviewRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <OverviewPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
