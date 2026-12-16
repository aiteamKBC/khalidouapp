// Query and action adapters for the Profile. Keys are scoped to the portal
// token's subject or the admin's id, so one browser never mixes two people.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import * as api from "../api/profile";
import type { CorrectionCreate, Profile, ProfileDocument, ProfileUpdate } from "../model/profile";

const quiet = { retry: false, refetchOnWindowFocus: false } as const;
const portalKey = (token: string) => ["employee-profile", jwtSubjectScopeKey(token)] as const;

/** The company zone for HR timestamps (GET /assessments/settings; HR and leaders). */
export { useCompanyTimeZone } from "../../assessments/queries/own-device";

export const errorStatus = (error: unknown) =>
  error instanceof ApiClientError ? error.status : null;

export function usePortalProfile(token: string, enabled = true) {
  return useQuery({
    queryKey: portalKey(token),
    queryFn: ({ signal }) => api.portalProfile(token, signal),
    enabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    ...quiet,
  });
}

export function usePortalProfileActions(token: string) {
  const client = useQueryClient();
  const store = (profile: Profile) => client.setQueryData(portalKey(token), profile);
  const update = useMutation({
    mutationFn: (body: ProfileUpdate) => api.updatePortalProfile(token, body),
    onSuccess: (profile, body) => {
      store(profile);
      // A new photo also shows in the portal header.
      if (body.photo_url !== undefined)
        void client.invalidateQueries({ queryKey: ["employee-portal"] });
    },
  });
  const correction = useMutation({
    mutationFn: (body: CorrectionCreate) => api.requestPortalCorrection(token, body),
    onSuccess: () => void client.invalidateQueries({ queryKey: portalKey(token) }),
  });
  return { update, correction };
}

export function useAdminProfile(viewerId: string | undefined, employeeId: string) {
  return useQuery({
    queryKey: ["admin-employee-profile", viewerId ?? "anonymous", employeeId],
    queryFn: ({ signal }) => api.adminEmployeeProfile(employeeId, signal),
    enabled: Boolean(viewerId && employeeId),
    staleTime: 30_000,
    ...quiet,
  });
}

const queueKey = (viewerId: string | undefined) => ["people-queue", viewerId ?? "anonymous"];

export function usePeopleQueue(viewerId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queueKey(viewerId),
    queryFn: ({ signal }) => api.peopleQueue(signal),
    enabled: Boolean(viewerId) && enabled,
    staleTime: 30_000,
    ...quiet,
  });
}

export function useMarkCorrectionDone(viewerId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string | null }) =>
      api.markCorrectionDone(id, note),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queueKey(viewerId) });
      void client.invalidateQueries({
        queryKey: ["admin-employee-profile", viewerId ?? "anonymous"],
      });
    },
  });
}

/** Downloads a Documents entry: with the portal token (employee) or the admin session (HR). */
export function useDocumentDownload(token?: string) {
  return useMutation({
    mutationFn: (document: ProfileDocument) =>
      api.downloadDocument(
        document.download_path,
        `${document.title}.pdf`.replace(/[\\/:*?"<>|]+/g, " "),
        token,
      ),
  });
}
