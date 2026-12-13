import { useQuery } from "@tanstack/react-query";
import { assessmentAccess } from "../api/access";
import type { AssessmentAccess, AssessmentCapability } from "../model/contracts";

export const assessmentAccessKey = ["assessments", "access"] as const;

/** Lazily asks whether the Assessments section exists for this admin. */
export function useAssessmentAccess(enabled = true) {
  return useQuery({
    queryKey: assessmentAccessKey,
    queryFn: ({ signal }) => assessmentAccess(signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export const showsAssessments = (access: AssessmentAccess | undefined) =>
  Boolean(access?.enabled && (access.is_hr || access.is_leader));

export const can = (access: AssessmentAccess | undefined, capability: AssessmentCapability) =>
  Boolean(access?.enabled && access.capabilities.includes(capability));
