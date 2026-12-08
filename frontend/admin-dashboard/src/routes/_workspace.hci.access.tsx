import { createFileRoute } from "@tanstack/react-router";
import { HciAccessPage } from "@/features/hci/components/PeoplePages";
export const Route = createFileRoute("/_workspace/hci/access")({ component: HciAccessPage });
