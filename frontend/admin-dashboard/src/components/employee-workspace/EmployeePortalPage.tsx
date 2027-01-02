import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { watchEmployeeExpiry } from "@/lib/employee-expiry";
import { useAuth } from "@/lib/auth";
import EmployeeWorkspace from "@/components/employee-workspace/EmployeeWorkspace";
import { managePortalHouses } from "@/features/auction-houses/api/portal-manager";
import { managerEntry } from "@/features/auction-houses/model/access";
import { BROUGHT, rememberLook } from "@/features/auction-houses/kit/column-look";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Card } from "@/components/ui/card";
import WorkspaceLogin, { type LoginRole } from "@/components/auth/WorkspaceLogin";
import {
  clearEmployeeToken,
  employeeLogin,
  exchangeEmployeeHandoff,
  readEmployeeToken,
  saveEmployeeToken,
} from "@/api/employee-portal";

export default function EmployeePortalPage({
  initialMode = "dashboard",
}: { initialMode?: "dashboard" | "tracker" } = {}) {
  const queryClient = useQueryClient();
  const handoffExchange = useRef<ReturnType<typeof exchangeEmployeeHandoff> | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || handoffLoading) return;
    return watchEmployeeExpiry(token, () => {
      if (readEmployeeToken() !== token) return;
      clearEmployeeToken();
      setToken(null);
      setHandoffError("Session expired. Sign in to continue.");
      queryClient.removeQueries({ queryKey: ["employee-portal"] });
      queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
    });
  }, [token, handoffLoading, queryClient]);

  useEffect(() => {
    setToken(readEmployeeToken());
    setRestoringSession(false);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // The tracker's own window sends it after the `#`, which no server sees (spec 023).
    const handoffToken =
      new URLSearchParams(window.location.search).get("handoff") ??
      new URLSearchParams(window.location.hash.slice(1)).get("handoff");
    if (!handoffToken) return;

    let active = true;
    setHandoffLoading(true);
    // Session restoration must not exchange the same link again. Reuse the
    // pending request during StrictMode effect replay, scoped to this mount.
    handoffExchange.current ??= exchangeEmployeeHandoff(handoffToken);
    void handoffExchange.current
      .then((result) => {
        if (!active) return;
        queryClient.removeQueries({ queryKey: ["employee-portal"] });
        queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
        saveEmployeeToken(result.access_token);
        setToken(result.access_token);
        const target = new URL(window.location.href);
        target.searchParams.delete("handoff");
        window.history.replaceState({}, "", `${target.pathname}${target.search}`);
      })
      .catch((error: unknown) => {
        if (!active) return;
        clearEmployeeToken();
        queryClient.removeQueries({ queryKey: ["employee-portal"] });
        queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
        setToken(null);
        setHandoffError(error instanceof Error ? error.message : "The dashboard link expired.");
        const target = new URL(window.location.href);
        target.searchParams.delete("handoff");
        window.history.replaceState({}, "", `${target.pathname}${target.search}`);
      })
      .finally(() => {
        if (active) setHandoffLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryClient]);

  // The tracker shows a house manager's screens in its own window (spec 023): signed in, it goes straight there.
  const [entry] = useState(() =>
    typeof window === "undefined"
      ? null
      : managerEntry(new URLSearchParams(window.location.search)),
  );
  const goManage = Boolean(entry && token && !handoffLoading && !handoffError);
  const navigate = useNavigate();
  const { setLanguage } = useProfileLanguage();
  useEffect(() => {
    if (!goManage || !entry) return;
    setLanguage(entry.language);
    rememberLook(BROUGHT, entry.look);
    managePortalHouses(true);
    void navigate({ to: "/auction-houses", replace: true });
  }, [goManage, entry, navigate, setLanguage]);

  if (restoringSession || goManage) {
    return (
      <main className="grid min-h-screen place-items-center bg-background">
        <span
          role="status"
          aria-label="Loading your workspace"
          className="size-10 rounded-full border-[3px] border-primary/20 border-t-primary motion-safe:animate-spin"
        />
      </main>
    );
  }
  if (handoffLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/40 p-5">
        <Card className="w-full max-w-md p-8 text-center shadow-xl">
          <BrandLogo className="mx-auto mb-4 h-20 w-20 rounded-2xl" />
          <h1 className="text-xl font-semibold">Opening your Khaliduo dashboard...</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Securely signing in from the desktop app.
          </p>
        </Card>
      </main>
    );
  }
  if (!token) return <EmployeeLogin onLoggedIn={setToken} initialError={handoffError} />;
  return (
    <EmployeeWorkspace
      initialMode={initialMode}
      token={token}
      onLogout={() => {
        if (readEmployeeToken() !== token) return;
        setHandoffError(null);
        clearEmployeeToken();
        setToken(null);
      }}
    />
  );
}

function EmployeeLogin({
  onLoggedIn,
  initialError,
}: {
  onLoggedIn: (token: string) => void;
  initialError?: string | null;
}) {
  const queryClient = useQueryClient();
  const { login: adminLogin } = useAuth();
  const navigate = useNavigate();
  const login = useMutation({
    mutationFn: async ({
      email,
      password,
      remember,
      role,
    }: {
      email: string;
      password: string;
      remember: boolean;
      role: LoginRole;
    }) => {
      if (role === "admin") {
        const user = await adminLogin(email, password, remember);
        return user ? null : "task-admin" as const;
      }
      return employeeLogin(email, password);
    },
    onSuccess: (result) => {
      if (result === "task-admin") {
        void navigate({ to: "/task-admin", replace:true });
        return;
      }
      if (!result) {
        void navigate({ to: "/", replace: true });
        return;
      }
      queryClient.removeQueries({ queryKey: ["employee-portal"] });
      queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
      saveEmployeeToken(result.access_token);
      onLoggedIn(result.access_token);
    },
  });
  return (
    <WorkspaceLogin
      role="employee"
      pending={login.isPending}
      error={login.error?.message ?? initialError}
      onSubmit={(email, password, remember, role) => {
        if (role === "employee") {
          clearEmployeeToken();
          queryClient.removeQueries({ queryKey: ["employee-portal"] });
          queryClient.removeQueries({ queryKey: ["protected-image", "employee"] });
        }
        login.mutate({ email, password, remember, role });
      }}
    />
  );
}
