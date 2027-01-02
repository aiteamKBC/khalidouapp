import { useAdminText } from "@/i18n/admin-text";
import { AdminLocale } from "@/i18n/AdminLocale";
import { AdminLanguageButton } from "@/i18n/AdminLanguageButton";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/ui/brand-logo";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { resetPassword } from "@/api/auth";
import { employeeLogin, saveEmployeeToken } from "@/api/employee-portal";
import { useQueryClient } from "@tanstack/react-query";
import WorkspaceLogin, { type LoginRole } from "@/components/auth/WorkspaceLogin";
import { adminLoginDestination, adminLoginReturn } from "@/lib/admin-navigation";
import { permissions } from "@/lib/permissions";

export const Route = createFileRoute("/login")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { resetToken?: string; redirect?: string } => ({
    resetToken:
      typeof search.resetToken === "string" && search.resetToken ? search.resetToken : undefined,
    redirect: adminLoginReturn(search.redirect),
  }),
  component: () => (
    <AdminLocale>
      <LoginPage />
    </AdminLocale>
  ),
});

function LoginPage() {
  const tx = useAdminText();
  const { login, user, can } = useAuth();
  const { resetToken, redirect } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const destination = adminLoginDestination(redirect, can(permissions.dashboardView));
  if (user) return <Navigate to={destination} replace />;

  async function onResetSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError(tx("Password must be at least 8 characters."));
      return;
    }
    if (password !== confirmPassword) {
      setError(tx("Passwords do not match."));
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(resetToken!, password);
      toast.success(tx("Password updated. You can sign in now."));
      setPassword("");
      setConfirmPassword("");
      void navigate({ to: "/login", search: { resetToken: undefined }, replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("Could not reset password."));
    } finally {
      setSubmitting(false);
    }
  }

  if (resetToken) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
          <AdminLanguageButton className="absolute end-4 top-4" />
          <BrandLogo className="mb-5 h-12 w-12" />
          <h1 className="text-2xl font-semibold">{tx("Set a new password")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tx("This reset link can be used once and expires automatically.")}
          </p>
          <form onSubmit={onResetSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">{tx("New password")}</Label>
              <PasswordInput
                id="new-password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">{tx("Confirm password")}</Label>
              <PasswordInput
                id="confirm-password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={8}
                required
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? tx("Updating...") : tx("Update password")}
            </Button>
          </form>
        </div>
      </div>
    );
  }

  async function onSubmit(email: string, password: string, remember: boolean, role: LoginRole) {
    setError(null);
    setSubmitting(true);
    try {
      if (role === "employee") {
        const result = await employeeLogin(email, password);
        queryClient.removeQueries({ queryKey: ["employee-portal"] });
        queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
        saveEmployeeToken(result.access_token);
        void navigate({ to: "/app", replace: true });
        return;
      }
      const signedIn = await login(email, password, remember);
      if (!signedIn) {
        void navigate({ to: "/task-admin", replace: true });
        return;
      }
      toast.success(tx("Signed in"));
      void navigate({
        to: adminLoginDestination(
          redirect,
          signedIn.permissions.includes(permissions.dashboardView),
        ),
        replace: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("Invalid credentials"));
    } finally {
      setSubmitting(false);
    }
  }

  return <WorkspaceLogin role="admin" pending={submitting} error={error} onSubmit={onSubmit} />;
}
