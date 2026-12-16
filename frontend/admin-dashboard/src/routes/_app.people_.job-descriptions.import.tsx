import { createFileRoute } from "@tanstack/react-router";
import { ImportPage } from "@/features/job-descriptions/components/admin/ImportPage";

// Spec 022: import the handbook file (preview, choose, confirm). Nothing is
// created before Confirm; the file is not stored.
export const Route = createFileRoute("/_app/people_/job-descriptions/import")({
  component: ImportPage,
});
