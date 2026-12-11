import { createFileRoute, redirect } from "@tanstack/react-router";

// HCI administration is deferred. Old workspace and HCI bookmarks return to HR
// before any workspace components mount or start queries. The HR entry retains
// authentication, session recovery and the existing dashboard/profile permissions.
export const Route = createFileRoute("/_workspace")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
