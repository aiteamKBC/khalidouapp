import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { AdminSessionGate } from "@/components/auth/AdminSessionGate";
import { WorkspaceShell } from "@/features/admin-workspaces/components/WorkspaceShell";
import { BrandLogo } from "@/components/ui/brand-logo";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/_workspace")({
  component: () => (
    <AdminSessionGate>
      <WorkspaceLayout />
    </AdminSessionGate>
  ),
});

function WorkspaceLayout() {
  const { user, logout } = useAuth();
  return (
    <WorkspaceShell
      homeLink={
        <Link to="/workspace" className="kh-brand" aria-label="Khaliduo workspaces">
          <BrandLogo className="kh-brand-logo" />
          <span className="kh-brand-copy">
            <span className="kh-brand-name">Khaliduo</span>
            <span className="kh-brand-caption">Kent Business College</span>
          </span>
        </Link>
      }
      controls={
        <>
          <span className="kh-user">{user?.name}</span>
          <ThemeToggle className="kh-theme-toggle" />
          <button
            type="button"
            className="kh-theme-toggle"
            aria-label="Logout"
            title="Sign out"
            onClick={() =>
              void logout().catch(() =>
                toast.warning("Signed out on this device. Server sign-out could not be confirmed."),
              )
            }
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </>
      }
    >
      <Outlet />
    </WorkspaceShell>
  );
}
