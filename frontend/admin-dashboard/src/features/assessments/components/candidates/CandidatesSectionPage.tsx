import { canManageCandidates } from "../../model/candidate-view";
import { useAssessmentAccess } from "../../queries/access";
import { canExport } from "../../model/exports";
import type { CandidatesSearch } from "../../model/candidates-list";
import { pickAdminStrings, useAdminLanguage } from "../../i18n/admin";
import { candidatesAr } from "../../i18n/admin-candidates-ar";
import { candidatesEn } from "../../i18n/admin-candidates-en";
import { AssessmentsPage } from "../admin/AdminParts";
import { ExportsPanel } from "../admin/ExportsPanel";
import { AddCandidateButton } from "./AddCandidateDialog";
import { CandidatesBoard } from "./CandidatesList";

/**
 * Assessments > Candidates: HR manages; a team leader reads his teams'
 * candidates. Spec 019: translated page, list state in the URL.
 */
export function CandidatesSectionPage({
  search,
  onSearch,
}: {
  search: CandidatesSearch;
  onSearch: (next: CandidatesSearch) => void;
}) {
  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, candidatesEn, candidatesAr);
  return (
    <AssessmentsPage
      translated
      title={t.title}
      description={hr ? t.descriptionHr : t.descriptionLeader}
      actions={hr ? <AddCandidateButton /> : undefined}
    >
      <CandidatesBoard search={search} onSearch={onSearch} translated />
      {hr && canExport(access) ? (
        // The 018 exports panel is not translated yet: keep it English and left to right.
        <div dir="ltr" lang="en">
          <ExportsPanel />
        </div>
      ) : null}
    </AssessmentsPage>
  );
}
