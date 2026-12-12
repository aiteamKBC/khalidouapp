import { createFileRoute } from "@tanstack/react-router";
import { ResultsPage } from "@/features/assessments/components/admin/ResultsPage";

// Spec 013 H9 results and L2 team grid; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/results")({ component: ResultsPage });
