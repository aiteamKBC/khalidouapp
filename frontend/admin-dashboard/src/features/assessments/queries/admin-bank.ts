import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as api from "../api/admin-bank";
import type { Language } from "../model/contracts";
import type {
  AnswerKeysInput,
  BankFilters,
  CopyTestInput,
  DraftSaveInput,
  EditorItem,
  SpreadsheetImportInput,
  TestCreateInput,
  TestDetail,
  TestMetadataInput,
  TestPeopleFilters,
  WordImportInput,
} from "../model/admin-types";
import { followKeys as keysFollowingOptions } from "../model/admin-editor";
import { adminKey, errorCode } from "./admin-common";

const keys = {
  subjects: [...adminKey, "subjects"] as const,
  bank: [...adminKey, "bank"] as const,
  test: (id: string) => [...adminKey, "test", id] as const,
  preview: (id: string, language: Language) =>
    [...adminKey, "test", id, "preview", language] as const,
  keys: (id: string, versionId: string) => [...adminKey, "test", id, "keys", versionId] as const,
  image: (instrumentId: string, assetId: string) =>
    [...adminKey, "image", instrumentId, assetId] as const,
  markers: [...adminKey, "markers"] as const,
};

export function useSubjects(enabled = true) {
  return useQuery({
    queryKey: keys.subjects,
    queryFn: ({ signal }) => api.listSubjects(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSubjectActions() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: keys.subjects });
  return {
    create: useMutation({ mutationFn: api.createSubject, onSuccess: done }),
    update: useMutation({
      mutationFn: (input: { id: string; body: Parameters<typeof api.updateSubject>[1] }) =>
        api.updateSubject(input.id, input.body),
      onSuccess: done,
    }),
  };
}

/** People who may be named marker of a test (bounded list, id and name only). */
export function useMarkers(enabled = true) {
  return useQuery({
    queryKey: keys.markers,
    queryFn: ({ signal }) => api.listMarkers(signal),
    enabled,
    staleTime: 10 * 60_000,
  });
}

export function useBank(filters: BankFilters, enabled = true) {
  return useQuery({
    queryKey: [...keys.bank, filters],
    queryFn: ({ signal }) => api.listBank(filters, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/** Published tests for pickers (direct assign, mapping, rollouts). Bounded to one page. */
export function usePublishedTests(kind: BankFilters["kind"], enabled = true, search = "") {
  return useBank(
    {
      search,
      subject_id: "",
      level: "",
      track: "",
      kind,
      state: "published",
      mine: false,
      page: 1,
    },
    enabled,
  );
}

export function useTest(id: string) {
  return useQuery({
    queryKey: keys.test(id),
    queryFn: ({ signal }) => api.getTest(id, signal),
    enabled: Boolean(id),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useTestPreview(id: string, language: Language, enabled: boolean) {
  return useQuery({
    queryKey: keys.preview(id, language),
    queryFn: ({ signal }) => api.getTestPreview(id, { language }, signal),
    enabled: enabled && Boolean(id),
    staleTime: 0,
  });
}

/** Keys are read only when the panel is open; 403 ASSESSMENT_KEYS_FORBIDDEN is a state, not a crash. */
export function useAnswerKeys(id: string, versionId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: keys.keys(id, versionId ?? "none"),
    queryFn: ({ signal }) => api.getAnswerKeys(id, versionId!, signal),
    enabled: enabled && Boolean(versionId),
    retry: (count, error) => errorCode(error) !== "ASSESSMENT_KEYS_FORBIDDEN" && count < 1,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useTestActions(id: string) {
  const client = useQueryClient();
  const settle = async (detail?: TestDetail) => {
    if (detail) client.setQueryData(keys.test(id), detail);
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.test(id) }),
      client.invalidateQueries({ queryKey: keys.bank }),
    ]);
  };
  return {
    metadata: useMutation({
      mutationFn: (body: TestMetadataInput) => api.updateTestMetadata(id, body),
      onSuccess: settle,
    }),
    draft: useMutation({
      mutationFn: (body: DraftSaveInput) => api.saveTestDraft(id, body),
      onSuccess: settle,
    }),
    // Saving keys bumps the version revision, which the draft save expects next.
    keys: useMutation({
      mutationFn: (input: { versionId: string; body: AnswerKeysInput }) =>
        api.saveAnswerKeys(id, input.versionId, input.body),
      onSuccess: (_, input) =>
        Promise.all([
          client.invalidateQueries({ queryKey: keys.keys(id, input.versionId) }),
          client.invalidateQueries({ queryKey: keys.test(id), exact: true }),
        ]),
    }),
    publish: useMutation({
      mutationFn: (revision: number) => api.publishTest(id, revision),
      onSuccess: settle,
      // A refused publish lists its problems on the re-read test (current_version.problems).
      onError: () => client.invalidateQueries({ queryKey: keys.test(id), exact: true }),
    }),
    retire: useMutation({
      mutationFn: (revision: number) => api.retireTest(id, revision),
      onSuccess: settle,
    }),
    upload: useMutation({ mutationFn: (file: File) => api.uploadTestImage(id, file) }),
    /**
     * After a draft save whose options were added, removed or moved: rewrite
     * the saved keys so each follows its option (spec 020). True when keys
     * changed. A plain async call so it finishes even if the editor remounts.
     */
    followKeys: async (versionId: string, items: readonly EditorItem[]) => {
      const saved = await api.getAnswerKeys(id, versionId);
      const next = keysFollowingOptions(saved.answer_keys, items);
      if (!next.changed) return false;
      await api.saveAnswerKeys(id, versionId, {
        expected_revision: saved.revision,
        answer_keys: next.rows,
        scoring_methodology: saved.scoring_methodology,
        rubric: saved.rubric,
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.keys(id, versionId) }),
        client.invalidateQueries({ queryKey: keys.test(id), exact: true }),
      ]);
      return true;
    },
  };
}

export function useCreateTest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: TestCreateInput) => api.createTest(body),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.bank }),
  });
}

export function useCopyTest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; body: CopyTestInput }) => api.copyTest(input.id, input.body),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.bank }),
  });
}

export function useImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (
      request:
        | { source: "spreadsheet"; input: SpreadsheetImportInput }
        | { source: "word"; input: WordImportInput },
    ) =>
      request.source === "spreadsheet"
        ? api.importSpreadsheet(request.input)
        : api.importWord(request.input),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.bank }),
  });
}

export function useTemplateDownload() {
  return useMutation({
    mutationFn: async (format: "xlsx" | "csv") => ({
      format,
      blob: await api.downloadImportTemplate(format),
    }),
  });
}

/** Object URL for a private image; revoked when the component unmounts or the id changes. */
export function useTestImage(
  instrumentId: string,
  assetId: string | null | undefined,
  enabled = true,
) {
  const query = useQuery({
    queryKey: keys.image(instrumentId, assetId ?? "none"),
    queryFn: ({ signal }) => api.getTestImage(instrumentId, assetId!, signal),
    enabled: enabled && Boolean(instrumentId) && Boolean(assetId),
    staleTime: 10 * 60_000,
  });
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!query.data) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return {
    url,
    isPending: query.isPending && Boolean(assetId),
    isError: query.isError,
    refetch: query.refetch,
  };
}

// ---- People tab ---------------------------------------------------------------

/** Lives under the results key, so deleting or resetting an attempt refreshes it. */
export function useTestPeople(
  instrumentId: string,
  filters: TestPeopleFilters & { page: number },
  enabled = true,
) {
  return useQuery({
    queryKey: [
      ...adminKey,
      "results",
      "people",
      instrumentId,
      filters.person_type ?? "",
      filters.team_id ?? "",
      filters.status ?? "",
      filters.taken_from ?? "",
      filters.taken_to ?? "",
      filters.search?.trim() ?? "",
      filters.page,
    ],
    queryFn: ({ signal }) => api.getTestPeople(instrumentId, filters, signal),
    enabled: enabled && Boolean(instrumentId),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useExportTestPeople(instrumentId: string) {
  return useMutation({
    mutationFn: (filters: TestPeopleFilters) => api.exportTestPeople(instrumentId, filters),
  });
}
