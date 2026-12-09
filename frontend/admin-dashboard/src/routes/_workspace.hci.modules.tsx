import { createFileRoute } from "@tanstack/react-router";
import { ModulesPage } from "@/features/hci/components/ModulesPage";
export const Route = createFileRoute("/_workspace/hci/modules")({ component: ModulesPage });
