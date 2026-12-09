import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FlaskConical,
  IdCard,
  Lock,
  MessageSquareText,
  UserPlus,
  UserX,
} from "lucide-react";

import { BrandWatermark } from "@/components/hc/brand";
import { EMPLOYMENT_LABEL, EmploymentPill } from "@/components/hc/employment";
import { PhotoControl } from "@/components/hc/photo-control";
import { useHc } from "@/components/hc/store";
import { NO_TRACKER_TEXT, TrackerReadinessPill } from "@/components/hc/tracker";
import {
  EmptyState,
  Field,
  Pill,
  ProgressBar,
  StatusPill,
  TabPanel,
  TabStrip,
  TableScroll,
  td,
  th,
  tr,
} from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { formatDate, formatMinutes, plural } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import { displayStatus, employeeProgress, examOutcome } from "@/lib/hc/selectors";
import type { Assessment, Assignment } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/employees/$employeeId")({
  validateSearch: stringSearch(["tab", "result"] as const),
  head: () =>
    pageHead(
      "Employee profile",
      "Individual assessment dashboard for a fictional sample employee: assessments, results and HR snapshot.",
    ),
  component: EmployeeProfile,
});

const TABS = ["assessments", "results", "snapshot"];

function scoreAvailability(assessment: Assessment, a: Assignment): string {
  if (a.state !== "completed") return "Not completed yet";
  if (assessment.type === "exam")
    return a.scorePercent === null ? "Score pending review" : "Score available";
  return a.dimensionResults ? "Dimensions released" : "Results not released yet";
}

function hasResult(assessment: Assessment, a: Assignment): boolean {
  return (
    a.state === "completed" &&
    (assessment.type === "exam" ? a.scorePercent !== null : a.dimensionResults !== null)
  );
}

function EmployeeProfile() {
  const { employeeId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { state, openAssign, dispatch } = useHc();

  const employee = state.employees.find((e) => e.id === employeeId);
  if (!employee) {
    return (
      <div className="surface">
        <EmptyState
          icon={UserX}
          title="Employee not found"
          body="This person is not part of the sample records."
          action={
            <Button asChild variant="outline">
              <Link to="/employees">Back to employees</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const tab = TABS.includes(search.tab ?? "") ? (search.tab ?? "assessments") : "assessments";
  const department = state.departments.find((d) => d.id === employee.departmentId);
  const progress = employeeProgress(state, employee.id);
  const items = state.assignments
    .filter((a) => a.employeeId === employee.id)
    .map((a) => ({ a, assessment: state.assessments.find((x) => x.id === a.assessmentId) }))
    .filter((x): x is { a: Assignment; assessment: Assessment } => Boolean(x.assessment))
    .sort((x, y) => x.a.dueOn.localeCompare(y.a.dueOn));
  const exams = items.filter((x) => x.assessment.type === "exam");
  const surveys = items.filter((x) => x.assessment.type === "survey");
  const next = progress.nextDue ? items.find((x) => x.a.id === progress.nextDue?.id) : null;
  const go = (next: { tab?: string; result?: string }) =>
    navigate({ to: ".", search: next, replace: true });

  // One action per assignment, shared by the desktop table and the narrow cards.
  const rowAction = ({ a, assessment }: (typeof items)[number]) =>
    a.state === "completed" ? (
      hasResult(assessment, a) ? (
        <Button
          variant="outline"
          size="sm"
          aria-label={`View result of ${assessment.name}`}
          onClick={() => go({ tab: "results", result: a.id })}
        >
          View result
          <ArrowRight aria-hidden="true" />
        </Button>
      ) : (
        <span className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground">
          <Clock aria-hidden="true" className="size-4 shrink-0" />
          Result pending
        </span>
      )
    ) : (
      <Button asChild variant="ghost" size="sm">
        <Link
          to="/preview/$assessmentId"
          params={{ assessmentId: assessment.id }}
          search={{ employee: employee.id }}
          aria-label={`Preview ${assessment.name}`}
        >
          <Eye aria-hidden="true" />
          Preview
        </Link>
      </Button>
    );

  // Instructions belong to one assignment; the questionnaire itself is unchanged.
  const instructionNote = (a: Assignment) =>
    a.instructions ? (
      <span
        className="mt-1.5 flex max-w-[60ch] gap-1.5 text-sm text-foreground"
        data-testid="assignment-instructions"
      >
        <MessageSquareText
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-semibold">Instructions for this assignment: </span>
          {a.instructions}
        </span>
      </span>
    ) : null;
  const assignButton = (primary: boolean) =>
    employee.employmentStatus !== "former" ? (
      <Button
        variant={primary ? "default" : "outline"}
        className="h-auto min-h-11 max-w-full whitespace-normal px-[min(1rem,4vw)] py-2"
        onClick={() => openAssign({ employeeId: employee.id })}
      >
        <UserPlus aria-hidden="true" />
        Assign assessment
      </Button>
    ) : undefined;

  return (
    <div className="space-y-6">
      <Link
        to="/employees"
        className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Employees
      </Link>

      <header className="surface relative isolate overflow-hidden p-[min(1.25rem,5vw)] sm:p-6">
        <BrandWatermark className="-right-12 -top-16 size-80" />
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 flex-[1_1_18rem]">
            <PhotoControl employee={employee} size={80}>
              <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight sm:text-[2rem]">
                {employee.name}
              </h1>
              <p className="mt-0.5 text-muted-foreground">
                {employee.jobTitle} · {department?.name}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <EmploymentPill status={employee.employmentStatus} />
                {employee.pilot ? (
                  <Pill tone="rose" icon={FlaskConical} className="max-w-full whitespace-normal">
                    Pilot participant · Under evaluation
                  </Pill>
                ) : null}
                {employee.previewCreated ? (
                  <Pill tone="neutral" className="max-w-full whitespace-normal">
                    Added in this preview
                  </Pill>
                ) : null}
              </div>
            </PhotoControl>
          </div>
          {employee.employmentStatus === "former" ? (
            <Button
              variant="outline"
              className="h-auto max-w-full whitespace-normal"
              disabled
              title="Former employees cannot be assigned assessments"
            >
              <UserPlus aria-hidden="true" />
              Assign assessment
            </Button>
          ) : (
            assignButton(false)
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-t border-border/70 pt-4">
          <dl className="flex flex-wrap gap-x-10 gap-y-3">
            <Field label="Date of joining" value={formatDate(employee.joinedOn)} />
            <Field label="End date" value={formatDate(employee.endedOn)} />
            <Field label="Team" value={employee.team || "—"} />
          </dl>
          <Pill tone="neutral" icon={IdCard} className="max-w-full whitespace-normal">
            From HR profile
          </Pill>
        </div>
        <div className="mt-4 border-t border-border/70 pt-3">
          <label className="flex min-h-11 w-fit max-w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
            <Switch
              checked={employee.pilot}
              onCheckedChange={(pilot) =>
                dispatch({ type: "setPilot", employeeId: employee.id, pilot })
              }
              aria-describedby="pilot-hint"
            />
            Pilot participant, under evaluation
          </label>
          <p id="pilot-hint" className="max-w-[70ch] text-sm text-muted-foreground">
            A test-cohort flag for the admin. It does not change employment status, pay, seniority
            or attendance, and it does not assign an assessment.
          </p>
        </div>
      </header>

      {items.length > 0 ? (
        <section
          aria-label="Assessment progress"
          className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-6"
        >
          <div className="surface p-[min(1.25rem,5vw)] sm:p-6">
            <h2 className="text-muted-foreground">Assessment progress</h2>
            <p className="mt-1 text-[1.75rem] font-bold leading-tight tnum">
              {progress.completed} of {progress.assigned} completed
            </p>
            <ProgressBar
              className="mt-3"
              value={progress.completed}
              max={progress.assigned}
              label={`${progress.completed} of ${progress.assigned} assessments completed`}
            />
            <p className="mt-2 text-sm text-muted-foreground">
              Completion only. It says nothing about scores or results.
            </p>
          </div>
          <div className="surface p-[min(1.25rem,5vw)] sm:p-6">
            <h2 className="text-muted-foreground">Next due</h2>
            {next ? (
              <>
                <p className="mt-1 text-[1.3125rem] font-bold leading-snug">
                  {next.assessment.name}
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusPill status={displayStatus(next.a, state.today)} />
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground tnum">
                    <CalendarClock aria-hidden="true" className="size-4" />
                    Due {formatDate(next.a.dueOn)}
                  </span>
                </p>
              </>
            ) : (
              <p className="mt-1 flex items-center gap-2 text-[1.3125rem] font-bold">
                <CheckCircle2 aria-hidden="true" className="size-6 text-success" />
                Nothing outstanding
              </p>
            )}
          </div>
        </section>
      ) : null}

      <div>
        <TabStrip
          label="Employee sections"
          idPrefix="employee"
          value={tab}
          onChange={(value) => go({ tab: value })}
          tabs={[
            { value: "assessments", label: "Assessments", count: items.length },
            { value: "results", label: "Results" },
            { value: "snapshot", label: "HR snapshot" },
          ]}
        />

        {tab === "assessments" ? (
          <TabPanel idPrefix="employee" value="assessments">
            {items.length === 0 ? (
              <div className="surface" data-testid="no-assignments">
                <EmptyState
                  icon={ClipboardList}
                  title="No assessments assigned"
                  body={
                    employee.employmentStatus === "former"
                      ? "This person has no assessment records in the preview."
                      : "Nothing is assigned automatically. Assign an assessment to this person when you are ready; progress and results appear here afterwards."
                  }
                  action={assignButton(true)}
                />
              </div>
            ) : null}
            <ul
              className={cn("space-y-3 md:hidden", items.length === 0 && "hidden")}
              aria-label="Assigned assessments"
            >
              {items.map(({ a, assessment }) => (
                <li key={a.id} className="surface p-4">
                  <Link
                    to="/assessments/$assessmentId"
                    params={{ assessmentId: assessment.id }}
                    className="block font-semibold leading-snug underline-offset-4 hover:underline"
                  >
                    {assessment.name}
                  </Link>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {assessment.type === "exam" ? "Exam" : "Survey"} · Version {a.version}
                    {a.previewCreated ? " · Preview record" : ""}
                  </p>
                  <p className="text-sm text-muted-foreground tnum">
                    {a.completedOn
                      ? `Completed ${formatDate(a.completedOn)}`
                      : `Due ${formatDate(a.dueOn)}`}
                  </p>
                  {instructionNote(a)}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <StatusPill status={displayStatus(a, state.today)} />
                    {rowAction({ a, assessment })}
                  </div>
                </li>
              ))}
            </ul>
            <div className={cn("surface hidden", items.length > 0 && "md:block")}>
              <TableScroll label="Assigned assessments">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th scope="col" className={th}>
                        Assessment
                      </th>
                      <th scope="col" className={th}>
                        Status
                      </th>
                      <th scope="col" className={cn(th, "hidden md:table-cell")}>
                        Assessment dates
                      </th>
                      <th scope="col" className={cn(th, "hidden lg:table-cell")}>
                        Score availability
                      </th>
                      <th scope="col" className={th}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(({ a, assessment }) => (
                      <tr key={a.id} className={tr}>
                        <th scope="row" className={cn(td, "text-left font-normal")}>
                          <Link
                            to="/assessments/$assessmentId"
                            params={{ assessmentId: assessment.id }}
                            className="font-semibold underline-offset-4 hover:underline"
                          >
                            {assessment.name}
                          </Link>
                          <span className="block text-sm text-muted-foreground">
                            {assessment.type === "exam" ? "Exam" : "Survey"} · Version {a.version}
                            {a.previewCreated ? " · Preview record" : ""}
                          </span>
                          <span className="block text-sm text-muted-foreground tnum md:hidden">
                            {a.completedOn
                              ? `Completed ${formatDate(a.completedOn)}`
                              : `Due ${formatDate(a.dueOn)}`}
                          </span>
                          {instructionNote(a)}
                        </th>
                        <td className={td}>
                          <StatusPill status={displayStatus(a, state.today)} />
                        </td>
                        <td className={cn(td, "hidden whitespace-nowrap tnum md:table-cell")}>
                          <span className="block">
                            {formatDate(a.startOn)} to {formatDate(a.dueOn)}
                          </span>
                          <span className="block text-sm text-muted-foreground">
                            {a.completedOn
                              ? `Completed ${formatDate(a.completedOn)}`
                              : "Not completed"}
                          </span>
                        </td>
                        <td className={cn(td, "hidden text-muted-foreground lg:table-cell")}>
                          {scoreAvailability(assessment, a)}
                        </td>
                        <td className={td}>{rowAction({ a, assessment })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </div>
          </TabPanel>
        ) : null}

        {tab === "results" ? (
          <TabPanel idPrefix="employee" value="results">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] items-start gap-6">
              <section
                aria-labelledby="exam-results"
                className="surface p-[min(1.25rem,5vw)] sm:p-6"
              >
                <h2 id="exam-results" className="text-[1.3125rem] font-bold">
                  Exam outcomes
                </h2>
                <p className="text-muted-foreground">
                  Objective exams with an illustrative threshold
                </p>
                {exams.length === 0 ? (
                  <p className="mt-4 rounded-xl bg-muted p-3 text-muted-foreground">
                    No exams assigned.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-border/70">
                    {exams.map(({ a, assessment }) => {
                      const outcome = examOutcome(assessment, a);
                      return (
                        <li
                          key={a.id}
                          id={`result-${a.id}`}
                          className={cn(
                            "-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-xl px-2 py-3",
                            search.result === a.id && "bg-secondary",
                          )}
                        >
                          <div className="min-w-0">
                            <p className="font-semibold">{assessment.name}</p>
                            <p className="text-sm text-muted-foreground tnum">
                              Version {a.version}
                              {a.completedOn
                                ? ` · Completed ${formatDate(a.completedOn)}`
                                : ` · Due ${formatDate(a.dueOn)}`}
                            </p>
                          </div>
                          <div className="text-right">
                            {outcome.kind === "met" || outcome.kind === "below" ? (
                              <>
                                <p className="text-[1.3125rem] font-bold tnum">{outcome.score}%</p>
                                <p className="text-sm text-muted-foreground tnum">
                                  Threshold {outcome.threshold}%
                                </p>
                              </>
                            ) : outcome.kind === "score_only" ? (
                              <p className="text-[1.3125rem] font-bold tnum">{outcome.score}%</p>
                            ) : (
                              <p
                                className="text-[1.3125rem] font-bold text-muted-foreground"
                                aria-label="No score"
                              >
                                —
                              </p>
                            )}
                          </div>
                          <div className="col-span-full">
                            {outcome.kind === "met" ? (
                              <Pill
                                tone="success"
                                icon={CheckCircle2}
                                className="max-w-full whitespace-normal"
                              >
                                Pass · met illustrative threshold
                              </Pill>
                            ) : outcome.kind === "below" ? (
                              <Pill
                                tone="danger"
                                icon={AlertTriangle}
                                className="max-w-full whitespace-normal"
                              >
                                Fail · below illustrative threshold
                              </Pill>
                            ) : outcome.kind === "pending_review" ? (
                              <Pill
                                tone="warning"
                                icon={Clock}
                                className="max-w-full whitespace-normal"
                              >
                                Completed · score pending review
                              </Pill>
                            ) : outcome.kind === "not_completed" ? (
                              <StatusPill status={displayStatus(a, state.today)} />
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section
                aria-labelledby="survey-results"
                className="surface p-[min(1.25rem,5vw)] sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="survey-results" className="text-[1.3125rem] font-bold">
                    Survey dimensions
                  </h2>
                  <Pill tone="rose">No pass/fail</Pill>
                </div>
                <p className="text-muted-foreground">
                  Each released survey keeps its own dimensions, on a scale of 1 to 5
                </p>
                {surveys.length === 0 ? (
                  <p className="mt-4 rounded-xl bg-muted p-3 text-muted-foreground">
                    No surveys assigned.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-border/70">
                    {surveys.map(({ a, assessment }) => (
                      <li
                        key={a.id}
                        id={`result-${a.id}`}
                        className={cn(
                          "-mx-2 rounded-xl px-2 py-3",
                          search.result === a.id && "bg-secondary",
                        )}
                      >
                        <p className="font-semibold">{assessment.name}</p>
                        {a.dimensionResults ? (
                          <dl className="mt-2 space-y-2">
                            {a.dimensionResults.map((d) => (
                              <div
                                key={d.name}
                                className="grid grid-cols-[minmax(0,8rem)_minmax(2rem,1fr)_auto] items-center gap-3"
                              >
                                <dt className="truncate text-muted-foreground">{d.name}</dt>
                                <dd className="contents">
                                  <ProgressBar
                                    value={d.value}
                                    max={5}
                                    label={`${d.name}: ${d.value} of 5`}
                                  />
                                  <span className="font-semibold tnum">{d.value} of 5</span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : a.state === "completed" ? (
                          <p className="mt-1.5">
                            <Pill
                              tone="warning"
                              icon={Clock}
                              className="max-w-full whitespace-normal"
                            >
                              Completed · results not released yet
                            </Pill>
                          </p>
                        ) : (
                          <p className="mt-1.5">
                            <StatusPill status={displayStatus(a, state.today)} />
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
            <p className="mt-5 flex max-w-[75ch] gap-2 text-sm text-muted-foreground">
              <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              Exam scores and survey dimensions are never combined into one overall score. Response
              details and answer keys are restricted. Participation is confidential and
              identity-linked, not anonymous. All values here are illustrative.
            </p>
          </TabPanel>
        ) : null}

        {tab === "snapshot" ? (
          <TabPanel idPrefix="employee" value="snapshot">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] items-start gap-6">
              <section
                aria-labelledby="hr-employment"
                className="surface p-[min(1.25rem,5vw)] sm:p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="hr-employment" className="text-[1.3125rem] font-bold">
                    Employment
                  </h2>
                  <Pill tone="neutral" icon={Lock}>
                    Read only
                  </Pill>
                </div>
                <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-x-6 gap-y-4">
                  <Field label="Date of joining" value={formatDate(employee.joinedOn)} />
                  <Field label="End date" value={formatDate(employee.endedOn)} />
                  <Field
                    label="Employment status"
                    value={EMPLOYMENT_LABEL[employee.employmentStatus]}
                  />
                  <Field label="Department" value={department?.name ?? "—"} />
                  <Field label="Team" value={employee.team || "—"} />
                  <Field label="Line manager" value={employee.manager ?? "—"} />
                  <Field label="Specialization" value={employee.specialization ?? "Not recorded"} />
                  <Field label="Level" value={employee.level ?? "Not recorded"} />
                </dl>
              </section>

              <section
                aria-labelledby="hr-work"
                className="surface p-[min(1.25rem,5vw)] sm:p-6"
                data-testid="profile-tracker"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="hr-work" className="text-[1.3125rem] font-bold">
                    Work time and tracker
                  </h2>
                  <TrackerReadinessPill employee={employee} />
                </div>
                <p className="text-muted-foreground">Kept separate from assessment results</p>
                <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-x-6 gap-y-4">
                  <div className="col-span-full">
                    <Field label="Work schedule" value={employee.schedule || "Not recorded"} />
                  </div>
                  {employee.tracker ? (
                    <>
                      <Field
                        label="Scheduled this week, sample"
                        value={formatMinutes(employee.tracker.scheduledWeekMinutes)}
                      />
                      <Field
                        label="Tracked so far this week, sample"
                        value={formatMinutes(employee.tracker.trackedWeekMinutes)}
                        hint={`Static sample observed at ${employee.tracker.lastObservedAt}`}
                      />
                    </>
                  ) : (
                    <div className="col-span-full">
                      <Field
                        label="Tracker readiness"
                        value="Not verified"
                        hint={`${NO_TRACKER_TEXT}. No work time, sync or last observation is shown.`}
                      />
                    </div>
                  )}
                </dl>
                <p className="mt-4 border-t border-border/70 pt-3 text-sm text-muted-foreground">
                  Tracker readiness is informational and independent of assessment eligibility,
                  payroll and employment status. Tracker screenshots continue under the existing
                  owner decision.{" "}
                  <Link
                    to="/hr"
                    search={{ employee: employee.id }}
                    className="font-semibold text-primary underline underline-offset-4"
                  >
                    Open {employee.name} in HR Manager
                  </Link>
                </p>
              </section>
            </div>
          </TabPanel>
        ) : null}
      </div>
    </div>
  );
}
