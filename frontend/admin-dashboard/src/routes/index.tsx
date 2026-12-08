import { createFileRoute, Navigate } from "@tanstack/react-router";
import { AdminSessionGate } from "@/components/auth/AdminSessionGate";

export const Route = createFileRoute("/")({
  component: IndexRedirect,
});

function IndexRedirect() {
  return (
    <AdminSessionGate>
      <Navigate to="/workspace" replace />
    </AdminSessionGate>
  );
}
