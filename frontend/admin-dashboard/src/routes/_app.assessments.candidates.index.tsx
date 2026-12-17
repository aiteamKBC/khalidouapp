import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CandidatesSectionPage } from "@/features/assessments/components/candidates/CandidatesSectionPage";
import {
  parseCandidatesSearch,
  type CandidatesSearch,
} from "@/features/assessments/model/candidates-list";

// Spec 014 candidate list (HR manages, leaders read their teams); the parent
// route guards the switch and access, the server enforces both.
// Spec 019 part C: q, status, team, from, to, sort, dir and page live in the
// URL; invalid values are dropped.
export const Route = createFileRoute("/_app/assessments/candidates/")({
  validateSearch: (search: Record<string, unknown>): CandidatesSearch =>
    parseCandidatesSearch(search),
  component: CandidatesRoute,
});

function CandidatesRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <CandidatesSectionPage
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
