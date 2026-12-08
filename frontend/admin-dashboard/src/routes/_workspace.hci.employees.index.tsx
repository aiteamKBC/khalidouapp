import { createFileRoute } from "@tanstack/react-router";
import { EmployeeDirectoryPage } from "@/features/hci/components/PeoplePages";
export const Route = createFileRoute("/_workspace/hci/employees/")({
  component: EmployeeDirectoryPage,
});
