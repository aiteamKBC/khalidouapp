import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SchedulePage } from "@/features/assessments/components/admin/SchedulePage";
import { parseScheduleTab, type ScheduleTab } from "@/features/assessments/model/schedules";

// Spec 024: named questionnaire schedules, the month calendar and the anonymous
// survey. The tab lives in the URL (?tab=calendar); the parent route guards
// access and the server enforces it.
export const Route = createFileRoute("/_app/assessments/schedule")({
  validateSearch: (search: Record<string, unknown>): { tab?: ScheduleTab } =>
    search.tab === undefined ? {} : { tab: parseScheduleTab(search.tab) },
  component: ScheduleRoute,
});

function ScheduleRoute() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <SchedulePage
      tab={tab ?? "schedules"}
      onTab={(next) => void navigate({ search: { tab: next }, replace: true })}
    />
  );
}
