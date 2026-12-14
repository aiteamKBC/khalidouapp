import { createFileRoute } from "@tanstack/react-router";
import { ReportPage } from "@/features/assessments/components/admin/ReportPage";

// Spec 016: one person's assessment report (employees and candidates). HR
// only; the server returns 403 to anyone else and the page says so too.
export const Route = createFileRoute("/_app/assessments/people/$employeeId/report")({
  component: AssessmentReportRoute,
});

function AssessmentReportRoute() {
  const { employeeId } = Route.useParams();
  return <ReportPage key={employeeId} employeeId={employeeId} />;
}
