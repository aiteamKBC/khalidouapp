import { createFileRoute, Navigate } from "@tanstack/react-router";
import { groupRedirectTarget } from "@/features/assessments/model/admin-nav";
import { useAssessmentAccess } from "@/features/assessments/queries/access";

// Spec 019: the Exams group has no page of its own; open its first page this
// admin may see (the parent layout has already loaded the access).
export const Route = createFileRoute("/_app/assessments/exams")({ component: GroupRedirect });

function GroupRedirect() {
  const access = useAssessmentAccess();
  return <Navigate to={groupRedirectTarget("exams", access.data)} replace />;
}
