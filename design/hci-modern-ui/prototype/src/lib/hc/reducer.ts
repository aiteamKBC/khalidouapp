import { createInitialState } from "./data";
import { eligibility, inUseVersion } from "./selectors";
import type { Assignment, HcState, Section } from "./types";

export type HcAction =
  | { type: "saveDraft"; assessmentId: string; sections: Section[] }
  | { type: "discardDraft"; assessmentId: string }
  | { type: "assign"; assessmentId: string; employeeIds: string[]; startOn: string; dueOn: string }
  | { type: "reset" };

export function hcReducer(state: HcState, action: HcAction): HcState {
  switch (action.type) {
    case "saveDraft": {
      return {
        ...state,
        assessments: state.assessments.map((a) => {
          if (a.id !== action.assessmentId) return a;
          const sections = structuredClone(action.sections);
          const hasDraft = a.versions.some((v) => v.state === "draft");
          // The version in use is never edited: attempts keep the version and score they were taken on.
          const versions = hasDraft
            ? a.versions.map((v) => (v.state === "draft" ? { ...v, sections } : v))
            : [
                ...a.versions,
                {
                  version: Math.max(...a.versions.map((v) => v.version)) + 1,
                  state: "draft" as const,
                  sections,
                },
              ];
          return { ...a, versions };
        }),
      };
    }
    case "discardDraft": {
      return {
        ...state,
        assessments: state.assessments.map((a) =>
          a.id === action.assessmentId && a.versions.some((v) => v.state === "in_use")
            ? { ...a, versions: a.versions.filter((v) => v.state !== "draft") }
            : a,
        ),
      };
    }
    case "assign": {
      const assessment = state.assessments.find((a) => a.id === action.assessmentId);
      const version = assessment ? inUseVersion(assessment) : null;
      if (!assessment || !version) return state;
      const allowed = new Set(
        eligibility(state, assessment.id)
          .filter((e) => e.eligible)
          .map((e) => e.employee.id),
      );
      const start = state.assignments.length;
      const created: Assignment[] = action.employeeIds
        .filter((id) => allowed.has(id))
        .map((employeeId, i) => ({
          id: `p${start + i + 1}`,
          employeeId,
          assessmentId: assessment.id,
          version: version.version,
          assignedOn: state.today,
          startOn: action.startOn,
          dueOn: action.dueOn,
          state: "not_started",
          completedOn: null,
          scorePercent: null,
          dimensionResults: null,
          previewCreated: true,
        }));
      return { ...state, assignments: [...state.assignments, ...created] };
    }
    case "reset":
      return createInitialState();
  }
}
