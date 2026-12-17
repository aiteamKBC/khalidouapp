// Spec 020 part 4: the Employees list endpoint. Thin transport only.

import type { EmployeeRow, EmployeesParams } from "../model/employees-list";
import { withQuery } from "./http";
import { paged } from "./admin-exams";

export const listEmployees = (params: EmployeesParams, signal?: AbortSignal) =>
  paged<EmployeeRow>(withQuery("/assessments/employees", params), signal);
