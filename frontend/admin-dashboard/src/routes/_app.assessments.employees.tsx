import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EmployeesPage } from "@/features/assessments/components/admin/employees/EmployeesPage";
import {
  parseEmployeesSearch,
  type EmployeesSearch,
} from "@/features/assessments/model/employees-list";

// Spec 020 part 4: every employee in scope with exam counts (HR company-wide, a
// leader his team members); the parent route guards access, the server
// enforces it. q, team, test, status, from, to, sort, dir, page and person live
// in the URL; invalid values are dropped.
export const Route = createFileRoute("/_app/assessments/employees")({
  validateSearch: (search: Record<string, unknown>): EmployeesSearch =>
    parseEmployeesSearch(search),
  component: EmployeesRoute,
});

function EmployeesRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <EmployeesPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
