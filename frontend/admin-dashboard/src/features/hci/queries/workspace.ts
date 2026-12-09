import { useQueryClient } from "@tanstack/react-query";
import * as api from "../workspace-api";
import { useHciRead } from "./data";
import { useHciSession } from "./HciSession";

export const useWorkspaceOverview = (department: string) =>
  useHciRead(["workspace", "overview", department], "hci.results.view", (signal) =>
    api.overview(department, signal),
  );
export const useWorkspacePeople = (input: Parameters<typeof api.people>[0]) =>
  useHciRead(["workspace", "people", input], "hci.profiles.view", (signal) =>
    api.people(input, signal),
  );
export const useWorkspaceCatalog = (input: Parameters<typeof api.catalog>[0]) =>
  useHciRead(["workspace", "catalog", input], "hci.content.view", (signal) =>
    api.catalog(input, signal),
  );
export const useWorkspaceProfile = (id: string) =>
  useHciRead(
    ["workspace", "profile", id],
    "hci.profiles.view",
    (signal) => api.profile(id, signal),
    Boolean(id),
  );
// Restricted keys are requested only after an authorized assessor explicitly opens the editor.
export const useAnswerKeys = (id: string, page: number) =>
  useHciRead(
    ["workspace", "answer-keys", id, page],
    "hci.assessor.view",
    (signal) => api.keys(id, page, signal),
    Boolean(id),
    true,
  );
export const useDepartmentAudience = (id: string, department: string, page: number) =>
  useHciRead(
    ["workspace", "audience", id, department, page],
    "hci.campaigns.manage",
    (signal) => api.departmentAudience(id, department, page, signal),
    Boolean(id && department),
  );
export const useDemonstration = (id: string) =>
  useHciRead(
    ["workspace", "demonstration", id],
    "hci.results.restricted",
    (signal) => api.demonstration(id, signal),
    Boolean(id),
  );
export function useWorkspaceActions() {
  const { assertCurrent, scope } = useHciSession();
  const client = useQueryClient();
  async function execute<T>(action: () => Promise<T>) {
    assertCurrent();
    const result = await action();
    assertCurrent();
    await client.invalidateQueries({ queryKey: ["hci", scope] });
    assertCurrent();
    return result;
  }
  return {
    savePhoto: (...args: Parameters<typeof api.savePhoto>) => execute(() => api.savePhoto(...args)),
    saveKey: (...args: Parameters<typeof api.saveKey>) => execute(() => api.saveKey(...args)),
    allocateDepartment: (...args: Parameters<typeof api.allocateDepartment>) =>
      execute(() => api.allocateDepartment(...args)),
    prepareDemonstration: (id: string) => execute(() => api.prepareDemonstration(id)),
  };
}
