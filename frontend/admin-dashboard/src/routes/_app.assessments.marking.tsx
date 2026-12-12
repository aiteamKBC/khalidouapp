import { createFileRoute } from "@tanstack/react-router";
import { MarkingPage } from "@/features/assessments/components/admin/MarkingPage";

// Spec 013 H7 marking and release; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/marking")({ component: MarkingPage });
