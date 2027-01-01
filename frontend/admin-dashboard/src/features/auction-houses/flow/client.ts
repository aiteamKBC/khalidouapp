import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, apiFile } from "@/api/client";
import { save } from "../api/save-file";

export type Viewer = { scope: string; token?: string; employee?: boolean; owner?: boolean };
export type House = { id: string; name: string; company: boolean };
export type Person = { id: string; name: string; code: string };
export type Options = {
  people: Person[];
  testers: Person[];
  teams: boolean;
  keep: number;
  maximum: number;
  exclude_lead: string | null;
  manager: string | null;
};
export type Page<T> = { more: boolean; items: T[] };
export type Proposal = {
  id: string;
  house_id: string;
  title: string;
  description: string;
  house: string;
  source: string;
  requested_by?: string | null;
  state: string;
  reason: string | null;
  task_id: string | null;
};
export type Test = {
  id: string;
  title: string;
  description: string;
  note: string;
  revision: number;
  files: { id: string; name: string }[];
};
export type Delivery = {
  id: string;
  title: string;
  task_id: string;
  house_id: string;
  note: string;
  revision: number;
  required: boolean;
  checks: { id: string; state: string; name: string; note: string | null }[];
};
export type Grant = {
  employee_id: string;
  name: string;
  role: string;
  test: boolean;
  propose: boolean;
  approve: boolean;
  triage: boolean;
  assign_self: boolean;
  approve_self: boolean;
};
export type Policy = {
  version: string;
  restricted: boolean;
  test_required: boolean;
  manager_ids: string[];
  grants: Grant[];
};

const base = (v: Viewer) => (v.employee ? "/employee-portal" : "") + "/auction-houses/work/";
const workPath = (v: Viewer, path: string) =>
  !v.employee && path.startsWith("access/") ? "/settings/work/" + path : base(v) + path;
const scope = (v: Viewer) => ["work-flow", v.employee ? "employee" : "manager", v.scope];
export function useList<T>(v: Viewer, path: string) {
  return useQuery({
    queryKey: [...scope(v), path],
    enabled: Boolean(path),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) => apiFetch<T>(workPath(v, path), { signal }, v.token),
  });
}
export function useWrite(v: Viewer, onSaved?: () => void) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async ({
      path,
      body,
      method = "POST",
    }: {
      path: string;
      body: unknown;
      method?: string;
    }) =>
      apiFetch<{ id?: string }>(workPath(v, path), { method, body: JSON.stringify(body) }, v.token),
    onSuccess: async () => {
      onSaved?.();
      await cache.invalidateQueries({ queryKey: scope(v) });
    },
  });
}
export async function downloadTest(v: Viewer, item: Test, file: Test["files"][number]) {
  save(
    await apiFile(base(v) + "tests/" + item.id + "/files/" + file.id, undefined, v.token),
    file.name,
  );
}
