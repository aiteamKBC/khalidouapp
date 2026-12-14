import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Exam page (spec 015): any browser, full screen, no admin shell. Its own
// exam session; a Khaliduo portal session in this tab is only offered as
// "Continue as", never signed out from here.
const StationApp = lazy(() => import("@/features/assessments/components/station/StationApp"));

export const Route = createFileRoute("/exam")({
  head: () => ({
    meta: [{ title: "Khaliduo exams" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: ExamPage,
});

function ExamPage() {
  return (
    <Suspense fallback={<p style={{ padding: 32, fontFamily: "Inter, sans-serif" }}>Loading…</p>}>
      <StationApp />
    </Suspense>
  );
}
