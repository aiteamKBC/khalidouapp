import { Link } from "@tanstack/react-router";
import { AlertCircle, ArrowUpRight, CalendarRange, Info } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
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
import { eligibility, inUseVersion } from "@/lib/hc/selectors";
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

export function AssignDrawer() {
  const { state, dispatch, assignRequest, closeAssign, assignReturnFocus } = useHc();
  const open = assignRequest !== null;
  const uid = useId();

  const [assessmentId, setAssessmentId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [startOn, setStartOn] = useState(state.today);
  const [dueOn, setDueOn] = useState(addDays(state.today, 14));
  const [showErrors, setShowErrors] = useState(false);

  // Reset the form each time the drawer opens.
  useEffect(() => {
    if (!assignRequest) return;
    setAssessmentId(assignRequest.assessmentId ?? "");
    setSelected([]);
    setStartOn(state.today);
    setDueOn(addDays(state.today, 14));
    setShowErrors(false);
  }, [assignRequest, state.today]);

  const assignable = state.assessments.filter((a) => inUseVersion(a));
  const assessment = assignable.find((a) => a.id === assessmentId) ?? null;
  const version = assessment ? inUseVersion(assessment) : null;

  const rows = useMemo(
    () => (assessment ? eligibility(state, assessment.id) : []),
    [state, assessment],
  );
  const eligible = rows.filter((r) => r.eligible);
  const ineligible = rows.filter((r) => !r.eligible);
  const eligibleIds = new Set(eligible.map((r) => r.employee.id));

  // Preselect the employee the drawer was opened for, when the chosen assessment allows it.
  useEffect(() => {
    const want = assignRequest?.employeeId;
    setSelected(want && eligibleIds.has(want) ? [want] : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessmentId, assignRequest]);

  const chosen = selected.filter((id) => eligibleIds.has(id));
  const chosenEmployees = eligible.filter((r) => chosen.includes(r.employee.id));
  const departments = state.departments.filter((d) =>
    eligible.some((r) => r.employee.departmentId === d.id),
  );

  const errors = {
    assessment: assessment ? null : "Choose an assessment.",
    employees: chosen.length > 0 ? null : "Select at least one eligible employee.",
    dates:
      !startOn || !dueOn
        ? "Enter both a start date and a due date."
        : dueOn < startOn
          ? "The due date must be on or after the start date."
          : null,
  };
  const valid = !errors.assessment && !errors.employees && !errors.dates;

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleDepartment(deptId: string) {
    const ids = eligible
      .filter((r) => r.employee.departmentId === deptId)
      .map((r) => r.employee.id);
    const all = ids.every((id) => chosen.includes(id));
    setSelected((prev) =>
      all ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])],
    );
  }

  function confirm() {
    if (!valid || !assessment) {
      setShowErrors(true);
      return;
    }
    dispatch({ type: "assign", assessmentId: assessment.id, employeeIds: chosen, startOn, dueOn });
    toast.success("Preview assignment created", {
      description: `${plural(chosen.length, "preview record")} added for ${assessment.name}. Nothing was sent to anyone.`,
    });
    closeAssign();
  }

  const errorText = (msg: string | null) =>
    showErrors && msg ? (
      <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-destructive">
        <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
        {msg}
      </p>
    ) : null;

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
        className="flex w-full max-w-full flex-col gap-0 p-0 shadow-raised duration-200 data-[state=closed]:duration-150 data-[state=open]:duration-200 sm:max-w-[34rem] [&>button]:right-3 [&>button]:top-3 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center [&>button]:rounded-xl"
      >
        <div className="border-b border-border px-5 py-4 pr-16 sm:px-6">
          <SheetTitle className="text-[1.3125rem] font-bold">Assign assessment</SheetTitle>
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
          <div className="flex-1 space-y-7 overflow-y-auto px-5 py-5 sm:px-6">
            <section aria-labelledby={`${uid}-s1`}>
              <div id={`${uid}-s1`}>
                <StepHeading n={1}>Assessment</StepHeading>
              </div>
              <div className="mt-3">
                <Select value={assessmentId} onValueChange={setAssessmentId}>
                  <SelectTrigger
                    aria-label="Assessment"
                    aria-invalid={showErrors && !!errors.assessment}
                    className="h-12 rounded-xl border-input bg-card px-3 text-base shadow-none aria-[invalid=true]:border-destructive"
                  >
                    <SelectValue placeholder="Choose an assessment" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl shadow-raised">
                    {assignable.map((a) => (
                      <SelectItem
                        key={a.id}
                        value={a.id}
                        className="min-h-11 rounded-lg text-[0.9375rem]"
                      >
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

            <section aria-labelledby={`${uid}-s2`}>
              <div id={`${uid}-s2`}>
                <StepHeading n={2}>Employees</StepHeading>
              </div>
              {!assessment ? (
                <p className="mt-3 text-muted-foreground">
                  Choose an assessment to see who is eligible for it.
                </p>
              ) : eligible.length === 0 ? (
                <p className="mt-3 flex gap-2 rounded-xl bg-muted p-3 text-muted-foreground">
                  <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                  Everyone in this audience already has this assessment. No eligible employees
                  remain.
                </p>
              ) : (
                <>
                  <div
                    className="mt-3 flex flex-wrap gap-2"
                    role="group"
                    aria-label="Select by department"
                  >
                    {departments.map((d) => {
                      const ids = eligible
                        .filter((r) => r.employee.departmentId === d.id)
                        .map((r) => r.employee.id);
                      const all = ids.every((id) => chosen.includes(id));
                      return (
                        <button
                          key={d.id}
                          type="button"
                          aria-pressed={all}
                          onClick={() => toggleDepartment(d.id)}
                          className={cn(
                            "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[0.9375rem] font-semibold transition-colors duration-150",
                            all
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-card hover:bg-accent",
                          )}
                        >
                          {d.name}
                          <span className="tnum opacity-80">{ids.length}</span>
                        </button>
                      );
                    })}
                  </div>
                  <ul className="mt-3 divide-y divide-border/70 rounded-xl border border-border">
                    {eligible.map(({ employee }) => {
                      const checked = chosen.includes(employee.id);
                      const dept = state.departments.find((d) => d.id === employee.departmentId);
                      return (
                        <li key={employee.id} className="flex items-center gap-1 pr-1">
                          <label className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2 transition-colors duration-150 hover:bg-muted/60">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggle(employee.id)}
                              className="size-5 shrink-0 cursor-pointer accent-primary"
                            />
                            <PersonAvatar employee={employee} size={36} />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{employee.name}</span>
                              <span className="block truncate text-sm text-muted-foreground">
                                {dept?.name}
                                {employee.employmentStatus === "on_leave" ? " · On leave" : ""}
                              </span>
                            </span>
                          </label>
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
                    })}
                  </ul>
                </>
              )}
              {assessment && ineligible.length > 0 ? (
                <details className="mt-3 rounded-xl bg-muted/60 px-3">
                  <summary className="flex min-h-11 cursor-pointer items-center text-[0.9375rem] font-semibold text-muted-foreground">
                    {plural(ineligible.length, "employee")} not eligible
                  </summary>
                  <ul className="space-y-1.5 pb-3 text-sm">
                    {ineligible.map(({ employee, reason }) => (
                      <li key={employee.id} className="flex flex-wrap justify-between gap-x-3">
                        <span className="font-semibold">{employee.name}</span>
                        <span className="text-muted-foreground">{reason}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {assessment && eligible.length > 0 ? errorText(errors.employees) : null}
            </section>

            <section aria-labelledby={`${uid}-s3`}>
              <div id={`${uid}-s3`}>
                <StepHeading n={3}>Assessment dates</StepHeading>
              </div>
              <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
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

            <section aria-labelledby={`${uid}-s4`} aria-live="polite">
              <div id={`${uid}-s4`}>
                <StepHeading n={4}>Review</StepHeading>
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
                  <dt className="text-sm opacity-80">Assigned to</dt>
                  <dd className="font-semibold">
                    {chosenEmployees.length > 0
                      ? `${plural(chosenEmployees.length, "employee")}: ${chosenEmployees
                          .map((r) => r.employee.name)
                          .join(", ")}`
                      : "No one selected yet"}
                  </dd>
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
              </dl>
            </section>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-5 py-4 sm:px-6">
            <Pill tone="neutral">Preview change</Pill>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={closeAssign}>
                Cancel
              </Button>
              <Button type="submit">Create preview assignment</Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
