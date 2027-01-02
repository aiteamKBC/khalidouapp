import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Spec 013 H10 survey insights, loaded on demand.
const InsightsPage = lazy(() =>
  import("@/features/assessments/components/admin/InsightsPage").then((module) => ({
    default: module.InsightsPage,
  })),
);

export const Route = createFileRoute("/_app/assessments/insights")({ component: InsightsRoute });

function InsightsRoute() {
  const tx = useAdminText();
  return (
    <Suspense
      fallback={
        <p className="p-6 text-sm text-muted-foreground">{tx("Loading survey insights…")}</p>
      }
    >
      <InsightsPage />
    </Suspense>
  );
}
