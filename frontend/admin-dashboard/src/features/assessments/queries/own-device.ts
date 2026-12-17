// Spec 022: query and action adapters for own-device exams and exam windows.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/admin-own-device";
import { adminKey } from "./admin-common";

const keys = {
  settings: [...adminKey, "settings"] as const,
  readiness: [...adminKey, "tracker-readiness"] as const,
  requests: [...adminKey, "requests"] as const,
  employee: [...adminKey, "employee"] as const,
  codes: [...adminKey, "exam-codes"] as const,
};

/** The company switch and the company's time zone (HR and team leaders may read it). */
export function useAssessmentSettings(enabled = true) {
  return useQuery({
    queryKey: keys.settings,
    queryFn: ({ signal }) => api.getAssessmentSettings(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** The company's zone for window inputs; null until settings load. */
export function useCompanyTimeZone(enabled = true) {
  return useAssessmentSettings(enabled).data?.time_zone ?? null;
}

/** The zone plus whether loading it failed, so window fields can offer Retry. */
export type CompanyZone = { timeZone: string | null; failed: boolean; retry: () => void };

export function useCompanyZone(enabled = true): CompanyZone {
  const settings = useAssessmentSettings(enabled);
  return {
    timeZone: settings.data?.time_zone ?? null,
    failed: settings.isError && !settings.data,
    retry: () => void settings.refetch(),
  };
}

export function useSaveAssessmentSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ownDeviceExams: boolean) =>
      api.putAssessmentSettings({ own_device_exams: ownDeviceExams }),
    onSuccess: (saved) => client.setQueryData(keys.settings, saved),
  });
}

export function useSetRequestWindow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      requestId: string;
      body: { available_from: string | null; available_until: string | null };
    }) => api.setRequestAvailability(input.requestId, input.body),
    onSuccess: () =>
      Promise.all(
        [keys.requests, keys.employee, keys.codes].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

export function useTrackerReadiness(instrumentId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: [...keys.readiness, instrumentId ?? "none"],
    queryFn: ({ signal }) => api.getTrackerReadiness(instrumentId ?? "", signal),
    enabled: enabled && Boolean(instrumentId),
    staleTime: 60_000,
    retry: false,
  });
}
