import { createFileRoute } from "@tanstack/react-router";
import { CandidateDetailPage } from "@/features/assessments/components/candidates/CandidateDetailPage";

// Spec 014 candidate detail. HR acts; the leader of the team applied to reads.
export const Route = createFileRoute("/_app/assessments/candidates/$candidateId")({
  component: CandidateRoute,
});

function CandidateRoute() {
  const { candidateId } = Route.useParams();
  return <CandidateDetailPage key={candidateId} candidateId={candidateId} />;
}
