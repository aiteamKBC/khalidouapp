import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import {
  parseInsightsSearch,
  type InsightsSearch,
} from "@/features/assessments/model/questionnaire-insights";

// Spec 013 H10 and spec 024: survey insights, loaded on demand. The source,
// month, comparison, answers, questionnaire and group live in the URL.
const InsightsPage = lazy(() =>
  import("@/features/assessments/components/admin/InsightsPage").then((module) => ({
    default: module.InsightsPage,
  })),
);

export const Route = createFileRoute("/_app/assessments/insights")({
  validateSearch: (search: Record<string, unknown>): InsightsSearch => parseInsightsSearch(search),
  component: InsightsRoute,
});

function InsightsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Suspense
      fallback={<p className="p-6 text-sm text-muted-foreground">Loading survey insights…</p>}
    >
      <InsightsPage
        search={search}
        onSearch={(next) => void navigate({ search: next, replace: true, resetScroll: false })}
      />
    </Suspense>
  );
}
