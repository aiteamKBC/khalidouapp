import { apiFetch, apiFetchWithMeta, apiImageFile, apiFile, withQuery } from "@/api/client";
import type { HciPage } from "./model/contracts";
import type {
  Assignment,
  Campaign,
  DepartmentEligibility,
  DevelopmentAction,
  DimensionResult,
  EmployeeAssignmentSummary,
  HumanResponses,
} from "./model/delivery";

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
async function page<T>(path: string, signal: AbortSignal): Promise<HciPage<T>> {
  const result = await apiFetchWithMeta<T[]>(path, { signal });
  return { data: result.data, meta: result.meta as unknown as HciPage<T>["meta"] };
}
export const campaigns = (p: number, signal: AbortSignal) =>
  page<Campaign>(withQuery("/hci/campaigns", { page: p, page_size: 25 }), signal);
export const createCampaign = (
  body: Omit<
    Campaign,
    "id" | "status" | "classification" | "revision" | "source_classification" | "privacy_notice"
  > & {
    request_key: string;
    governance_reference: string;
  },
) => apiFetch<Campaign>("/hci/campaigns", json("POST", body));
export const activate = (id: string, revision: number) =>
  apiFetch<Campaign>(
    `/hci/campaigns/${id}/activate`,
    json("POST", { expected_revision: revision }),
  );
export const close = (id: string, revision: number) =>
  apiFetch<Campaign>(`/hci/campaigns/${id}/close`, json("POST", { expected_revision: revision }));
export const assign = (
  id: string,
  revision: number,
  employee_ids: string[],
  timing_adjustments: {
    employee_id: string;
    extra_minutes: number;
    review_reference: string;
  }[] = [],
) =>
  apiFetch<{ created: number; already_assigned: number }>(
    `/hci/campaigns/${id}/assign`,
    json("POST", { expected_revision: revision, employee_ids, timing_adjustments }),
  );
export const recurrence = (id: string, revision: number, months: number | null) =>
  apiFetch<Campaign>(
    `/hci/campaigns/${id}/recurrence`,
    json("PUT", { expected_revision: revision, months }),
  );
export const eligibility = (id: string, signal: AbortSignal) =>
  apiFetch<DepartmentEligibility>(`/hci/departments/${id}/eligibility`, { signal });
export const scoringStatus = (id: string, signal: AbortSignal) =>
  apiFetch<{
    version_id: string;
    revision: number;
    scoring_ready: boolean;
    scoring_attached: boolean;
  }>(`/hci/versions/${id}/scoring-status`, { signal });
export const saveScoring = (id: string, revision: number, body: object) =>
  apiFetch<{ revision: number; scoring_attached: boolean }>(
    `/hci/versions/${id}/scoring`,
    json("PUT", { ...body, expected_revision: revision }),
  );
export const saveEligibility = (body: DepartmentEligibility) =>
  apiFetch<DepartmentEligibility>(
    `/hci/departments/${body.department_id}/eligibility`,
    json("PUT", {
      ...body,
      expected_revision: body.revision,
      department_id: undefined,
      revision: undefined,
    }),
  );
export const history = (id: string, p: number, signal: AbortSignal) =>
  page<EmployeeAssignmentSummary>(
    `/hci/employees/${id}/assignments?page=${p}&page_size=25`,
    signal,
  );
export const result = (id: string, signal: AbortSignal) =>
  apiFetch<{
    assignment_id: string;
    employee_id: string;
    result: DimensionResult;
    privacy?: {
      classification: string;
      mode: string;
      source_classification: string;
      capture_acknowledged_at: string | null;
      notice: string;
    };
  }>(`/hci/results/${id}`, { signal });
export const humanResponses = (id: string, signal: AbortSignal) =>
  apiFetch<HumanResponses>(`/hci/results/${id}/human-responses`, { signal });
export const markDimension = (
  id: string,
  revision: number,
  dimension: string,
  score: number,
  rubric_reference: string,
) =>
  apiFetch(
    `/hci/results/${id}/mark`,
    json("PUT", { expected_revision: revision, dimension, score, rubric_reference }),
  );
export const actions = (id: string, p: number, signal: AbortSignal) =>
  page<DevelopmentAction>(`/hci/employees/${id}/actions?page=${p}&page_size=25`, signal);
export const createAction = (body: {
  employee_id: string;
  title: string;
  due_at: string;
  learning_need?: string;
  agreed_action?: string;
  responsible_owner?: string;
  follow_up_assignment_id?: string | null;
  shared_with_employee?: boolean;
}) => apiFetch<DevelopmentAction>("/hci/actions", json("POST", body));
export const reviewAction = (
  id: string,
  revision: number,
  state: string,
  review_note: string,
  details: { progress_percent?: number; outcome_evidence?: string } = {},
) =>
  apiFetch<DevelopmentAction>(
    `/hci/actions/${id}`,
    json("PATCH", { expected_revision: revision, state, review_note, ...details }),
  );
export const ownList = (token: string, p: number, signal: AbortSignal, view = "all") =>
  apiFetch<Assignment[]>(
    withQuery("/hci/me/assignments", { page: p, page_size: 25, view }),
    { signal },
    token,
  );
export const ownDevelopment = (token: string, p: number, signal: AbortSignal) =>
  apiFetch<DevelopmentAction[]>(
    withQuery("/hci/me/development-actions", { page: p, page_size: 25 }),
    { signal },
    token,
  );
export const ownDetail = (token: string, id: string, signal: AbortSignal) =>
  apiFetch<Assignment>(`/hci/me/assignments/${id}`, { signal }, token);
export const ownFigure = (token: string, id: string, asset: string, signal: AbortSignal) =>
  apiImageFile(`/hci/me/assignments/${id}/figures/${asset}`, signal, token);
export const ownWrite = (
  token: string,
  id: string,
  action: "start" | "answers" | "submit" | "withdraw",
  body: unknown,
) =>
  apiFetch<Assignment>(
    `/hci/me/assignments/${id}/${action}`,
    json(action === "answers" ? "PUT" : "POST", body),
    token,
  );
export const uploadResponse = (token: string, id: string, item: string, file: File) =>
  apiFetch<{ id: string; original_name: string; content_type: string }>(
    withQuery(`/hci/me/assignments/${id}/attachments`, { item_id: item, filename: file.name }),
    {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    },
    token,
  );
export const ownResponseFile = (token: string, id: string, asset: string, signal: AbortSignal) =>
  apiFile(`/hci/me/assignments/${id}/attachments/${asset}`, signal, token);
export const assessorResponseFile = (id: string, asset: string, signal: AbortSignal) =>
  apiFile(`/hci/results/${id}/attachments/${asset}`, signal);
