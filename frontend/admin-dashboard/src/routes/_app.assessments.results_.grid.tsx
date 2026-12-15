import { createFileRoute } from "@tanstack/react-router";
import { TeamGridPage } from "@/features/assessments/components/admin/ResultsPage";

// Spec 019: the team grid, formerly a tab of Results. Same access as Results
// (the parent route guards it by the results section, the server enforces it).
export const Route = createFileRoute("/_app/assessments/results_/grid")({
  component: TeamGridPage,
});
