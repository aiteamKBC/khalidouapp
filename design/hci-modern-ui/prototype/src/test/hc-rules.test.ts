import { describe, expect, it } from "vitest";

import { createInitialState } from "@/lib/hc/data";
import { hcReducer } from "@/lib/hc/reducer";
import { photoProblem, PHOTO_MAX_BYTES, validateNewEmployee } from "@/lib/hc/people";
import {
  assessmentStats,
  departmentRoster,
  draftVersion,
  eligibility,
  employeeProgress,
  examOutcome,
  filterAssignments,
  inUseVersion,
  summarize,
} from "@/lib/hc/selectors";

// The optional example results, loaded the way Settings loads them.
const clean = createInitialState();
const state = hcReducer(clean, { type: "loadExamples" });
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
      mode: "department",
      departmentId: "support",
      assessmentId: "a5",
      employeeIds: ["e12", "e13", "e01", "e11"],
      startOn: "2026-12-10",
      dueOn: "2026-12-24",
    });
    const created = next.assignments.slice(state.assignments.length);
    expect(created.map((a) => a.employeeId)).toEqual(["e12"]);
    expect(created[0]).toMatchObject({ version: 1, state: "not_started", previewCreated: true });
  });
});

describe("Manual administration rules", () => {
  const window = { startOn: "2026-12-10", dueOn: "2026-12-24" };
  const newcomer = {
    name: "Test Person",
    jobTitle: "Senior Backend Engineer",
    departmentId: "ai",
    joinedOn: "2026-12-01",
  };

  it("starts with the roster and library and zero assignments; examples load only on request", () => {
    expect(clean.assignments).toEqual([]);
    expect(clean.employees.length).toBe(13);
    expect(clean.assessments.length).toBe(7);
    expect(state.assignments.length).toBe(32);
    expect(hcReducer(state, { type: "loadExamples" })).toBe(state);
    const reset = hcReducer(state, { type: "reset" });
    expect([reset.assignments.length, reset.examplesLoaded]).toEqual([0, false]);
  });

  it("adding an employee, a photo or the pilot flag never creates an assignment", () => {
    let next = hcReducer(state, { type: "addEmployee", input: newcomer });
    const added = next.employees[next.employees.length - 1]!;
    expect(added).toMatchObject({
      id: "n01",
      pilot: true,
      employmentStatus: "active",
      tracker: null,
      photoUrl: null,
      specialization: null,
      stack: null,
      level: null,
    });
    next = hcReducer(next, { type: "setPhoto", employeeId: added.id, photoUrl: "blob:x" });
    next = hcReducer(next, { type: "setPilot", employeeId: added.id, pilot: false });
    next = hcReducer(next, { type: "setPilot", employeeId: "e08", pilot: true });
    expect(next.assignments).toBe(state.assignments);
    expect(next.employees.find((e) => e.id === "e08")?.employmentStatus).toBe("on_leave");
    expect(next.employees.find((e) => e.id === added.id)).toMatchObject({
      pilot: false,
      photoUrl: "blob:x",
      tracker: null,
    });
    // Loading examples afterwards gives the new person nothing either.
    const loaded = hcReducer(hcReducer(clean, { type: "addEmployee", input: newcomer }), {
      type: "loadExamples",
    });
    expect(loaded.assignments.some((a) => a.employeeId === "n01")).toBe(false);
  });

  it("validates a new employee and rejects invalid input", () => {
    expect(validateNewEmployee(clean, newcomer)).toEqual({});
    const bad = {
      name: " ",
      jobTitle: "x".repeat(81),
      departmentId: "nope",
      joinedOn: "2026-02-30",
    };
    expect(Object.keys(validateNewEmployee(clean, bad)).sort()).toEqual([
      "departmentId",
      "jobTitle",
      "joinedOn",
      "name",
    ]);
    expect(
      validateNewEmployee(clean, { ...newcomer, joinedOn: "2028-01-01" }).joinedOn,
    ).toBeDefined();
    expect(hcReducer(clean, { type: "addEmployee", input: bad })).toBe(clean);
  });

  it("individual mode assigns exactly one employee and keeps instructions on that assignment", () => {
    const two = hcReducer(clean, {
      type: "assign",
      mode: "individual",
      assessmentId: "a2",
      employeeIds: ["e01", "e02"],
      ...window,
    });
    expect(two).toBe(clean);
    let next = hcReducer(clean, {
      type: "assign",
      mode: "individual",
      assessmentId: "a2",
      employeeIds: ["e01"],
      instructions: "  Please finish before Friday.  ",
      ...window,
    });
    next = hcReducer(next, {
      type: "assign",
      mode: "individual",
      assessmentId: "a2",
      employeeIds: ["e02"],
      ...window,
    });
    expect(next.assignments.map((a) => [a.employeeId, a.instructions, a.version])).toEqual([
      ["e01", "Please finish before Friday.", 1],
      ["e02", null, 1],
    ]);
    expect(next.assessments).toBe(clean.assessments);
    // The same pair cannot be assigned twice.
    const again = hcReducer(next, {
      type: "assign",
      mode: "individual",
      assessmentId: "a2",
      employeeIds: ["e01"],
      ...window,
    });
    expect(again.assignments.length).toBe(2);
  });

  it("department mode assigns exactly the current eligible roster, with reasons for the rest", () => {
    const roster = departmentRoster(clean, "a1", "ai");
    expect(roster.recipients.map((e) => e.id)).toEqual(["e01", "e02", "e03", "e04"]);
    expect(roster.excluded.map((x) => [x.employee.id, x.reason])).toEqual([
      ["e13", "No longer employed"],
    ]);
    expect(departmentRoster(clean, "a1", "finance").recipients).toEqual([]);
    expect(departmentRoster(clean, "a1", "finance").excluded[0]?.reason).toBe("Outside audience");
    const backend = departmentRoster(clean, "a7", "ai");
    expect(backend.recipients.map((e) => e.id)).toEqual(["e01"]);
    expect(backend.excluded.find((x) => x.employee.id === "e04")?.reason).toBe(
      "Specialization not recorded",
    );

    // IDs from another department and former staff are dropped, never silently added.
    let next = hcReducer(clean, {
      type: "assign",
      mode: "department",
      departmentId: "ai",
      assessmentId: "a2",
      employeeIds: ["e01", "e02", "e03", "e04", "e05", "e13"],
      ...window,
    });
    expect(next.assignments.map((a) => a.employeeId)).toEqual(["e01", "e02", "e03", "e04"]);
    expect(next.assignments.every((a) => a.mode === "department" && a.instructions === null)).toBe(
      true,
    );
    expect(departmentRoster(next, "a2", "ai").recipients).toEqual([]);
    expect(departmentRoster(next, "a2", "ai").excluded[0]?.reason).toBe("Already assigned");

    // Someone who joins the department later receives nothing automatically.
    next = hcReducer(next, { type: "addEmployee", input: newcomer });
    expect(next.assignments.some((a) => a.employeeId === "n01")).toBe(false);
    expect(departmentRoster(next, "a2", "ai").recipients.map((e) => e.id)).toEqual(["n01"]);
    // A title is never read as a specialization: the backend exam still excludes the newcomer.
    expect(
      departmentRoster(next, "a7", "ai").excluded.find((x) => x.employee.id === "n01")?.reason,
    ).toBe("Specialization not recorded");
  });

  it("accepts only real JPEG, PNG or WebP photos up to 2 MB", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const svg = new TextEncoder().encode("<svg xmlns=");
    expect(photoProblem({ type: "image/jpeg", size: 1000 }, jpeg)).toBeNull();
    expect(photoProblem({ type: "image/png", size: PHOTO_MAX_BYTES }, png)).toBeNull();
    expect(photoProblem({ type: "image/svg+xml", size: 1000 }, svg)).toMatch(/SVG/);
    expect(photoProblem({ type: "image/png", size: PHOTO_MAX_BYTES + 1 }, png)).toMatch(/2 MB/);
    expect(photoProblem({ type: "image/png", size: 1000 }, svg)).toMatch(/not a valid/);
    expect(photoProblem({ type: "image/png", size: 1000 }, jpeg)).toMatch(/not a valid/);
  });
});
