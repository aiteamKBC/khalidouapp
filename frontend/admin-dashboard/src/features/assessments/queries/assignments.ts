// Query and action adapters for "Who is this for?" assignment rules.
// Every key sits under the admin assessment key (cleared when the identity
// changes); every list is bounded and every read is lazy (enabled flags).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as api from "../api/assignments";
import type {
  AudienceDefinition,
  BulkAssignBody,
  BulkAssignSaveBody,
  RuleCreateBody,
  RuleFilters,
  RuleStatusBody,
  RuleUpdateBody,
  SavedAudienceBody,
  TestLimitsBody,
} from "../model/assignments";
import { ApiClientError } from "../api/http";
import { adminKey, errorCode, errorMessage } from "./admin-common";
import { useAssessmentAccess } from "./access";

const rulesKey = [...adminKey, "rules"] as const;
const keys = {
  list: (filters: RuleFilters) =>
    [
      ...rulesKey,
      "list",
      filters.status,
      filters.delivery,
      filters.instrument_id,
      filters.source,
      filters.search.trim(),
      filters.page,
      filters.page_size ?? 0,
    ] as const,
  detail: (id: string) => [...rulesKey, "detail", id] as const,
  preview: [...rulesKey, "preview"] as const,
  saved: [...rulesKey, "audiences"] as const,
  options: [...rulesKey, "options"] as const,
  team: (teamId: string) => [...rulesKey, "team", teamId] as const,
  person: (employeeId: string) => [...rulesKey, "person", employeeId] as const,
  people: (scope: string) => [...rulesKey, "picker-people", scope] as const,
};

/** The count the server wants confirmed (409 ASSESSMENT_RULE_CONFIRM), else undefined. */
export function confirmDetails(error: unknown): Record<string, unknown> | undefined {
  return error instanceof ApiClientError && error.code === "ASSESSMENT_RULE_CONFIRM"
    ? (error.details ?? {})
    : undefined;
}

/** What to say when a rule action fails (revision conflicts and gone rules in plain words). */
export const ruleErrorText = (error: unknown, fallback: string) =>
  errorCode(error) === "HCI_REVISION_CONFLICT"
    ? "Someone changed this rule meanwhile. Close it and open it again to see their changes."
    : errorCode(error) === "ASSESSMENTS_NOT_FOUND"
      ? "This rule or test no longer exists."
      : errorMessage(error, fallback);

// ---- reads ---------------------------------------------------------------------------

export function useRules(filters: RuleFilters, enabled = true) {
  return useQuery({
    queryKey: keys.list(filters),
    queryFn: ({ signal }) => api.listRules(filters, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 20_000,
  });
}

export function useRule(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: ({ signal }) => api.getRule(id, signal),
    enabled: enabled && Boolean(id),
    staleTime: 0,
  });
}

export function useAudienceOptions(enabled = true) {
  return useQuery({
    queryKey: keys.options,
    queryFn: ({ signal }) => api.getAudienceOptions(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSavedAudiences(enabled = true) {
  return useQuery({
    queryKey: keys.saved,
    queryFn: ({ signal }) => api.listSavedAudiences(signal),
    enabled,
    staleTime: 60_000,
    select: (data) => data.items,
  });
}

export function useTeamTests(teamId: string, enabled = true) {
  return useQuery({
    queryKey: keys.team(teamId),
    queryFn: ({ signal }) => api.getTeamTests(teamId, signal),
    enabled: enabled && Boolean(teamId),
    staleTime: 30_000,
    select: (data) => data.items,
  });
}

export function usePersonRules(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: keys.person(employeeId),
    queryFn: ({ signal }) => api.getPersonRules(employeeId, signal),
    enabled: enabled && Boolean(employeeId),
    staleTime: 30_000,
    select: (data) => data.items,
  });
}

/** People for the picker (with email, for pasted lists). Leaders: their teams only. */
export function usePickerPeople(enabled = true) {
  const access = useAssessmentAccess();
  const scope = access.data?.is_hr ? undefined : (access.data?.leader_team_ids ?? []);
  return useQuery({
    queryKey: keys.people(scope ? [...scope].sort().join(",") : "all"),
    queryFn: async ({ signal }) => {
      const rows = await api.listPickerPeople(scope, signal);
      return scope ? rows.filter((row) => row.teamIds.some((id) => scope.includes(id))) : rows;
    },
    enabled: enabled && access.isSuccess && (scope === undefined || scope.length > 0),
    staleTime: 5 * 60_000,
  });
}

/** The value after it has stopped changing for `ms` milliseconds. */
function useSettled<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export type PreviewChoice =
  | { audience: AudienceDefinition; saved_audience_id?: undefined }
  | { saved_audience_id: string; audience?: undefined }
  | null;

/**
 * Live "This reaches N people". Waits 400 ms after the last change, and asks
 * for one name only: the list dialog pages separately. `choice` null = not ready.
 */
export function useReachCount(choice: PreviewChoice, instrumentId: string | undefined) {
  const text = choice ? JSON.stringify(choice) : "";
  const settled = useSettled(text, 400);
  const query = useQuery({
    queryKey: [...keys.preview, "count", instrumentId ?? "", settled],
    queryFn: ({ signal }) =>
      api.previewAudience(
        { ...JSON.parse(settled), instrument_id: instrumentId || undefined, page: 1, page_size: 1 },
        signal,
      ),
    enabled: Boolean(settled),
    staleTime: 15_000,
    retry: false,
  });
  return { ...query, settling: text !== settled };
}

/** The paged "See the list" read (page size 50, optional name search). */
export function useAudiencePeople(
  choice: PreviewChoice,
  instrumentId: string | undefined,
  page: number,
  search: string,
  enabled: boolean,
) {
  const settledSearch = useSettled(search.trim(), 300);
  const text = choice ? JSON.stringify(choice) : "";
  return useQuery({
    queryKey: [...keys.preview, "list", instrumentId ?? "", text, page, settledSearch],
    queryFn: ({ signal }) =>
      api.previewAudience(
        {
          ...JSON.parse(text),
          instrument_id: instrumentId || undefined,
          page,
          page_size: 50,
          search: settledSearch || undefined,
        },
        signal,
      ),
    enabled: enabled && Boolean(text),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

/**
 * Reach of a bulk assignment: who it reaches (first 50) and the tests refused.
 * Waits 400 ms after the last change; `body` null = not ready to ask.
 */
export function useBulkPreview(body: BulkAssignBody | null) {
  const text = body ? JSON.stringify(body) : "";
  const settled = useSettled(text, 400);
  const query = useQuery({
    queryKey: [...keys.preview, "bulk", settled],
    queryFn: ({ signal }) => api.previewBulkAssign(JSON.parse(settled) as BulkAssignBody, signal),
    enabled: Boolean(settled),
    staleTime: 0,
    retry: false,
  });
  return { ...query, settling: text !== settled };
}

// ---- actions ---------------------------------------------------------------------------

function useSettle() {
  const client = useQueryClient();
  // Rules change the bank phrase, test details, profiles and catalogues too.
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: rulesKey }),
      client.invalidateQueries({ queryKey: [...adminKey, "bank"] }),
      client.invalidateQueries({ queryKey: [...adminKey, "test"] }),
      client.invalidateQueries({ queryKey: [...adminKey, "employee"] }),
    ]);
}

export function useRuleActions() {
  const settle = useSettle();
  return {
    create: useMutation({
      mutationFn: (body: RuleCreateBody) => api.createRule(body),
      onSuccess: settle,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; body: RuleUpdateBody }) =>
        api.updateRule(input.id, input.body),
      onSuccess: settle,
    }),
    status: useMutation({
      mutationFn: (input: { id: string; body: RuleStatusBody }) =>
        api.changeRuleStatus(input.id, input.body),
      onSuccess: settle,
    }),
    duplicate: useMutation({
      mutationFn: (input: { id: string; requestKey: string }) =>
        api.duplicateRule(input.id, input.requestKey),
      onSuccess: settle,
    }),
    bulk: useMutation({
      mutationFn: (body: BulkAssignSaveBody) => api.bulkAssign(body),
      onSuccess: settle,
    }),
  };
}

export function useSavedAudienceActions() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: keys.saved });
  return {
    create: useMutation({
      mutationFn: (body: SavedAudienceBody) => api.createSavedAudience(body),
      onSuccess: settle,
    }),
    update: useMutation({
      mutationFn: (input: {
        id: string;
        body: Partial<SavedAudienceBody> & { expected_revision: number };
      }) => api.updateSavedAudience(input.id, input.body),
      onSuccess: settle,
    }),
    remove: useMutation({
      mutationFn: (input: { id: string; revision: number }) =>
        api.deleteSavedAudience(input.id, input.revision),
      onSuccess: settle,
    }),
  };
}

export function useTestLimits(instrumentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TestLimitsBody) => api.updateTestLimits(instrumentId, body),
    onSuccess: async (detail) => {
      if (detail && typeof detail === "object" && "instrument_id" in detail)
        client.setQueryData([...adminKey, "test", instrumentId], detail);
      await Promise.all([
        client.invalidateQueries({ queryKey: [...adminKey, "test", instrumentId], exact: true }),
        client.invalidateQueries({ queryKey: [...adminKey, "bank"] }),
      ]);
    },
  });
}
