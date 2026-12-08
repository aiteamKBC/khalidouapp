import { createFileRoute } from "@tanstack/react-router";
import { DepartmentsPage } from "@/features/hci/components/PeoplePages";
export const Route = createFileRoute("/_workspace/hci/departments")({ component: DepartmentsPage });
