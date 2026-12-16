// Spec 022: the employee's job description in the portal. The portal token is
// read from this tab's session (as the exam station does), and every cache
// key is scoped to its subject, so another employee on the same browser
// never sees these rows.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import { readEmployeeToken } from "@/api/employee-portal";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api/employee";

const signedOut = () => new ApiClientError("Sign in to the portal again.", "UNAUTHORIZED", 401);

function token(): string {
  const value = readEmployeeToken();
  if (!value) throw signedOut();
  return value;
}

const keyFor = (value: string | null) => [
  "job-descriptions",
  "employee",
  jwtSubjectScopeKey(value ?? ""),
];

export const errorCode = (error: unknown) => (error instanceof ApiClientError ? error.code : null);

export const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export function useMyJobDescription(source: "portal") {
  const current = readEmployeeToken();
  return useQuery({
    queryKey: [...keyFor(current), source],
    queryFn: ({ signal }) => api.myJobDescription(token(), signal),
    enabled: Boolean(current),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useMyJobDescriptionActions() {
  const client = useQueryClient();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: keyFor(readEmployeeToken()) });
    // The Profile (documents, the tab's dot) reads the same job description.
    void client.invalidateQueries({ queryKey: ["employee-profile"] });
  };
  const wrap =
    <A, R>(run: (input: A) => Promise<R>) =>
    async (input: A) => {
      try {
        return await run(input);
      } finally {
        refresh();
      }
    };
  return {
    approve: useMutation({
      mutationFn: wrap((input: { versionId: string; contentHash: string | null }) =>
        api.approve(token(), input.versionId, input.contentHash),
      ),
    }),
    requestChanges: useMutation({
      mutationFn: wrap((input: { versionId: string; comment: string; section?: string }) =>
        api.requestChanges(token(), input.versionId, {
          comment: input.comment,
          ...(input.section ? { section: input.section } : {}),
        }),
      ),
    }),
    requestEdit: useMutation({
      mutationFn: wrap((input: { comment: string; section?: string }) =>
        api.requestEdit(token(), {
          comment: input.comment,
          ...(input.section ? { section: input.section } : {}),
        }),
      ),
    }),
    pdf: useMutation({
      mutationFn: (input: { versionId: string; name: string }) =>
        api.downloadPdf(token(), input.versionId, input.name),
    }),
  };
}
