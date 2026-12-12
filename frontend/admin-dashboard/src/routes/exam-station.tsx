import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Shared exam device: full screen, no admin shell, no admin or portal session.
const StationApp = lazy(() => import("@/features/assessments/components/station/StationApp"));

export const Route = createFileRoute("/exam-station")({
  head: () => ({
    meta: [{ title: "Khaliduo exams" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: ExamStationPage,
});

function ExamStationPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32, fontFamily: "Inter, sans-serif" }}>Loading…</p>}>
      <StationApp />
    </Suspense>
  );
}
