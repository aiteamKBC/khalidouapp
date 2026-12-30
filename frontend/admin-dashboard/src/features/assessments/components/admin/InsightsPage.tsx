// Spec 024 phase 3: Survey insights with a choice of source. "Assigned
// questionnaires" is the default; "Monthly anonymous survey" is the earlier page.
import { insightsAr } from "../../i18n/questionnaires-insights-ar";
import { insightsEn, type InsightsStrings } from "../../i18n/questionnaires-insights-en";
import { pickAdminStrings, useAdminLanguage } from "../../i18n/admin";
import type { InsightsSearch } from "../../model/questionnaire-insights";
import { useAssessmentAccess } from "../../queries/access";
import { CompanyInsightsView } from "../questionnaires/insights/CompanyInsightsView";
import { Choice } from "../questionnaires/insights/parts";
import { AssessmentsPage } from "./AdminParts";
import { AnonymousSurveyInsights } from "./AnonymousSurveyInsights";

export function InsightsPage({
  search,
  onSearch,
}: {
  search: InsightsSearch;
  onSearch: (next: InsightsSearch) => void;
}) {
  const { language } = useAdminLanguage();
  const t = pickAdminStrings<InsightsStrings>(language, insightsEn, insightsAr);
  const isHr = Boolean(useAssessmentAccess().data?.is_hr);
  // Named questionnaires are for HR and General Admin; nobody else may switch to them.
  if (!isHr) return <AnonymousSurveyInsights sources={null} />;
  const sources = (
    <Choice
      label={t.source}
      value={search.source ?? "questionnaires"}
      options={[
        { value: "questionnaires", label: t.sources.questionnaires },
        { value: "survey", label: t.sources.survey },
      ]}
      onChange={(source) => onSearch(source === "survey" ? { source } : {})}
    />
  );
  if (search.source === "survey")
    return (
      <AnonymousSurveyInsights
        sources={
          <div className="qz mb-4" lang={language}>
            {sources}
          </div>
        }
      />
    );
  return (
    <AssessmentsPage translated title={t.title} description={t.description}>
      <div className="qz" lang={language}>
        {sources}
        <CompanyInsightsView t={t} search={search} onSearch={onSearch} />
      </div>
    </AssessmentsPage>
  );
}
