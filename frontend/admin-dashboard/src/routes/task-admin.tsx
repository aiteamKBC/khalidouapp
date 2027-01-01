import { createFileRoute } from "@tanstack/react-router";
import { TaskDashboard } from "@/features/auction-houses/flow/TaskDashboard";

export const Route = createFileRoute("/task-admin")({ component: TaskDashboard });
