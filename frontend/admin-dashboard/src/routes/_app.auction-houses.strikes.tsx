import { createFileRoute } from "@tanstack/react-router";
import { StrikesPage } from "@/features/auction-houses/components/StrikesPage";

export const Route = createFileRoute("/_app/auction-houses/strikes")({ component: StrikesPage });
