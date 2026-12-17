import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { LogsPage } from "@/features/assessments/components/admin/logs/LogsPage";
import { parseLogsSearch, type LogsSearch } from "@/features/assessments/model/logs";

// Spec 021 part 3: Assessments > Logs (HR and general admin only; the parent
// route hides it from others and the server answers 403). The tab, every
// filter, the page and an open attempt log live in the URL (tab, q, person,
// test, attempt, type, status, from, to, flat, page, timeline); invalid values
// are dropped.
export const Route = createFileRoute("/_app/assessments/logs")({
  validateSearch: (search: Record<string, unknown>): LogsSearch => parseLogsSearch(search),
  component: LogsRoute,
});

function LogsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <LogsPage search={search} onSearch={(next) => void navigate({ search: next, replace: true })} />
  );
}
