import { createFileRoute } from "@tanstack/react-router";
import { ReportsPage } from "@/features/hci/components/ReportsPage";
export const Route = createFileRoute("/_workspace/hci/reports")({ component: ReportsPage });
