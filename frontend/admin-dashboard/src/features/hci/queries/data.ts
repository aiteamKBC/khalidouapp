import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/api/client";
import * as api from "../api";
import {
  hasHci,
  type HciCapability,
  type ListInput,
  type LoadResult,
  type PageMeta,
} from "../model/contracts";
import { retryHci, useHciSession } from "./HciSession";

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed. Try again.";
}
export function isConflict(error: unknown) {
  return error instanceof ApiClientError && error.status === 409;
}
export interface HciReadState<T = unknown> {
  isPending: boolean;
  isError: boolean;
  data: T | undefined;
  error: unknown;
  refetch: () => unknown;
}
export function isRevalidationFailure(query: HciReadState): boolean {
  return (
    query.isError &&
    query.data !== undefined &&
    query.error instanceof Error &&
    retryHci(0, query.error)
  );
}
// Only for mounted editors/their frame. Query keys already bind identity, scope,
// record and page. Initial failures and authoritative denials still block; a
// transient revalidation failure must not unmount and erase local unsaved state.
export function asStableLoad<T>(query: HciReadState<T>): LoadResult<T> {
  return isRevalidationFailure(query) ? { status: "ready", data: query.data as T } : asLoad(query);
}
export function asLoad<T>(query: HciReadState<T>, pending = false): LoadResult<T> {
  if (pending || query.isPending) return { status: "loading" };
  if (query.isError || query.data === undefined)
    return {
      status: "error",
      message: errorMessage(query.error),
      onRetry: () => void query.refetch(),
    };
  return { status: "ready", data: query.data };
}
export function useHciRead<T>(
  key: readonly unknown[],
  capability: HciCapability,
  read: (signal: AbortSignal) => Promise<T>,
  enabled = true,
  immutable = false,
) {
  const { context, assertCurrent, scope } = useHciSession();
  return useQuery({
    queryKey: ["hci", scope, ...key],
    queryFn: async ({ signal }) => {
      assertCurrent();
      const result = await read(signal);
      assertCurrent();
      return result;
    },
    enabled: enabled && hasHci(context.data, capability),
    retry: retryHci,
    staleTime: immutable ? Infinity : 15_000,
    gcTime: immutable ? 0 : 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: false,
  });
}
export function useDeferredSearch(value: string) {
  const [effective, setEffective] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setEffective(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return { effective, pending: effective !== value };
}
function useHciList<T>(
  key: string,
  input: ListInput,
  capability: HciCapability,
  read: (signal: AbortSignal) => Promise<T>,
  enabled = true,
) {
  const search = useDeferredSearch(input.search ?? "");
  const query = useHciRead([key, input], capability, read, enabled && !search.pending);
  return { ...query, isPending: query.isPending || search.pending };
}
export const useDepartments = (input: ListInput & { active?: boolean }, enabled = true) =>
  useHciList(
    "departments",
    input,
    "hci.departments.view",
    (signal) => api.getDepartments(input, signal),
    enabled,
  );
export const useDepartment = (id: string, enabled = true) =>
  useHciRead(
    ["department", id],
    "hci.departments.view",
    (signal) => api.getDepartment(id, signal),
    enabled && Boolean(id),
  );
export const useEmployees = (input: ListInput & { department_id?: string; unassigned?: boolean }) =>
  useHciList("employees", input, "hci.profiles.view", (signal) => api.getEmployees(input, signal));
export const useProfile = (id: string) =>
  useHciRead(["profile", id], "hci.profiles.view", (signal) => api.getProfile(id, signal));
export const useAccess = (input: ListInput) =>
  useHciList("access", input, "hci.access.manage", (signal) => api.getAccess(input, signal));
export const useInstruments = (
  input: ListInput & { module?: string; state?: string; active?: boolean },
) =>
  useHciList("instruments", input, "hci.content.view", (signal) =>
    api.getInstruments(input, signal),
  );
export const useVersions = (id: string, input: ListInput) =>
  useHciRead(
    ["versions", id, input],
    "hci.content.view",
    (signal) => api.getVersions(id, input, signal),
    Boolean(id),
  );
export const useVersion = (id: string) =>
  useHciRead(["version", id], "hci.content.view", (signal) => api.getVersion(id, signal));
export const useQuestions = (id: string, input: ListInput) =>
  useHciRead(["questions", id, input], "hci.content.view", (signal) =>
    api.getQuestions(id, input, signal),
  );
export const useDraft = (id: string, enabled: boolean) =>
  useHciRead(
    ["draft", id],
    "hci.content.manage",
    (signal) => api.getDraftEditor(id, signal),
    enabled,
  );
export const useFigure = (id: string, enabled: boolean) =>
  useHciRead(
    ["figure", id],
    "hci.content.view",
    (signal) => api.getFigure(id, signal),
    enabled,
    true,
  );
export function paging(meta: PageMeta | undefined, page: number, change: (page: number) => void) {
  return {
    page,
    pageCount: meta?.total_pages,
    hasPrevious: page > 1,
    hasNext: meta ? page < meta.total_pages : false,
    onPrevious: () => change(page - 1),
    onNext: () => change(page + 1),
  };
}
export function useHciActions() {
  const { assertCurrent, scope } = useHciSession();
  const client = useQueryClient();
  async function execute<T>(operation: () => Promise<T>, roots: string[]): Promise<T> {
    assertCurrent();
    const result = await operation();
    assertCurrent();
    await Promise.all(
      roots.map((root) =>
        client.invalidateQueries({ queryKey: ["hci", scope, root], refetchType: "active" }),
      ),
    );
    assertCurrent();
    return result;
  }
  const content = ["instruments", "versions", "version", "questions", "draft"];
  return {
    createDepartment: (name: string) => execute(() => api.createDepartment(name), ["departments"]),
    updateDepartment: (...args: Parameters<typeof api.updateDepartment>) =>
      execute(
        () => api.updateDepartment(...args),
        ["departments", "department", "employees", "profile"],
      ),
    saveProfile: async (...args: Parameters<typeof api.saveProfile>) => {
      const result = await execute(() => api.saveProfile(...args), ["employees"]);
      client.setQueryData(["hci", scope, "profile", args[0]], result);
      return result;
    },
    saveAccess: (...args: Parameters<typeof api.saveAccess>) =>
      execute(() => api.saveAccess(...args), ["access"]),
    createInstrument: (...args: Parameters<typeof api.createInstrument>) =>
      execute(() => api.createInstrument(...args), ["instruments"]),
    setInstrumentStatus: (...args: Parameters<typeof api.setInstrumentStatus>) =>
      execute(() => api.setInstrumentStatus(...args), content),
    createVersion: (...args: Parameters<typeof api.createVersion>) =>
      execute(() => api.createVersion(...args), content),
    saveVersion: (...args: Parameters<typeof api.saveVersion>) =>
      execute(() => api.saveVersion(...args), content),
    changeVersionState: (...args: Parameters<typeof api.changeVersionState>) =>
      execute(() => api.changeVersionState(...args), content),
    publishVersion: (...args: Parameters<typeof api.publishVersion>) =>
      execute(() => api.publishVersion(...args), content),
    approveVersion: (...args: Parameters<typeof api.approveVersion>) =>
      execute(() => api.approveVersion(...args), content),
    cloneVersion: (...args: Parameters<typeof api.cloneVersion>) =>
      execute(() => api.cloneVersion(...args), content),
    uploadAssessor: (...args: Parameters<typeof api.uploadAssessor>) =>
      execute(
        () => api.uploadAssessor(...args),
        ["version", "versions", "instruments", "draft", "questions"],
      ),
    uploadAsset: (...args: Parameters<typeof api.uploadAsset>) =>
      execute(() => api.uploadAsset(...args), []),
  };
}
