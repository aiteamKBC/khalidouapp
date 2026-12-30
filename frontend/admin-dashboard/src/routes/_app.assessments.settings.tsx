import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SettingsPage } from "@/features/assessments/components/admin/SettingsPage";
import {
  parseSettingsTab,
  type SettingsTab,
} from "@/features/assessments/model/questionnaire-settings";

// Spec 013 H11 access and tests by team, spec 024 questionnaire settings, AI and
// team placement. The tab lives in the URL (?tab=questionnaires); the parent
// route guards access and the server enforces it.
export const Route = createFileRoute("/_app/assessments/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } =>
    search.tab === undefined ? {} : { tab: parseSettingsTab(search.tab) },
  component: SettingsRoute,
});

function SettingsRoute() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <SettingsPage
      tab={tab ?? "access"}
      onTab={(next) => void navigate({ search: { tab: next }, replace: true })}
    />
  );
}
