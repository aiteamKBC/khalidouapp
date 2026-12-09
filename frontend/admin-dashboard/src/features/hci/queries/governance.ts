import { useQueryClient } from "@tanstack/react-query";
import * as api from "../governance-api";
import { useHciRead } from "./data";
import { useHciSession } from "./HciSession";
import type { HciCapability } from "../model/contracts";
export const useCatalogOptions = (
  capability: HciCapability = "hci.profiles.view",
  enabled = true,
) => useHciRead(["catalog-options"], capability, api.options, enabled);
export const useCatalogDefaults = () =>
  useHciRead(["catalog-defaults"], "hci.settings.view", api.defaults);
export const useCatalogs = (page: number) =>
  useHciRead(["catalogs", page], "hci.settings.view", (signal) => api.catalogs(page, signal));
export const useCatalog = (id: string) =>
  useHciRead(
    ["catalog", id],
    "hci.settings.view",
    (signal) => api.catalog(id, signal),
    Boolean(id),
  );
export const useValidation = (id: string, page: number) =>
  useHciRead(
    ["validation", id, page],
    "hci.content.view",
    (signal) => api.validation(id, page, signal),
    Boolean(id),
  );
export const useCoverage = (
  id: string,
  track: string,
  stack: string,
  level: string,
  blueprint: string,
  enabled: boolean,
  departmentId?: string,
) =>
  useHciRead(
    ["coverage", id, track, stack, level, blueprint, departmentId],
    "hci.content.view",
    (signal) => api.coverage(id, track, stack, level, blueprint, signal, departmentId),
    enabled && Boolean(id && track && stack && level),
  );
export const useAssessmentTemplates = () =>
  useHciRead(["assessment-templates"], "hci.campaigns.view", api.templates);
export const useSuggestedWindow = (kind: string) =>
  useHciRead(
    ["suggested-window", kind],
    "hci.campaigns.view",
    (signal) => api.suggestedWindow(kind, signal),
    false,
  );
export const usePlans = (page: number) =>
  useHciRead(["plans", page], "hci.campaigns.view", (signal) => api.plans(page, signal));
export const usePlan = (id: string) =>
  useHciRead(["plan", id], "hci.campaigns.view", (signal) => api.plan(id, signal), Boolean(id));
export const useCalendar = (start: string, end: string, page: number) =>
  useHciRead(["calendar", start, end, page], "hci.campaigns.view", (signal) =>
    api.calendar(start, end, page, signal),
  );
export const useReports = (page: number) =>
  useHciRead(["reports", page], "hci.analytics.view", (signal) => api.reports(page, signal));
export const useReport = (id: string) =>
  useHciRead(
    ["report", id],
    "hci.analytics.view",
    (signal) => api.report(id, signal),
    Boolean(id),
    true,
  );
export function useGovernanceActions() {
  const { assertCurrent, scope } = useHciSession();
  const client = useQueryClient();
  async function run<T>(work: () => Promise<T>) {
    assertCurrent();
    const result = await work();
    assertCurrent();
    await client.invalidateQueries({ queryKey: ["hci", scope] });
    assertCurrent();
    return result;
  }
  return {
    createCatalog: (...args: Parameters<typeof api.createCatalog>) =>
      run(() => api.createCatalog(...args)),
    saveCatalog: (...args: Parameters<typeof api.saveCatalog>) =>
      run(() => api.saveCatalog(...args)),
    publishCatalog: (...args: Parameters<typeof api.publishCatalog>) =>
      run(() => api.publishCatalog(...args)),
    recordEvidence: (...args: Parameters<typeof api.recordEvidence>) =>
      run(() => api.recordEvidence(...args)),
    reviewEvidence: (...args: Parameters<typeof api.reviewEvidence>) =>
      run(() => api.reviewEvidence(...args)),
    createPlan: (...args: Parameters<typeof api.createPlan>) => run(() => api.createPlan(...args)),
    copyPlan: (...args: Parameters<typeof api.copyPlan>) => run(() => api.copyPlan(...args)),
    closePlan: (...args: Parameters<typeof api.closePlan>) => run(() => api.closePlan(...args)),
    repeatPlan: (...args: Parameters<typeof api.repeatPlan>) => run(() => api.repeatPlan(...args)),
    launchPlan: (...args: Parameters<typeof api.launchPlan>) => run(() => api.launchPlan(...args)),
    releaseReport: (...args: Parameters<typeof api.releaseReport>) =>
      run(() => api.releaseReport(...args)),
  };
}
