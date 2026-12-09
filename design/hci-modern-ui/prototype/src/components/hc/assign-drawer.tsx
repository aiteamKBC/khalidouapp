import { Link } from "@tanstack/react-router";
import { AlertCircle, ArrowUpRight, CalendarRange, Info, User, Users } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { MODULES } from "@/lib/hc/data";
import { addDays, formatDate, plural } from "@/lib/hc/format";
import { INSTRUCTIONS_MAX } from "@/lib/hc/people";
import { departmentRoster, eligibility, inUseVersion } from "@/lib/hc/selectors";
import type { AssignmentMode, Employee } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

import { useHc } from "./store";
import { inputClass, PersonAvatar, Pill } from "./ui";

function StepHeading({ n, children }: { n: number; children: string }) {
  return (
    <h3 className="flex items-center gap-2.5 text-lg font-bold">
      <span
        aria-hidden="true"
        className="flex size-7 items-center justify-center rounded-full bg-secondary text-sm text-secondary-foreground tnum"
      >
        {n}
      </span>
      {children}
    </h3>
  );
}

const MODES: { value: AssignmentMode; label: string; note: string; icon: typeof User }[] = [
  { value: "individual", label: "Individual", note: "One employee", icon: User },
  { value: "department", label: "Department", note: "Its current eligible roster", icon: Users },
];

const selectTrigger =
  "h-12 rounded-xl border-input bg-card px-3 text-base shadow-none aria-[invalid=true]:border-destructive";
const selectItem = "min-h-11 rounded-lg text-[0.9375rem]";

export function AssignDrawer() {
  const { state, dispatch, assignRequest, closeAssign, assignReturnFocus } = useHc();
  const open = assignRequest !== null;
  const uid = useId();

  const [mode, setMode] = useState<AssignmentMode>("individual");
  const [assessmentId, setAssessmentId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [instructions, setInstructions] = useState("");
  const [startOn, setStartOn] = useState(state.today);
  const [dueOn, setDueOn] = useState(addDays(state.today, 14));
  const [showErrors, setShowErrors] = useState(false);

  // Reset the form each time the drawer opens.
  useEffect(() => {
    if (!assignRequest) return;
    setMode("individual");
    setAssessmentId(assignRequest.assessmentId ?? "");
    setEmployeeId(assignRequest.employeeId ?? "");
    setDepartmentId("");
    setInstructions("");
    setStartOn(state.today);
    setDueOn(addDays(state.today, 14));
    setShowErrors(false);
  }, [assignRequest, state.today]);

  const assignable = state.assessments.filter((a) => inUseVersion(a));
  const assessment = assignable.find((a) => a.id === assessmentId) ?? null;
  const version = assessment ? inUseVersion(assessment) : null;
  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;

  // Individual: exactly one current employee, checked against the chosen assessment.
  const rows = assessment ? eligibility(state, assessment.id) : [];
  const reasonFor = (id: string) => rows.find((r) => r.employee.id === id)?.reason ?? null;
  const current = state.employees.filter((e) => e.employmentStatus !== "former");
  const person = state.employees.find((e) => e.id === employeeId) ?? null;
  const personReason = person
    ? assessment
      ? reasonFor(person.id)
      : person.employmentStatus === "former"
        ? "No longer employed"
        : null
    : null;

  // Department: the complete roster of one department, split into recipients and exclusions.
  const department = state.departments.find((d) => d.id === departmentId) ?? null;
  const roster =
    assessment && department ? departmentRoster(state, assessment.id, department.id) : null;

  const recipients: Employee[] =
    mode === "individual"
      ? person && assessment && !personReason
        ? [person]
        : []
      : (roster?.recipients ?? []);

  const errors = {
    assessment: assessment ? null : "Choose an assessment.",
    recipients:
      mode === "individual"
        ? !person
          ? "Choose one employee."
          : personReason
            ? `${person.name} cannot receive this assessment: ${personReason.toLowerCase()}.`
            : null
        : !department
          ? "Choose a department."
          : assessment && recipients.length === 0
            ? `No one in ${department.name} can receive this assessment.`
            : null,
    dates:
      !startOn || !dueOn
        ? "Enter both a start date and a due date."
        : dueOn < startOn
          ? "The due date must be on or after the start date."
          : null,
  };
  const valid = !errors.assessment && !errors.recipients && !errors.dates;

  function confirm() {
    if (!valid || !assessment || recipients.length === 0) {
      setShowErrors(true);
      return;
    }
    // The recipients are fixed here, from what the review shows. Nobody is added later.
    dispatch({
      type: "assign",
      mode,
      assessmentId: assessment.id,
      employeeIds: recipients.map((e) => e.id),
      startOn,
      dueOn,
      ...(mode === "department" && department ? { departmentId: department.id } : {}),
      ...(mode === "individual" ? { instructions } : {}),
    });
    toast.success("Preview assignment created", {
      description: `${plural(recipients.length, "preview record")} added for ${assessment.name}. Nothing was sent to anyone.`,
    });
    closeAssign();
  }

  const errorText = (msg: string | null, always = false) =>
    (showErrors || always) && msg ? (
      <p className="mt-2 flex items-start gap-1.5 text-sm font-semibold text-destructive">
        <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {msg}
      </p>
    ) : null;

  const personRow = (employee: Employee, aside?: string) => (
    <li key={employee.id} className="flex items-center gap-1 pr-1">
      <span className="flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-[min(0.75rem,3vw)] py-2">
        <PersonAvatar employee={employee} size={36} />
        <span className="min-w-0 flex-[1_1_7rem]">
          <span className="block font-semibold [overflow-wrap:anywhere]">{employee.name}</span>
          <span className="block text-sm text-muted-foreground">
            {aside ??
              `${employee.jobTitle}${employee.employmentStatus === "on_leave" ? " · On leave" : ""}`}
          </span>
        </span>
      </span>
      <Link
        to="/employees/$employeeId"
        params={{ employeeId: employee.id }}
        onClick={closeAssign}
        aria-label={`Open profile of ${employee.name}`}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
      >
        <ArrowUpRight aria-hidden="true" className="size-5" />
      </Link>
    </li>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeAssign()}>
      <SheetContent
        side="right"
        onCloseAutoFocus={(e) => {
          const target = assignReturnFocus.current;
          if (target?.isConnected) {
            e.preventDefault();
            target.focus();
          }
        }}
        className="flex w-full max-w-full flex-col gap-0 p-0 shadow-raised duration-200 data-[state=closed]:duration-150 data-[state=open]:duration-200 sm:max-w-[34rem] [&>button]:right-3 [&>button]:top-3 [&>button]:flex [&>button]:size-[min(2.75rem,max(44px,14vw))] [&>button]:items-center [&>button]:justify-center [&>button]:rounded-xl"
      >
        <div className="border-b border-border px-[min(1.25rem,5vw)] pb-4 pt-[calc(1rem+min(2.75rem,max(44px,14vw)))] sm:px-6 sm:pr-16 sm:pt-4">
          <SheetTitle className="text-[1.3125rem] font-bold break-normal hyphens-none">
            Assign assessment
          </SheetTitle>
          <SheetDescription className="text-[0.9375rem]">
            Creates preview records in this browser only. No one is notified.
          </SheetDescription>
        </div>

        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          <div className="flex-1 space-y-7 overflow-y-auto px-[min(1.25rem,5vw)] py-5 sm:px-6">
            <section aria-labelledby={`${uid}-s0`}>
              <div id={`${uid}-s0`}>
                <StepHeading n={1}>Assign to</StepHeading>
              </div>
              <div
                role="radiogroup"
                aria-labelledby={`${uid}-s0`}
                className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2"
                onKeyDown={(e) => {
                  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
                  e.preventDefault();
                  const next = mode === "individual" ? "department" : "individual";
                  setMode(next);
                  document.getElementById(`${uid}-mode-${next}`)?.focus();
                }}
              >
                {MODES.map((m) => {
                  const checked = mode === m.value;
                  return (
                    <button
                      key={m.value}
                      id={`${uid}-mode-${m.value}`}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      tabIndex={checked ? 0 : -1}
                      onClick={() => setMode(m.value)}
                      className={cn(
                        "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 text-left transition-colors duration-150",
                        checked
                          ? "border-primary bg-secondary text-secondary-foreground"
                          : "border-input bg-card hover:bg-muted/60",
                      )}
                    >
                      <m.icon aria-hidden="true" className="size-5 shrink-0" />
                      <span className="min-w-0 leading-tight">
                        <span className="block font-semibold">{m.label}</span>
                        <span className="block text-sm opacity-80">{m.note}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby={`${uid}-s1`}>
              <div id={`${uid}-s1`}>
                <StepHeading n={2}>Assessment</StepHeading>
              </div>
              <div className="mt-3">
                <Select value={assessmentId} onValueChange={setAssessmentId}>
                  <SelectTrigger
                    aria-label="Assessment"
                    aria-invalid={showErrors && !!errors.assessment}
                    className={selectTrigger}
                  >
                    <SelectValue placeholder="Choose an assessment" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl shadow-raised">
                    {assignable.map((a) => (
                      <SelectItem key={a.id} value={a.id} className={selectItem}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {assessment && version ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {assessment.moduleId} {MODULES.find((m) => m.id === assessment.moduleId)?.name}{" "}
                    · {assessment.type === "exam" ? "Exam" : "Survey"} · Version {version.version}{" "}
                    in use ·{" "}
                    {assessment.audience.kind === "technical"
                      ? "Technical audience"
                      : "General audience"}
                  </p>
                ) : null}
                {errorText(errors.assessment)}
              </div>
            </section>

            {mode === "individual" ? (
              <section aria-labelledby={`${uid}-s2`}>
                <div id={`${uid}-s2`}>
                  <StepHeading n={3}>Employee</StepHeading>
                </div>
                <div className="mt-3">
                  <Select value={employeeId} onValueChange={setEmployeeId}>
                    <SelectTrigger
                      aria-label="Employee"
                      aria-invalid={(showErrors || !!personReason) && !!errors.recipients}
                      className={selectTrigger}
                    >
                      <SelectValue placeholder="Choose one employee" />
                    </SelectTrigger>
                    <SelectContent className="max-h-80 rounded-xl shadow-raised">
                      {current.map((e) => {
                        const reason = assessment ? reasonFor(e.id) : null;
                        return (
                          <SelectItem
                            key={e.id}
                            value={e.id}
                            disabled={!!reason && e.id !== employeeId}
                            className={selectItem}
                          >
                            {e.name}
                            <span className="text-muted-foreground">
                              {" · "}
                              {reason ?? deptName(e.departmentId)}
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  {person && !personReason ? (
                    <ul className="mt-3 rounded-xl border border-border">
                      {personRow(
                        person,
                        `${person.jobTitle} · ${deptName(person.departmentId)}${person.employmentStatus === "on_leave" ? " · On leave" : ""}`,
                      )}
                    </ul>
                  ) : null}
                  {errorText(errors.recipients, !!personReason)}
                </div>

                <label className="mt-5 block">
                  <span className="mb-1 block text-sm font-semibold">
                    Instructions for this assignment{" "}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  <textarea
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    maxLength={INSTRUCTIONS_MAX}
                    rows={3}
                    aria-describedby={`${uid}-instr-hint`}
                    className={cn(inputClass, "h-auto min-h-24 py-2")}
                  />
                </label>
                <p id={`${uid}-instr-hint`} className="mt-1.5 text-sm text-muted-foreground">
                  Applies to this one assignment only. The questionnaire, its version and its
                  scoring are not changed.{" "}
                  <span className="tnum">
                    {instructions.length} of {INSTRUCTIONS_MAX} characters.
                  </span>
                </p>
              </section>
            ) : (
              <section aria-labelledby={`${uid}-s2`}>
                <div id={`${uid}-s2`}>
                  <StepHeading n={3}>Department</StepHeading>
                </div>
                <div className="mt-3">
                  <Select value={departmentId} onValueChange={setDepartmentId}>
                    <SelectTrigger
                      aria-label="Department"
                      aria-invalid={showErrors && !department}
                      className={selectTrigger}
                    >
                      <SelectValue placeholder="Choose one department" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl shadow-raised">
                      {state.departments.map((d) => (
                        <SelectItem key={d.id} value={d.id} className={selectItem}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!department ? (
                    errorText(errors.recipients)
                  ) : !roster ? (
                    <p className="mt-3 text-muted-foreground">
                      Choose an assessment to see who in {department.name} can receive it.
                    </p>
                  ) : (
                    <div data-testid="department-roster">
                      <p className="mt-3 font-semibold tnum" role="status">
                        {plural(roster.recipients.length, "recipient")} in {department.name}
                        {roster.excluded.length > 0
                          ? `, ${roster.excluded.length} not included`
                          : ""}
                      </p>
                      {roster.recipients.length === 0 ? (
                        <p className="mt-2 flex gap-2 rounded-xl bg-muted p-3 text-muted-foreground">
                          <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                          No one in {department.name} can receive this assessment. The reasons are
                          listed below.
                        </p>
                      ) : (
                        <ul
                          aria-label="Recipients"
                          className="mt-2 divide-y divide-border/70 rounded-xl border border-border"
                        >
                          {roster.recipients.map((e) => personRow(e))}
                        </ul>
                      )}
                      {roster.excluded.length > 0 ? (
                        <div className="mt-3 rounded-xl bg-muted/60 p-3">
                          <h4 className="text-[0.9375rem] font-semibold">
                            Not included ({roster.excluded.length})
                          </h4>
                          <ul aria-label="Not included" className="mt-1.5 space-y-1.5 text-sm">
                            {roster.excluded.map(({ employee, reason }) => (
                              <li
                                key={employee.id}
                                className="flex flex-wrap justify-between gap-x-3"
                              >
                                <span className="font-semibold">{employee.name}</span>
                                <span className="text-muted-foreground">{reason}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      <p className="mt-2 text-sm text-muted-foreground">
                        Only these people receive it. Anyone who joins {department.name} later is
                        not assigned automatically.
                      </p>
                      {errorText(errors.recipients)}
                    </div>
                  )}
                </div>
              </section>
            )}

            <section aria-labelledby={`${uid}-s3`}>
              <div id={`${uid}-s3`}>
                <StepHeading n={4}>Assessment dates</StepHeading>
              </div>
              <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
                <label className="block">
                  <span className="mb-1 block text-sm font-semibold">Start date</span>
                  <input
                    type="date"
                    value={startOn}
                    onChange={(e) => setStartOn(e.target.value)}
                    aria-invalid={showErrors && !!errors.dates}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-semibold">Due date</span>
                  <input
                    type="date"
                    value={dueOn}
                    min={startOn}
                    onChange={(e) => setDueOn(e.target.value)}
                    aria-invalid={showErrors && !!errors.dates}
                    className={inputClass}
                  />
                </label>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                These are assessment dates. They are unrelated to employment dates.
              </p>
              {errorText(errors.dates)}
            </section>

            <section aria-labelledby={`${uid}-s4`} aria-live="polite" data-testid="assign-review">
              <div id={`${uid}-s4`}>
                <StepHeading n={5}>Review</StepHeading>
              </div>
              <dl className="mt-3 space-y-3 rounded-xl bg-secondary p-4 text-secondary-foreground">
                <div>
                  <dt className="text-sm opacity-80">Assessment</dt>
                  <dd className="font-semibold">
                    {assessment && version
                      ? `${assessment.name}, version ${version.version}`
                      : "Not chosen yet"}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm opacity-80">
                    {mode === "individual"
                      ? "Individual assignment to"
                      : `Department assignment${department ? `, ${department.name}` : ""}`}
                  </dt>
                  <dd className="font-semibold" data-testid="review-recipients">
                    {recipients.length > 0
                      ? mode === "individual"
                        ? recipients[0]?.name
                        : `${plural(recipients.length, "employee")} will receive it: ${recipients
                            .map((e) => e.name)
                            .join(", ")}`
                      : "No one yet"}
                  </dd>
                  {mode === "department" && roster && roster.excluded.length > 0 ? (
                    <dd className="text-sm opacity-80">
                      Not included: {roster.excluded.map((x) => x.employee.name).join(", ")}
                    </dd>
                  ) : null}
                </div>
                <div>
                  <dt className="text-sm opacity-80">Assessment window</dt>
                  <dd className="flex items-center gap-2 font-semibold tnum">
                    <CalendarRange aria-hidden="true" className="size-4 shrink-0" />
                    {errors.dates
                      ? "Dates need attention"
                      : `${formatDate(startOn)} to ${formatDate(dueOn)}`}
                  </dd>
                </div>
                {mode === "individual" ? (
                  <div>
                    <dt className="text-sm opacity-80">Instructions for this assignment</dt>
                    <dd className="whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]">
                      {instructions.trim() || "None"}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </section>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-[min(1.25rem,5vw)] py-4 sm:px-6">
            <Pill tone="neutral">Preview change</Pill>
            <div className="flex min-w-0 max-w-full flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={closeAssign}>
                Cancel
              </Button>
              <Button type="submit" className="h-auto min-h-11 max-w-full whitespace-normal py-2">
                Create preview assignment
              </Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
