import { createFileRoute } from "@tanstack/react-router";
import { AnswerSheetPage } from "@/features/assessments/components/admin/AnswerSheetPage";

// One attempt's answer sheet (employees and candidates). Lives under Results
// for its section guard; not nested in the results page. The server decides
// what each admin receives.
export const Route = createFileRoute("/_app/assessments/results_/answers/$attemptId")({
  component: AnswerSheetRoute,
});

function AnswerSheetRoute() {
  const { attemptId } = Route.useParams();
  return <AnswerSheetPage key={attemptId} attemptId={attemptId} />;
}
