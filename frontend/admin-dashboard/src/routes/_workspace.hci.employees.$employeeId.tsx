import { createFileRoute } from "@tanstack/react-router";
import { EmployeeProfilePage } from "@/features/hci/components/PeoplePages";
export const Route = createFileRoute("/_workspace/hci/employees/$employeeId")({ component: Page });
function Page() {
  const { employeeId } = Route.useParams();
  return <EmployeeProfilePage employeeId={employeeId} />;
}
