import { createFileRoute } from "@tanstack/react-router";
import { FingerprintsPage } from "@/features/terminal-roster/components/fingerprints-page";

export const Route = createFileRoute("/_app/fingerprints")({
  component: FingerprintsPage,
});
