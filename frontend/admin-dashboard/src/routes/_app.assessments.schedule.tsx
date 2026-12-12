import { createFileRoute } from "@tanstack/react-router";
import { SchedulePage } from "@/features/assessments/components/admin/SchedulePage";

// Spec 013 H8 open assessment schedule; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/schedule")({ component: SchedulePage });
