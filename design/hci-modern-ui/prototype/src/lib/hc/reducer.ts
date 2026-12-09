import { buildExampleAssignments, createInitialState } from "./data";
import {
  buildEmployee,
  INSTRUCTIONS_MAX,
  nextEmployeeId,
  validateNewEmployee,
  type NewEmployeeInput,
} from "./people";
import { eligibility, inUseVersion } from "./selectors";
import type { Assignment, AssignmentMode, HcState, Section } from "./types";

export type HcAction =
  | { type: "saveDraft"; assessmentId: string; sections: Section[] }
  | { type: "discardDraft"; assessmentId: string }
  | {
      type: "assign";
      mode: AssignmentMode;
      assessmentId: string;
      /** The recipients the admin saw in the review. Nobody is added to this list later. */
      employeeIds: string[];
      /** Department mode only: recipients outside this department are dropped. */
      departmentId?: string;
      startOn: string;
      dueOn: string;
      /** Individual mode only. */
      instructions?: string;
    }
  | { type: "addEmployee"; input: NewEmployeeInput }
  | { type: "setPilot"; employeeId: string; pilot: boolean }
  | { type: "setPhoto"; employeeId: string; photoUrl: string | null }
  | { type: "loadExamples" }
  | { type: "reset" };

/**
 * Assignments are created only by "assign" (and the explicit "loadExamples").
 * Adding a person, changing a photo or flag, or editing a questionnaire never assigns anything.
 */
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
      if (!action.startOn || !action.dueOn || action.dueOn < action.startOn) return state;
      const requested = [...new Set(action.employeeIds)];
      if (action.mode === "individual" && requested.length !== 1) return state;
      if (action.mode === "department" && !action.departmentId) return state;
      const allowed = new Map(
        eligibility(state, assessment.id)
          .filter((e) => e.eligible)
          .map((e) => [e.employee.id, e.employee]),
      );
      const recipients = requested.filter((id) => {
        const employee = allowed.get(id);
        if (!employee) return false;
        return action.mode !== "department" || employee.departmentId === action.departmentId;
      });
      const instructions =
        action.mode === "individual"
          ? (action.instructions ?? "").trim().slice(0, INSTRUCTIONS_MAX) || null
          : null;
      const start = state.assignments.filter((a) => a.previewCreated).length;
      const created: Assignment[] = recipients.map((employeeId, i) => ({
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
        mode: action.mode,
        instructions,
      }));
      return { ...state, assignments: [...state.assignments, ...created] };
    }
    case "addEmployee": {
      if (Object.keys(validateNewEmployee(state, action.input)).length > 0) return state;
      const employee = buildEmployee(nextEmployeeId(state), action.input);
      return { ...state, employees: [...state.employees, employee] };
    }
    case "setPilot": {
      return {
        ...state,
        employees: state.employees.map((e) =>
          e.id === action.employeeId ? { ...e, pilot: action.pilot } : e,
        ),
      };
    }
    case "setPhoto": {
      return {
        ...state,
        employees: state.employees.map((e) =>
          e.id === action.employeeId ? { ...e, photoUrl: action.photoUrl } : e,
        ),
      };
    }
    case "loadExamples": {
      if (state.examplesLoaded) return state;
      // Records the admin already created by hand win over an example for the same pair.
      const taken = new Set(state.assignments.map((a) => `${a.employeeId}:${a.assessmentId}`));
      const examples = buildExampleAssignments().filter(
        (a) => !taken.has(`${a.employeeId}:${a.assessmentId}`),
      );
      return { ...state, assignments: [...examples, ...state.assignments], examplesLoaded: true };
    }
    case "reset":
      return createInitialState();
  }
}
