import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute, Link, Outlet, useLocation } from "@tanstack/react-router";
import { sectionForPath, sectionVisible } from "@/features/assessments/model/admin-access";
import { candidatesEnabled } from "@/features/assessments/model/candidate-view";
import { showsAssessments, useAssessmentAccess } from "@/features/assessments/queries/access";

// Spec 013. The server enforces every rule; this only hides the section when
// the feature flag is off or the admin is neither HR nor a team leader.
export const Route = createFileRoute("/_app/assessments")({ component: AssessmentsLayout });

function AssessmentsLayout() {
  const tx = useAdminText();
  const access = useAssessmentAccess();
  const { pathname } = useLocation();
  if (access.isPending) {
    return <p className="p-6 text-sm text-muted-foreground">{tx("Loading assessments…")}</p>;
  }
  if (access.isError) {
    return (
      <div className="p-6 text-sm">
        <p>{tx("Assessments could not be loaded.")}</p>
        <button className="mt-2 underline" onClick={() => access.refetch()}>
          {tx("Try again")}
        </button>
      </div>
    );
  }
  if (!showsAssessments(access.data)) {
    return (
      <p className="p-6 text-sm text-muted-foreground">{tx("Assessments are not available.")}</p>
    );
  }
  // A typed or bookmarked link to a section this admin cannot use: say so calmly
  // instead of mounting the page and showing a failed request.
  const section = sectionForPath(pathname);
  if (section?.candidates && !candidatesEnabled(access.data)) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {tx("Candidate assessments are switched off for this company.")}
      </p>
    );
  }
  if (section && !sectionVisible(access.data, section)) {
    return (
      <div className="p-6">
        <div className="max-w-xl rounded-lg border bg-card p-5 text-sm">
          <h1 className="text-base font-semibold">
            {tx.label(section.label)} {tx("is for HR")}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {tx("This part of Assessments is managed by HR. Your sections are on the overview.")}
          </p>
          <Link to="/assessments" className="mt-3 inline-block font-medium underline">
            {tx("Go to the assessments overview")}
          </Link>
        </div>
      </div>
    );
  }
  return <Outlet />;
}
