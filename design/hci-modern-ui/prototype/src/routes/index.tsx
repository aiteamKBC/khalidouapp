import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FilterX,
  Plus,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { BrandWatermark } from "@/components/hc/brand";
import { useHc } from "@/components/hc/store";
import {
  EmployeeIdentity,
  EmptyState,
  FilterSelect,
  PageHeader,
  PersonAvatar,
  Pill,
  ProgressBar,
  SectionTitle,
  StatusPill,
  TableScroll,
  td,
  th,
  tr,
} from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { daysBetween, formatDate, formatShortDate, plural } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import {
  activityDate,
  byDepartment,
  displayStatus,
  filterAssignments,
  summarize,
} from "@/lib/hc/selectors";
import { cn } from "@/lib/utils";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  validateSearch: stringSearch(["dept", "assessment"] as const),
  head: () =>
    pageHead(
      "Assessment overview",
      "Completion, items needing attention and upcoming and recent assessments, derived from sample records.",
    ),
  component: Overview,
});

function Metric({
  label,
  value,
  unit,
  icon: Icon,
  children,
  tone,
}: {
  label: string;
  value: number;
  unit: string;
  icon: LucideIcon;
  children: (content: ReactNode) => ReactNode;
  tone?: "alert";
}) {
  return children(
    <>
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon
          aria-hidden="true"
          className={cn("size-4 shrink-0", tone === "alert" && value > 0 && "text-destructive")}
        />
        <span className="font-semibold">{label}</span>
      </span>
      <span className="mt-1 block text-[1.75rem] font-bold leading-tight tnum">{value}</span>
      <span className="block text-sm text-muted-foreground">{unit}</span>
    </>,
  );
}

const metricLink =
  "block bg-card px-5 py-4 transition-colors duration-150 hover:bg-muted/60 -outline-offset-2";

function Overview() {
  const { state, openAssign } = useHc();
  const { dept, assessment } = Route.useSearch();
  const navigate = Route.useNavigate();

  const departmentId = state.departments.find((d) => d.id === dept)?.id;
  const assessmentId = state.assessments.find((a) => a.id === assessment)?.id;
  const rows = filterAssignments(state, { departmentId, assessmentId });
  const summary = summarize(rows, state.today);
  const departments = byDepartment(state, rows);
  const filtered = Boolean(departmentId || assessmentId);
  // Drill-downs carry the active filters, so the destination counts the same assignments.
  const scope = {
    ...(departmentId ? { dept: departmentId } : {}),
    ...(assessmentId ? { assessment: assessmentId } : {}),
  };
  const directoryCount = state.employees.filter(
    (e) => !departmentId || e.departmentId === departmentId,
  ).length;

  const employee = (id: string) => state.employees.find((e) => e.id === id);
  const assessmentOf = (id: string) => state.assessments.find((a) => a.id === id);
  const deptName = (id: string | undefined) => state.departments.find((d) => d.id === id)?.name;

  const attention = rows
    .filter((a) => a.state !== "completed" && daysBetween(state.today, a.dueOn) <= 3)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .slice(0, 6);

  const recent = [...rows]
    .sort((a, b) => activityDate(b).localeCompare(activityDate(a)))
    .slice(0, 8);

  const setFilter = (key: "dept" | "assessment", value: string | undefined) =>
    navigate({ to: ".", search: (prev) => ({ ...prev, [key]: value }), replace: true });
  const clear = () => navigate({ to: ".", search: {}, replace: true });

  const pct = summary.assigned > 0 ? Math.round((summary.completed / summary.assigned) * 100) : 0;
  const segments = [
    { key: "completed", label: "Completed", n: summary.completed, cls: "bg-panel-fill" },
    { key: "in_progress", label: "In progress", n: summary.inProgress, cls: "bg-panel-mid" },
    { key: "not_started", label: "Not started", n: summary.notStarted, cls: "bg-panel-track" },
    { key: "overdue", label: "Overdue", n: summary.overdue, cls: "bg-panel-alert" },
  ];

  return (
    <div className="relative isolate space-y-6">
      <BrandWatermark className="-top-10 right-0 size-72 sm:size-96" />
      <PageHeader
        title="Assessment overview"
        description={`Where every assigned exam and survey stands on ${formatDate(state.today)}, the fixed date of this sample.`}
        actions={
          <Button onClick={() => openAssign(assessmentId ? { assessmentId } : {})}>
            <Plus aria-hidden="true" />
            Assign assessment
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <FilterSelect
          label="Department"
          value={departmentId}
          onChange={(v) => setFilter("dept", v)}
          options={state.departments.map((d) => ({ value: d.id, label: d.name }))}
          allLabel="All departments"
        />
        <FilterSelect
          label="Assessment"
          value={assessmentId}
          onChange={(v) => setFilter("assessment", v)}
          options={state.assessments.map((a) => ({ value: a.id, label: a.name }))}
          allLabel="All assessments"
        />
        {filtered ? (
          <Button
            variant="ghost"
            className="h-auto min-h-11 max-w-full whitespace-normal py-2"
            onClick={clear}
          >
            <FilterX aria-hidden="true" />
            Clear filters
          </Button>
        ) : null}
      </div>

      {summary.assigned === 0 ? (
        <div className="surface">
          <EmptyState
            icon={ClipboardCheck}
            title={filtered ? "No assignments match these filters" : "No assessments assigned yet"}
            body={
              filtered
                ? "There is nothing to count for this combination, so no figures are shown. Clear the filters or assign this assessment to see activity here."
                : "The roster and the assessment library are ready, and nothing is assigned automatically. Assign an assessment to one employee or to a department to see completion, items needing attention and recent activity here."
            }
            action={
              <div className="flex min-w-0 flex-wrap justify-center gap-2">
                {filtered ? (
                  <Button
                    variant="outline"
                    className="h-auto min-h-11 max-w-full whitespace-normal py-2"
                    onClick={clear}
                  >
                    Clear filters
                  </Button>
                ) : null}
                <Button
                  className="h-auto min-h-11 max-w-full whitespace-normal py-2"
                  onClick={() => openAssign(assessmentId ? { assessmentId } : {})}
                >
                  Assign assessment
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <>
          <section aria-label="Summary">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70 shadow-card">
              <Metric
                label="Employees assigned"
                value={summary.employeesAssigned}
                unit={`of ${plural(directoryCount, "employee")} in the directory`}
                icon={Users}
              >
                {(c) => (
                  <Link
                    to="/employees"
                    search={{ ...scope, assigned: "yes" }}
                    className={metricLink}
                  >
                    {c}
                  </Link>
                )}
              </Metric>
              <Metric
                label="Completed"
                value={summary.completed}
                unit={`of ${plural(summary.assigned, "assignment")}`}
                icon={CheckCircle2}
              >
                {(c) => (
                  <Link
                    to="/assessments"
                    search={{ ...scope, progress: "completed" }}
                    className={metricLink}
                  >
                    {c}
                  </Link>
                )}
              </Metric>
              <Metric
                label="In progress"
                value={summary.inProgress}
                unit={summary.inProgress === 1 ? "assignment started" : "assignments started"}
                icon={CalendarClock}
              >
                {(c) => (
                  <Link
                    to="/assessments"
                    search={{ ...scope, progress: "in_progress" }}
                    className={metricLink}
                  >
                    {c}
                  </Link>
                )}
              </Metric>
              <Metric
                label="Overdue"
                value={summary.overdue}
                unit={
                  summary.overdue === 1
                    ? "assignment past its due date"
                    : "assignments past their due date"
                }
                icon={AlertCircle}
                tone="alert"
              >
                {(c) => (
                  <Link
                    to="/assessments"
                    search={{ ...scope, progress: "overdue" }}
                    className={metricLink}
                  >
                    {c}
                  </Link>
                )}
              </Metric>
            </div>
          </section>

          <div className="flex flex-wrap gap-6">
            <section
              aria-labelledby="completion-title"
              className="min-w-0 flex-[1.65_1_30rem] rounded-2xl bg-panel p-5 text-panel-foreground shadow-raised sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div>
                  <h2 id="completion-title" className="text-[1.3125rem] font-bold leading-snug">
                    Completion
                  </h2>
                  <p className="text-panel-muted">Completed assignments out of all assigned</p>
                </div>
                <p className="text-right leading-none">
                  <span className="text-[2.75rem] font-extrabold tracking-tight tnum">
                    {summary.completed}
                    <span className="text-panel-muted"> / {summary.assigned}</span>
                  </span>
                  <span className="mt-1 block text-panel-muted tnum">{pct}% completed</span>
                </p>
              </div>

              <div
                role="img"
                aria-label={`${summary.completed} completed, ${summary.inProgress} in progress, ${summary.notStarted} not started, ${summary.overdue} overdue, of ${summary.assigned} assignments`}
                className="mt-5 flex h-3.5 gap-0.5 overflow-hidden rounded-full"
              >
                {segments
                  .filter((s) => s.n > 0)
                  .map((s) => (
                    <span
                      key={s.key}
                      className={cn("h-full", s.cls)}
                      style={{ flexGrow: s.n, flexBasis: 0 }}
                    />
                  ))}
              </div>
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                {segments.map((s) => (
                  <li key={s.key} className="flex items-center gap-2">
                    <span aria-hidden="true" className={cn("size-2.5 rounded-full", s.cls)} />
                    <span className="text-panel-muted">{s.label}</span>
                    <span className="font-bold tnum">{s.n}</span>
                  </li>
                ))}
              </ul>

              <h3 className="mt-6 font-bold">By department</h3>
              <ul className="mt-1">
                {departments.map(({ department, summary: s }) => {
                  const active = departmentId === department.id;
                  return (
                    <li key={department.id}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFilter("dept", active ? undefined : department.id)}
                        className={cn(
                          "-mx-2 grid min-h-11 w-[calc(100%+1rem)] cursor-pointer grid-cols-[minmax(0,10rem)_minmax(0.5rem,1fr)_auto] items-center gap-2 rounded-xl px-2 text-left sm:gap-3 transition-colors duration-150 hover:bg-panel-track/60",
                          active && "bg-panel-track/60",
                        )}
                      >
                        <span className="truncate font-semibold">{department.name}</span>
                        <ProgressBar
                          onPanel
                          value={s.completed}
                          max={s.assigned}
                          label={`${department.name}: ${s.completed} of ${s.assigned} assignments completed`}
                        />
                        <span className="min-w-[4.5rem] text-right tnum">
                          <span className="font-bold">{s.completed}</span>
                          <span className="text-panel-muted"> / {s.assigned}</span>
                          {s.overdue > 0 ? (
                            <span className="block text-sm text-panel-muted">
                              {s.overdue} overdue
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section
              aria-labelledby="attention-title"
              className="surface flex min-w-0 flex-[1_1_20rem] flex-col p-[min(1.25rem,5vw)] sm:p-6"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 id="attention-title" className="text-[1.3125rem] font-bold leading-snug">
                  Needs attention
                </h2>
                {attention.length > 0 ? <Pill tone="rose">{attention.length}</Pill> : null}
              </div>
              <p className="text-muted-foreground">Overdue, or due within three days</p>
              {attention.length === 0 ? (
                <p className="mt-5 flex items-center gap-2 rounded-xl bg-success-soft p-3 font-semibold text-success-soft-foreground">
                  <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" />
                  Nothing is overdue or due soon.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border/70">
                  {attention.map((a) => {
                    const e = employee(a.employeeId);
                    const late = daysBetween(a.dueOn, state.today);
                    if (!e) return null;
                    return (
                      <li key={a.id}>
                        <Link
                          to="/employees/$employeeId"
                          params={{ employeeId: e.id }}
                          className="-mx-2 flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-2 py-2 transition-colors duration-150 hover:bg-muted/60"
                        >
                          <PersonAvatar employee={e} size={36} />
                          <span className="min-w-0 flex-[1_1_8rem]">
                            <span className="block truncate font-semibold">{e.name}</span>
                            <span className="block truncate text-sm text-muted-foreground">
                              {assessmentOf(a.assessmentId)?.name}
                            </span>
                          </span>
                          {late > 0 ? (
                            <Pill
                              tone="danger"
                              icon={AlertCircle}
                              className="max-w-full whitespace-normal"
                            >
                              {plural(late, "day")} late
                            </Pill>
                          ) : (
                            <Pill
                              tone="warning"
                              icon={CalendarClock}
                              className="max-w-full whitespace-normal"
                            >
                              {late === 0 ? "Due today" : `Due in ${plural(-late, "day")}`}
                            </Pill>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <section aria-labelledby="activity-title" className="surface">
            <div className="px-5 pb-3 pt-5 sm:px-6">
              <SectionTitle
                aside={
                  <Link
                    to="/assessments"
                    search={scope}
                    className="inline-flex min-h-11 items-center rounded-xl px-2 font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {filtered ? "View in assessments" : "All assessments"}
                  </Link>
                }
              >
                <span id="activity-title">Upcoming and recent assessments</span>
              </SectionTitle>
            </div>
            <TableScroll label="Upcoming and recent assessments">
              <table className="w-full min-w-[34rem] border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      Employee
                    </th>
                    <th scope="col" className={th}>
                      Assessment
                    </th>
                    <th scope="col" className={cn(th, "hidden md:table-cell")}>
                      Department
                    </th>
                    <th scope="col" className={th}>
                      Status
                    </th>
                    <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                      Date
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((a) => {
                    const e = employee(a.employeeId);
                    const item = assessmentOf(a.assessmentId);
                    if (!e || !item) return null;
                    return (
                      <tr key={a.id} className={tr}>
                        <td className={td}>
                          <EmployeeIdentity employee={e} size={36} />
                        </td>
                        <td className={td}>
                          <Link
                            to="/assessments/$assessmentId"
                            params={{ assessmentId: item.id }}
                            className="font-semibold underline-offset-4 hover:underline"
                          >
                            {item.name}
                          </Link>
                        </td>
                        <td className={cn(td, "hidden text-muted-foreground md:table-cell")}>
                          {deptName(e.departmentId)}
                        </td>
                        <td className={td}>
                          <StatusPill status={displayStatus(a, state.today)} />
                        </td>
                        <td
                          className={cn(
                            td,
                            "hidden whitespace-nowrap text-muted-foreground tnum sm:table-cell",
                          )}
                        >
                          {a.completedOn
                            ? `Completed ${formatShortDate(a.completedOn)}`
                            : `Due ${formatShortDate(a.dueOn)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          </section>
        </>
      )}
    </div>
  );
}
