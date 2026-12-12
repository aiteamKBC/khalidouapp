import { createFileRoute } from "@tanstack/react-router";
import { OverviewPage } from "@/features/assessments/components/admin/OverviewPage";

// Spec 013 admin screen; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/")({ component: OverviewPage });
