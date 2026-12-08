import { createFileRoute } from "@tanstack/react-router";
import { HciOverviewPage } from "@/features/hci/components/HciLayout";
export const Route = createFileRoute("/_workspace/hci/")({ component: HciOverviewPage });
