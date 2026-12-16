// Spec 020 part 4: the Employees list read (one bounded page per request).
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as api from "../api/admin-employees";
import type { EmployeesParams } from "../model/employees-list";
import { adminKey } from "./admin-common";

export const employeesListKey = [...adminKey, "employees-list"] as const;

export function useEmployeesList(params: EmployeesParams, enabled = true) {
  return useQuery({
    queryKey: [...employeesListKey, JSON.stringify(params)],
    queryFn: ({ signal }) => api.listEmployees(params, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
