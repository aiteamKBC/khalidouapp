import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Spec 013 L4/H5 test editor. The editor is heavy, so it loads on demand.
const TestEditorPage = lazy(() =>
  import("@/features/assessments/components/admin/TestEditorPage").then((module) => ({
    default: module.TestEditorPage,
  })),
);

export const Route = createFileRoute("/_app/assessments/bank/$instrumentId")({
  component: TestEditorRoute,
});

function TestEditorRoute() {
  const tx = useAdminText();
  const { instrumentId } = Route.useParams();
  return (
    <Suspense
      fallback={<p className="p-6 text-sm text-muted-foreground">{tx("Loading the editor…")}</p>}
    >
      <TestEditorPage key={instrumentId} instrumentId={instrumentId} />
    </Suspense>
  );
}
