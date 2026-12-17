import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { ResultsPage } from "@/features/assessments/components/admin/ResultsPage";
import { legacyResultsRedirect } from "@/features/assessments/model/admin-nav";
import { parseResultsSearch, type ResultsSearch } from "@/features/assessments/model/results-list";

// Spec 013 H9 results; the parent route guards access, the server enforces it.
// Spec 019: the team grid has its own page; old ?view=grid / ?tab=grid links go there.
// Spec 019 part C: filters, sort, page and the open person live in the URL
// (q, team, test, type, outcome, state, from, to, sort, dir, page, person);
// invalid values are dropped.
export const Route = createFileRoute("/_app/assessments/results")({
  validateSearch: (search: Record<string, unknown>): ResultsSearch => parseResultsSearch(search),
  beforeLoad: ({ search }) => {
    if (legacyResultsRedirect(search as Record<string, unknown>))
      throw redirect({ to: "/assessments/results/grid", replace: true });
  },
  component: ResultsRoute,
});

function ResultsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <ResultsPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
