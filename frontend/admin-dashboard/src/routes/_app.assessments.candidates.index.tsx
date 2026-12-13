import { createFileRoute } from "@tanstack/react-router";
import { CandidatesSectionPage } from "@/features/assessments/components/candidates/CandidatesSectionPage";

// Spec 014 candidate list (HR manages, leaders read their teams); the parent
// route guards the switch and access, the server enforces both.
export const Route = createFileRoute("/_app/assessments/candidates/")({
  component: CandidatesSectionPage,
});
