// Assessments settings: who can do what, tests by team, and (spec 024) the
// questionnaire settings, the AI features and criteria, and team placement.
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { pickAdminStrings } from "../../i18n/admin";
import { settingsAr } from "../../i18n/questionnaires-settings-ar";
import { settingsEn } from "../../i18n/questionnaires-settings-en";
import { SETTINGS_TABS, type SettingsTab } from "../../model/questionnaire-settings";
import { useAssignStrings } from "../questionnaires/assign/strings";
import { AccessTable } from "../questionnaires/settings/AccessTable";
import { AiStatusCard } from "../questionnaires/settings/AiStatusCard";
import { CareCard } from "../questionnaires/settings/CareCard";
import { CriteriaCard } from "../questionnaires/settings/CriteriaCard";
import { QualityCard } from "../questionnaires/settings/QualityCard";
import { TeamPlacementPanel } from "../questionnaires/settings/TeamPlacementPanel";
import "../questionnaires/settings/settings.css";
import { AssessmentsPage } from "./AdminParts";
import { RulesByTeam } from "./RulesByTeam";

export function SettingsPage({
  tab,
  onTab,
}: {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
}) {
  const { t, language } = useAssignStrings();
  const s = pickAdminStrings(language, settingsEn, settingsAr);
  return (
    <AssessmentsPage translated title={s.page.title} description={s.page.description}>
      <Tabs dir={t.dir} value={tab} onValueChange={(next) => onTab(next as SettingsTab)}>
        <TabsList className="mb-3">
          {SETTINGS_TABS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {s.page.tabs[key]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="access">
          <AccessTable s={s} />
        </TabsContent>
        <TabsContent value="teams">
          <RulesByTeam s={s.byTeam} />
        </TabsContent>
        <TabsContent value="questionnaires">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <CareCard s={s} />
            <QualityCard s={s} />
          </div>
        </TabsContent>
        <TabsContent value="ai">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <AiStatusCard s={s} />
            <CriteriaCard s={s} />
          </div>
        </TabsContent>
        <TabsContent value="placement">
          <TeamPlacementPanel s={s} />
        </TabsContent>
      </Tabs>
    </AssessmentsPage>
  );
}
