import { createFileRoute } from "@tanstack/react-router";
import { AdminProfile } from "@/features/profile/components/AdminProfile";

// Spec 022: an employee's Profile for HR (full) and his team leader (work details only).
export const Route = createFileRoute("/_app/people_/profile/$employeeId")({
  component: EmployeeProfileRoute,
});

function EmployeeProfileRoute() {
  const { employeeId } = Route.useParams();
  return <AdminProfile key={employeeId} employeeId={employeeId} />;
}
