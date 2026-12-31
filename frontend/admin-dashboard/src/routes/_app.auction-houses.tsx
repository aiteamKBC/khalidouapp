import { createFileRoute, Outlet } from "@tanstack/react-router";
import { AuctionLayout } from "@/features/auction-houses/components/AuctionLayout";

// Spec 023. The server decides who may see a house. This only keeps the section
// out of sight while the flag is off or the account manages no house.
export const Route = createFileRoute("/_app/auction-houses")({
  component: () => (
    <AuctionLayout>
      <Outlet />
    </AuctionLayout>
  ),
});
