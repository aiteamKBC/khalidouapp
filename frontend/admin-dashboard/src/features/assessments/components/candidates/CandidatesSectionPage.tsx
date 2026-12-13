import { canManageCandidates } from "../../model/candidate-view";
import { scopeLabel } from "../../model/admin-access";
import { useAssessmentAccess } from "../../queries/access";
import { AssessmentsPage } from "../admin/AdminParts";
import { AddCandidateButton } from "./AddCandidateDialog";
import { CandidatesBoard } from "./CandidatesList";

/** Assessments > Candidates: HR manages; a team leader reads his teams' candidates. */
export function CandidatesSectionPage() {
  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  return (
    <AssessmentsPage
      title="Candidates"
      description={
        hr
          ? "Job candidates tested at an exam device during their interview. They are not staff and never see a score."
          : `${scopeLabel(access)}. Candidates who applied to your teams and their exam results. Only HR can change anything.`
      }
      actions={hr ? <AddCandidateButton /> : undefined}
    >
      <CandidatesBoard />
    </AssessmentsPage>
  );
}
