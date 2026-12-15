import { createFileRoute, redirect } from "@tanstack/react-router";
import { ResultsPage } from "@/features/assessments/components/admin/ResultsPage";
import { legacyResultsRedirect } from "@/features/assessments/model/admin-nav";

// Spec 013 H9 results; the parent route guards access, the server enforces it.
// Spec 019: the team grid has its own page; old ?view=grid / ?tab=grid links go there.
export const Route = createFileRoute("/_app/assessments/results")({
  beforeLoad: ({ search }) => {
    if (legacyResultsRedirect(search as Record<string, unknown>))
      throw redirect({ to: "/assessments/results/grid", replace: true });
  },
  component: ResultsPage,
});
