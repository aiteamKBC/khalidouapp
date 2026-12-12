import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/features/assessments/components/admin/SettingsPage";

// Spec 013 H11 access and team-to-paper mapping; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/settings")({ component: SettingsPage });
