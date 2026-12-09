import { useQueryClient } from "@tanstack/react-query";
import * as api from "../delivery-api";
import { useHciRead } from "./data";
import { useHciSession } from "./HciSession";

export const useCampaigns = (page: number) =>
  useHciRead(["campaigns", page], "hci.campaigns.view", (signal) => api.campaigns(page, signal));
export const useEligibility = (id: string) =>
  useHciRead(
    ["eligibility", id],
    "hci.departments.view",
    (signal) => api.eligibility(id, signal),
    Boolean(id),
  );
export const useScoringStatus = (id: string) =>
  useHciRead(
    ["scoring-status", id],
    "hci.assessor.view",
    (signal) => api.scoringStatus(id, signal),
    Boolean(id),
  );
export const useHistory = (id: string, page: number) =>
  useHciRead(["history", id, page], "hci.results.view", (signal) => api.history(id, page, signal));
export const useResult = (id: string) =>
  useHciRead(["result", id], "hci.results.view", (signal) => api.result(id, signal), Boolean(id));
export const useHumanResponses = (id: string) =>
  useHciRead(
    ["human-responses", id],
    "hci.assessor.manage",
    (signal) => api.humanResponses(id, signal),
    Boolean(id),
  );
export const useAssessorResponseFile = (id: string, asset: string) =>
  useHciRead(
    ["assessor-response-file", id, asset],
    "hci.assessor.manage",
    (signal) => api.assessorResponseFile(id, asset, signal),
    Boolean(id && asset),
    true,
  );
export const useActions = (id: string, page: number) =>
  useHciRead(["actions", id, page], "hci.profiles.view", (signal) => api.actions(id, page, signal));
export function useDeliveryActions() {
  const { assertCurrent, scope } = useHciSession();
  const client = useQueryClient();
  async function execute<T>(operation: () => Promise<T>) {
    assertCurrent();
    const value = await operation();
    assertCurrent();
    await client.invalidateQueries({ queryKey: ["hci", scope] });
    assertCurrent();
    return value;
  }
  return {
    createCampaign: (body: Parameters<typeof api.createCampaign>[0]) =>
      execute(() => api.createCampaign(body)),
    activate: (id: string, revision: number) => execute(() => api.activate(id, revision)),
    close: (id: string, revision: number) => execute(() => api.close(id, revision)),
    recurrence: (id: string, revision: number, months: number | null) =>
      execute(() => api.recurrence(id, revision, months)),
    assign: (...args: Parameters<typeof api.assign>) => execute(() => api.assign(...args)),
    saveEligibility: (body: Parameters<typeof api.saveEligibility>[0]) =>
      execute(() => api.saveEligibility(body)),
    saveScoring: (id: string, revision: number, body: object) =>
      execute(() => api.saveScoring(id, revision, body)),
    markDimension: (
      id: string,
      revision: number,
      dimension: string,
      score: number,
      reference: string,
    ) => execute(() => api.markDimension(id, revision, dimension, score, reference)),
    createAction: (body: Parameters<typeof api.createAction>[0]) =>
      execute(() => api.createAction(body)),
    reviewAction: (...args: Parameters<typeof api.reviewAction>) =>
      execute(() => api.reviewAction(...args)),
  };
}
