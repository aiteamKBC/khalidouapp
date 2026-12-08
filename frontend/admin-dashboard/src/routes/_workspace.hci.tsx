import { createFileRoute } from "@tanstack/react-router";
import { HciLayout } from "@/features/hci/components/HciLayout";

export const Route = createFileRoute("/_workspace/hci")({
  component: HciLayout,
});
