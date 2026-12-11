import { createFileRoute, Navigate } from "@tanstack/react-router";
import { AdminSessionGate } from "@/components/auth/AdminSessionGate";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";

export const Route = createFileRoute("/")({
  component: IndexRedirect,
});

function IndexRedirect() {
  return (
    <AdminSessionGate>
      <HrHome />
    </AdminSessionGate>
  );
}

function HrHome() {
  const { can } = useAuth();
  return <Navigate to={can(permissions.dashboardView) ? "/dashboard" : "/profile"} replace />;
}
