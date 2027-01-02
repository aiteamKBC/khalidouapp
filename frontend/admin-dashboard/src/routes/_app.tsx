import { useAdminText } from "@/i18n/admin-text";
import { AdminLocale } from "@/i18n/AdminLocale";
import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { managePortalHouses, usePortalManager } from "@/features/auction-houses/api/portal-manager";
import { AppShell } from "@/components/layout/AppShell";
import { AdminSessionGate } from "@/components/auth/AdminSessionGate";
import { useAuth } from "@/lib/auth";
import { requiredPermissionForPath } from "@/lib/permissions";
import { ShieldX } from "lucide-react";

export const Route = createFileRoute("/_app")({
  component: AppRoute,
});

function AppRoute() {
  // Spec 023: a house manager without a dashboard account opens the auction houses, and nothing else here, with
  // the portal sign-in. The server checks it on every request; no other dashboard address accepts it.
  const portal = usePortalManager() !== null;
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // On the way back to the portal its address is already here while this layout is still drawn.
  const houses =
    pathname === "/employee" ||
    pathname === "/auction-houses" ||
    pathname.startsWith("/auction-houses/");
  useEffect(() => {
    if (portal && !houses) managePortalHouses(false);
  }, [portal, houses]);
  if (portal && houses) return <Outlet />;
  return (
    <AdminLocale>
      <AdminSessionGate>
        <AppLayout />
      </AdminSessionGate>
    </AdminLocale>
  );
}

function AppLayout() {
  const tx = useAdminText();
  const { can } = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const requiredPermission = requiredPermissionForPath(pathname);
  if (requiredPermission && !can(requiredPermission)) {
    return (
      <AppShell>
        <div className="grid min-h-[70vh] place-items-center px-4 text-center">
          <div className="max-w-md">
            <ShieldX className="mx-auto h-12 w-12 text-muted-foreground" />
            <h1 className="mt-4 text-2xl font-semibold">{tx("Access denied")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {tx(
                "You do not have permission to view this page. Ask an administrator if you need access.",
              )}
            </p>
            <Link
              to="/profile"
              className="mt-5 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            >
              {tx("Go to my profile")}
            </Link>
          </div>
        </div>
      </AppShell>
    );
  }
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
