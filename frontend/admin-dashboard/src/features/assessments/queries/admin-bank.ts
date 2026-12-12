import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as api from "../api/admin-bank";
import type {
  AnswerKeyRow,
  BankFilters,
  DraftSaveInput,
  TestCreateInput,
  TestDetail,
  TestMetadataInput,
} from "../model/admin-types";
import { adminKey, errorCode } from "./admin-common";

const keys = {
  subjects: [...adminKey, "subjects"] as const,
  bank: [...adminKey, "bank"] as const,
  test: (id: string) => [...adminKey, "test", id] as const,
  preview: (id: string) => [...adminKey, "test", id, "preview"] as const,
  keys: (id: string, versionId: string) => [...adminKey, "test", id, "keys", versionId] as const,
  image: (assetId: string) => [...adminKey, "image", assetId] as const,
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

export function useTestPreview(id: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.preview(id),
    queryFn: ({ signal }) => api.getTestPreview(id, signal),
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
    keys: useMutation({
      mutationFn: (input: { versionId: string; keys: AnswerKeyRow[]; revision: number }) =>
        api.saveAnswerKeys(id, input.versionId, {
          keys: input.keys,
          expected_revision: input.revision,
        }),
      onSuccess: (_, input) =>
        client.invalidateQueries({ queryKey: keys.keys(id, input.versionId) }),
    }),
    publish: useMutation({
      mutationFn: (revision: number) => api.publishTest(id, revision),
      onSuccess: settle,
    }),
    retire: useMutation({
      mutationFn: (revision: number) => api.retireTest(id, revision),
      onSuccess: settle,
    }),
    upload: useMutation({ mutationFn: (file: File) => api.uploadTestImage(id, file) }),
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
    mutationFn: (id: string) => api.copyTest(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.bank }),
  });
}

export function useImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: "spreadsheet" | "word"; file: File }) =>
      api.importFile(input.kind, input.file),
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
export function useTestImage(assetId: string | null | undefined, enabled = true) {
  const query = useQuery({
    queryKey: keys.image(assetId ?? "none"),
    queryFn: ({ signal }) => api.getTestImage(assetId!, signal),
    enabled: enabled && Boolean(assetId),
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
