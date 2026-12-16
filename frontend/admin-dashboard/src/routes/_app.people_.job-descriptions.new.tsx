import { createFileRoute } from "@tanstack/react-router";
import { CreateJobDescriptionPage } from "@/features/job-descriptions/components/admin/CreateJobDescriptionPage";
import {
  parseCreateSearch,
  type CreateSearch,
} from "@/features/job-descriptions/model/detail-search";

// Spec 022: HR writes a first job description for an employee who has none
// (the "Create job description" action on a "No job description" row). The
// draft is created on Save; nothing is sent.
export const Route = createFileRoute("/_app/people_/job-descriptions/new")({
  validateSearch: (search: Record<string, unknown>): CreateSearch => parseCreateSearch(search),
  component: CreateJobDescriptionRoute,
});

function CreateJobDescriptionRoute() {
  const { employee } = Route.useSearch();
  return <CreateJobDescriptionPage key={employee ?? "none"} employeeId={employee ?? null} />;
}
