import { apiFetch, withQuery } from "./client";

export type LatenessBracket = { after_minutes: number; deduct_days: number | string; note: string };
export type DeductionPolicyInput = {
  starts_on: string;
  enabled: boolean;
  brackets: LatenessBracket[];
};
export type DeductionPolicy = DeductionPolicyInput & { id: string; created_at: string };
export type DeductionRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  date: string;
  policy_id: string;
  late_minutes: number;
  threshold_minutes: number;
  deduct_days: number;
  amount: number;
  currency: string;
  reason: string;
};
export type DeductionReport = {
  rows: DeductionRow[];
  count: number;
  total_days: number;
  totals_by_currency: Record<string, number>;
};

export const getDeductionPolicies = (signal?: AbortSignal) =>
  apiFetch<DeductionPolicy[]>("/deductions/policies", { signal });

export const saveDeductionPolicy = (input: DeductionPolicyInput) =>
  apiFetch<DeductionPolicy>("/deductions/policies", {
    method: "POST",
    body: JSON.stringify(input),
  });

export function getDeductions(start: string, end: string, signal?: AbortSignal, token?: string) {
  return apiFetch<DeductionReport>(
    withQuery(token ? "/employee-portal/deductions" : "/deductions", {
      start_date: start,
      end_date: end,
    }),
    { signal },
    token,
  );
}
