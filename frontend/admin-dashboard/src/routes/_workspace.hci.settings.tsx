import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/features/hci/components/SettingsPage";
export const Route = createFileRoute("/_workspace/hci/settings")({ component: SettingsPage });
