import { createFileRoute } from "@tanstack/react-router";
import { HouseList } from "@/features/auction-houses/components/HouseList";

export const Route = createFileRoute("/_app/auction-houses/")({ component: HouseList });
