import { createFileRoute } from "@tanstack/react-router";
import { DevicesPage } from "@/features/assessments/components/admin/DevicesPage";

// Spec 013 admin screen; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/devices")({ component: DevicesPage });
