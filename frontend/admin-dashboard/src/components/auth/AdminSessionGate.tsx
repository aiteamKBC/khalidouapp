import { useAdminText } from "@/i18n/admin-text";
import { useState, type ReactNode } from "react";
import { Navigate, useRouterState } from "@tanstack/react-router";
import { Loader2, WifiOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { adminLoginReturn } from "@/lib/admin-navigation";

/** Preserve admin sign-in and transient session recovery for HR pages. */
export function AdminSessionGate({ children }: { children: ReactNode }) {
  const tx = useAdminText();
  const { user, loading, restoreStatus, retryRestore } = useAuth();
  const href = useRouterState({
    select: ({ location }) =>
      `${location.pathname}${location.searchStr}${location.hash ? `#${location.hash.replace(/^#/, "")}` : ""}`,
  });
  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <div
          role="status"
          className="flex flex-col items-center gap-3 text-sm font-semibold text-muted-foreground"
        >
          <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-primary" />
          {tx("Loading your workspace...")}
        </div>
      </div>
    );
  }
  if (!user && restoreStatus === "error") {
    return (
      <div className="grid min-h-screen place-items-center bg-background px-4 text-center">
        <div className="max-w-md">
          <WifiOff aria-hidden="true" className="mx-auto h-12 w-12 text-muted-foreground" />
          <h1 className="mt-4 text-2xl font-semibold">{tx("Can’t reach the server")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {tx(
              "We couldn’t restore your session because the server is unreachable. Your sign-in is still saved — this will retry automatically, or you can retry now. No need to sign in again.",
            )}
          </p>
          <button
            type="button"
            onClick={retryRestore}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            {tx("Try again")}
          </button>
        </div>
      </div>
    );
  }
  if (!user) {
    return <AdminLoginRedirect destination={adminLoginReturn(href)} />;
  }
  return children;
}

function AdminLoginRedirect({ destination }: { destination: string | undefined }) {
  // Navigation changes router.location before the old layout unmounts. Capture
  // the requested page once so that intermediate /login state cannot replace it.
  const [redirect] = useState(destination);
  return <Navigate to="/login" search={{ resetToken: undefined, redirect }} replace />;
}
