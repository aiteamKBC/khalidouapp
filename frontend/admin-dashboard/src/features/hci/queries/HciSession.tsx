import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { currentAuthGeneration, currentRequestScope, retryTransientRequest } from "@/api/client";
import { useAuth } from "@/lib/auth";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api";

export function checkHciGeneration(generation: number, subjectScope?: string) {
  if (
    currentAuthGeneration() !== generation ||
    (subjectScope !== undefined && currentRequestScope() !== subjectScope)
  )
    throw new DOMException("The account changed.", "AbortError");
}
export function retryHci(count: number, error: Error) {
  return error.name !== "AbortError" && retryTransientRequest(count, error);
}
function useSessionValue() {
  // A later HCI mount must never adopt query functions from an already closed
  // provider, even when the account and its permissions stayed the same.
  const [lifetime] = useState(() => crypto.randomUUID());
  const { user, accessToken } = useAuth();
  const generation = currentAuthGeneration();
  const subjectScope = jwtSubjectScopeKey(accessToken ?? "", "");
  const identityScope = `${subjectScope}:${generation}`;
  const context = useQuery({
    queryKey: ["hci-context", identityScope],
    enabled: Boolean(user && subjectScope),
    queryFn: async ({ signal }) => {
      checkHciGeneration(generation, subjectScope);
      const result = await api.getContext(signal);
      checkHciGeneration(generation, subjectScope);
      return result;
    },
    staleTime: 15_000,
    retry: retryHci,
    refetchInterval: false,
  });
  const scope = `${identityScope}:${context.data?.scope_key ?? "pending"}:${lifetime}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const assertCurrent = () => {
    checkHciGeneration(generation, subjectScope);
    if (currentScope.current !== scope) throw new DOMException("HCI access changed.", "AbortError");
  };
  const client = useQueryClient();
  // Reopen before query observers' passive effects, including StrictMode's
  // cleanup/setup replay when cached context enables reads on the first render.
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => {
      if (currentScope.current === scope) currentScope.current = "closed";
      void client.cancelQueries({ queryKey: ["hci", scope] });
      client.removeQueries({ queryKey: ["hci", scope] });
    };
  }, [client, scope]);
  return { scope, identityScope, generation, context, assertCurrent };
}
const HciSessionContext = createContext<ReturnType<typeof useSessionValue> | null>(null);
export function HciSessionProvider({ children }: { children: ReactNode }) {
  const value = useSessionValue();
  return <HciSessionContext.Provider value={value}>{children}</HciSessionContext.Provider>;
}
export function useHciSession() {
  const value = useContext(HciSessionContext);
  if (!value) throw new Error("HCI session provider is missing.");
  return value;
}
