import { createFileRoute } from "@tanstack/react-router";
import { CalendarPage } from "@/features/hci/components/CalendarPage";
export const Route = createFileRoute("/_workspace/hci/calendar")({ component: CalendarPage });
