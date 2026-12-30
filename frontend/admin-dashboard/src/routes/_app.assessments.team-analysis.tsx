import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { parseTeamSearch, type TeamSearch } from "@/features/assessments/model/team-analysis";

// Spec 024 phase 5: Assessments > Team analysis (HR and General Admin only; the
// parent route hides it from others and the server answers 403).
const TeamAnalysisPage = lazy(() =>
  import("@/features/assessments/components/questionnaires/team/TeamAnalysisPage").then(
    (module) => ({ default: module.TeamAnalysisPage }),
  ),
);

export const Route = createFileRoute("/_app/assessments/team-analysis")({
  validateSearch: (search: Record<string, unknown>): TeamSearch => parseTeamSearch(search),
  component: TeamAnalysisRoute,
});

function TeamAnalysisRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Suspense
      fallback={<p className="p-6 text-sm text-muted-foreground">Loading team analysis…</p>}
    >
      <TeamAnalysisPage
        search={search}
        onSearch={(next) => void navigate({ search: next, replace: true, resetScroll: false })}
      />
    </Suspense>
  );
}
