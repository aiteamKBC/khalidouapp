import { createFileRoute, Link } from "@tanstack/react-router";
import { WorkspaceEntry } from "@/features/admin-workspaces/components/WorkspaceEntry";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";

export const Route = createFileRoute("/_workspace/workspace")({ component: WorkspacePage });

function WorkspacePage() {
  const { can } = useAuth();
  return (
    <WorkspaceEntry
      hrLink={({ className, children }) => (
        <Link to={can(permissions.dashboardView) ? "/dashboard" : "/profile"} className={className}>
          {children}
        </Link>
      )}
      hciLink={({ className, children }) => (
        <Link to="/hci" className={className}>
          {children}
        </Link>
      )}
    />
  );
}
