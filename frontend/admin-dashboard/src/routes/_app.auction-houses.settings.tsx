import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SettingsPage } from "@/features/auction-houses/components/SettingsPage";
import { parseSettingsSearch } from "@/features/auction-houses/model/access";

export const Route = createFileRoute("/_app/auction-houses/settings")({
  validateSearch: parseSettingsSearch,
  component: function SettingsRoute() {
    const search = Route.useSearch();
    const navigate = useNavigate({ from: "/auction-houses/settings" });
    return (
      <SettingsPage
        search={search}
        onSearch={(next) => void navigate({ search: next, replace: true })}
      />
    );
  },
});
