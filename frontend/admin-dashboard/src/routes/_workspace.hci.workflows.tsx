import { createFileRoute } from "@tanstack/react-router";
import { WorkflowsPage } from "@/features/hci/components/WorkflowsPage";
export const Route = createFileRoute("/_workspace/hci/workflows")({ component: WorkflowsPage });
