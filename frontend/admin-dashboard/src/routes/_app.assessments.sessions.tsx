import { createFileRoute } from "@tanstack/react-router";
import { SessionsPage } from "@/features/assessments/components/admin/SessionsPage";

// Spec 013 admin screen; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/sessions")({ component: SessionsPage });
