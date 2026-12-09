import { describe, expect, it } from "vitest";

import { createInitialState } from "@/lib/hc/data";
import { hcReducer } from "@/lib/hc/reducer";
import {
  assessmentStats,
  draftVersion,
  eligibility,
  employeeProgress,
  examOutcome,
  filterAssignments,
  inUseVersion,
  summarize,
} from "@/lib/hc/selectors";

const state = createInitialState();
const find = (id: string) => state.assessments.find((a) => a.id === id)!;
const attempt = (emp: string, assessment: string) =>
  state.assignments.find((a) => a.employeeId === emp && a.assessmentId === assessment)!;

describe("Human Capital preview rules", () => {
  it("counts employees separately from assignments, and assignment statuses add up", () => {
    const s = summarize(state.assignments, state.today);
    expect(s.assigned).toBe(32);
    expect(s.employeesAssigned).toBe(12);
    expect(s.completed + s.inProgress + s.notStarted + s.overdue).toBe(s.assigned);
    expect(s.overdue).toBe(4);
  });

  it("applies the same filter to every number", () => {
    const ai = filterAssignments(state, { departmentId: "ai" });
    const s = summarize(ai, state.today);
    expect(s.employeesAssigned).toBe(5);
    expect(ai.every((a) => ["e01", "e02", "e03", "e04", "e13"].includes(a.employeeId))).toBe(true);
  });

  it("keeps overview drill-downs on the same scoped assignments", () => {
    const ai = summarize(filterAssignments(state, { departmentId: "ai" }), state.today);
    expect([ai.completed, ai.assigned]).toEqual([8, 13]);
    const perAssessment = state.assessments.map((a) => assessmentStats(state, a.id, "ai"));
    const total = (key: "completed" | "assigned" | "inProgress" | "overdue") =>
      perAssessment.reduce((n, s) => n + s[key], 0);
    expect(total("completed")).toBe(ai.completed);
    expect(total("assigned")).toBe(ai.assigned);
    expect(total("inProgress")).toBe(ai.inProgress);
    expect(total("overdue")).toBe(ai.overdue);

    const one = summarize(
      filterAssignments(state, { departmentId: "ai", assessmentId: "a2" }),
      state.today,
    );
    expect(assessmentStats(state, "a2", "ai")).toEqual(one);
    const people = state.employees.filter((e) => employeeProgress(state, e.id, "a2").assigned > 0);
    expect(people.filter((e) => e.departmentId === "ai")).toHaveLength(one.employeesAssigned);
  });

  it("does not treat completion as passing", () => {
    const below = examOutcome(find("a1"), attempt("e02", "a1"));
    expect(below).toEqual({ kind: "below", score: 64, threshold: 70 });
    expect(examOutcome(find("a1"), attempt("e01", "a1")).kind).toBe("met");
  });

  it("gives surveys no pass/fail and shows a missing score as pending, not zero", () => {
    expect(examOutcome(find("a3"), attempt("e01", "a3")).kind).toBe("no_pass_fail");
    expect(examOutcome(find("a6"), attempt("e06", "a6")).kind).toBe("pending_review");
    expect(attempt("e06", "a6").scorePercent).toBeNull();
  });

  it("shows 3 of 5 completed for the sample profile", () => {
    const p = employeeProgress(state, "e01");
    expect([p.completed, p.assigned]).toEqual([3, 5]);
    expect(p.nextDue?.assessmentId).toBe("a4");
  });

  it("editing a used assessment creates a draft and leaves attempts on their version", () => {
    const original = inUseVersion(find("a1"))!;
    const edited = structuredClone(original.sections);
    edited[0]!.questions[0]!.text = "Changed in draft";
    const next = hcReducer(state, { type: "saveDraft", assessmentId: "a1", sections: edited });
    const a1 = next.assessments.find((a) => a.id === "a1")!;
    expect(inUseVersion(a1)).toEqual(original);
    expect(draftVersion(a1)?.version).toBe(2);
    expect(draftVersion(a1)?.sections[0]?.questions[0]?.text).toBe("Changed in draft");
    const kept = next.assignments.find((a) => a.employeeId === "e01" && a.assessmentId === "a1")!;
    expect([kept.version, kept.scorePercent]).toEqual([1, 86]);
  });

  it("keeps technical assessments to the AI Team and never guesses a specialization", () => {
    const techEligible = eligibility(state, "a1").filter((e) => e.eligible);
    expect(techEligible).toEqual([]);
    const backend = eligibility(state, "a7");
    expect(backend.filter((e) => e.eligible).map((e) => e.employee.id)).toEqual(["e01"]);
    expect(backend.find((e) => e.employee.id === "e04")?.reason).toBe(
      "Specialization not recorded",
    );
    expect(eligibility(state, "a1").find((e) => e.employee.id === "e05")?.reason).toBe(
      "Outside audience",
    );
  });

  it("assigns only eligible employees, on the version in use, as preview records", () => {
    const next = hcReducer(state, {
      type: "assign",
      assessmentId: "a5",
      employeeIds: ["e12", "e13", "e01"],
      startOn: "2026-12-10",
      dueOn: "2026-12-24",
    });
    const created = next.assignments.slice(state.assignments.length);
    expect(created.map((a) => a.employeeId)).toEqual(["e12"]);
    expect(created[0]).toMatchObject({ version: 1, state: "not_started", previewCreated: true });
  });
});
