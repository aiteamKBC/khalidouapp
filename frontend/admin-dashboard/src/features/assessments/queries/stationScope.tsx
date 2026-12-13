// A fresh query cache per station session, cleared when the session ends.
// The station never uses the app-wide QueryClient.
import { useEffect, useMemo, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const freshClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
      mutations: { retry: false },
    },
  });

export function StationQueryScope({
  sessionKey,
  children,
}: {
  sessionKey: number;
  children: ReactNode;
}) {
  const client = useMemo(() => {
    void sessionKey;
    return freshClient();
  }, [sessionKey]);
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
