import { createFileRoute } from "@tanstack/react-router";
import { PlansPage } from "@/features/assessments/components/admin/PlansPage";

// Spec 013 L6 development criteria and team plans; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/plans")({ component: PlansPage });
