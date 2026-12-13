import { createFileRoute } from "@tanstack/react-router";
import { AssignmentsPage } from "@/features/assessments/components/admin/AssignmentsPage";

// Owner request 13 Dec 2026, part C: every "Who is this for?" rule. The parent
// route guards access; the server scopes a team leader to the tests he wrote.
export const Route = createFileRoute("/_app/assessments/assignments")({
  component: AssignmentsPage,
});
