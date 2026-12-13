import { createFileRoute } from "@tanstack/react-router";
import { RequestsPage } from "@/features/assessments/components/admin/RequestsPage";

// Spec 013 admin screen; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/requests")({ component: RequestsPage });
