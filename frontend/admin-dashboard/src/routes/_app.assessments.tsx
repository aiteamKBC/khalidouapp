import { createFileRoute, Outlet } from "@tanstack/react-router";
import { showsAssessments, useAssessmentAccess } from "@/features/assessments/queries/access";

// Spec 013. The server enforces every rule; this only hides the section when
// the feature flag is off or the admin is neither HR nor a team leader.
export const Route = createFileRoute("/_app/assessments")({ component: AssessmentsLayout });

function AssessmentsLayout() {
  const access = useAssessmentAccess();
  if (access.isPending) {
    return <p className="p-6 text-sm text-muted-foreground">Loading assessments…</p>;
  }
  if (access.isError) {
    return (
      <div className="p-6 text-sm">
        <p>Assessments could not be loaded.</p>
        <button className="mt-2 underline" onClick={() => access.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (!showsAssessments(access.data)) {
    return <p className="p-6 text-sm text-muted-foreground">Assessments are not available.</p>;
  }
  return <Outlet />;
}
