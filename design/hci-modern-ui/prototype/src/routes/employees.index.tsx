import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  CircleDot,
  FilterX,
  MinusCircle,
  SearchX,
  UserPlus,
} from "lucide-react";

import { EMPLOYMENT_LABEL } from "@/components/hc/employment";
import { useHc } from "@/components/hc/store";
import {
  EmployeeIdentity,
  EmptyState,
  FilterSelect,
  PageHeader,
  Pill,
  ProgressBar,
  SearchField,
  TableScroll,
  td,
  th,
  tr,
} from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { formatShortDate, plural } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import { employeeProgress } from "@/lib/hc/selectors";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/employees/")({
  validateSearch: stringSearch(["q", "dept", "status", "assessment", "assigned", "pilot"] as const),
  head: () =>
    pageHead(
      "Employees",
      "Directory of fictional sample employees with assessment progress and the next due item.",
    ),
  component: EmployeesPage,
});

function EmployeesPage() {
  const { state, openAddEmployee } = useHc();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const set = (key: keyof typeof search, value: string | undefined) =>
    navigate({ to: ".", search: (prev) => ({ ...prev, [key]: value }), replace: true });
  const clear = () => navigate({ to: ".", search: {}, replace: true });

  const q = (search.q ?? "").trim().toLowerCase();
  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;

  // An assessment filter narrows both the people listed and the progress counted for them.
  const assessment = state.assessments.find((a) => a.id === search.assessment);

  const rows = state.employees
    .filter((e) => {
      if (q && !`${e.name} ${e.jobTitle} ${deptName(e.departmentId)}`.toLowerCase().includes(q))
        return false;
      if (search.dept && e.departmentId !== search.dept) return false;
      if (search.status && e.employmentStatus !== search.status) return false;
      if (search.pilot === "yes" && !e.pilot) return false;
      return true;
    })
    .map((e) => ({ e, p: employeeProgress(state, e.id, assessment?.id) }))
    .filter(({ p }) => {
      if (assessment && p.assigned === 0) return false;
      if (search.assigned === "yes" && p.assigned === 0) return false;
      if (search.assigned === "none" && p.assigned > 0) return false;
      return true;
    });

  const filtered = Object.values(search).some(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        description="Open a person to see their own assessment dashboard. The same profiles and photos are used by HR Manager. Names and photos are fictional sample records."
        actions={
          <Button onClick={openAddEmployee}>
            <UserPlus aria-hidden="true" />
            Add employee
          </Button>
        }
      />

      <section aria-label="Employee directory" className="surface">
        <div
          className="flex flex-wrap items-center gap-2 p-[min(1rem,4vw)] sm:p-5"
          role="group"
          aria-label="Search and filters"
        >
          <SearchField
            label="Search employees"
            value={search.q ?? ""}
            onChange={(v) => set("q", v || undefined)}
            placeholder="Search by name, title or department"
            className="w-full sm:w-80"
          />
          <FilterSelect
            label="Department"
            value={search.dept}
            onChange={(v) => set("dept", v)}
            options={state.departments.map((d) => ({ value: d.id, label: d.name }))}
          />
          <FilterSelect
            label="Employment"
            value={search.status}
            onChange={(v) => set("status", v)}
            options={(["active", "on_leave", "former"] as const).map((s) => ({
              value: s,
              label: EMPLOYMENT_LABEL[s],
            }))}
          />
          <FilterSelect
            label="Assessment"
            value={assessment?.id}
            onChange={(v) => set("assessment", v)}
            options={state.assessments.map((a) => ({ value: a.id, label: a.name }))}
          />
          <FilterSelect
            label="Assignments"
            value={search.assigned}
            onChange={(v) => set("assigned", v)}
            options={[
              { value: "yes", label: "Has assignments" },
              { value: "none", label: "None assigned" },
            ]}
            allLabel="Any"
          />
          <FilterSelect
            label="Cohort"
            value={search.pilot}
            onChange={(v) => set("pilot", v)}
            options={[{ value: "yes", label: "Pilot participants" }]}
            allLabel="Everyone"
          />
          {filtered ? (
            <Button variant="ghost" onClick={clear}>
              <FilterX aria-hidden="true" />
              Clear
            </Button>
          ) : null}
        </div>

        <p className="px-5 pb-2 text-sm text-muted-foreground" role="status">
          Showing {rows.length} of {plural(state.employees.length, "employee")}
          {assessment ? (
            <>
              {" · "}
              <span className="font-semibold text-foreground" data-testid="scope-note">
                Progress covers {assessment.name} only
              </span>
            </>
          ) : null}
        </p>

        {rows.length === 0 ? (
          <div className="border-t border-border/70">
            <EmptyState
              icon={SearchX}
              title="No employees match"
              body="Try a different search or remove a filter."
              action={
                <Button variant="outline" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          </div>
        ) : (
          <TableScroll label="Employees">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    Employee
                  </th>
                  <th scope="col" className={cn(th, "hidden md:table-cell")}>
                    Department
                  </th>
                  <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                    Completed / assigned
                  </th>
                  <th scope="col" className={cn(th, "hidden lg:table-cell")}>
                    Next due
                  </th>
                  <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ e, p }) => {
                  const next = p.nextDue
                    ? state.assessments.find((a) => a.id === p.nextDue?.assessmentId)
                    : null;
                  // Shown under the name on phones and in its own column from tablet up.
                  const status =
                    p.assigned === 0 ? (
                      <Pill
                        tone="neutral"
                        icon={MinusCircle}
                        className="max-w-full whitespace-normal sm:whitespace-nowrap"
                      >
                        No assessments
                      </Pill>
                    ) : p.overdue > 0 ? (
                      <Pill
                        tone="danger"
                        icon={AlertCircle}
                        className="max-w-full whitespace-normal sm:whitespace-nowrap"
                      >
                        {p.overdue} overdue
                      </Pill>
                    ) : p.completed === p.assigned ? (
                      <Pill
                        tone="success"
                        icon={CheckCircle2}
                        className="max-w-full whitespace-normal sm:whitespace-nowrap"
                      >
                        All completed
                      </Pill>
                    ) : (
                      <Pill
                        tone="info"
                        icon={CircleDot}
                        className="max-w-full whitespace-normal sm:whitespace-nowrap"
                      >
                        {p.assigned - p.completed} open
                      </Pill>
                    );
                  return (
                    <tr key={e.id} className={tr} data-employee={e.id}>
                      <th
                        scope="row"
                        className={cn(
                          td,
                          "text-left font-normal max-sm:w-full max-sm:max-w-0 sm:max-w-64",
                        )}
                      >
                        <EmployeeIdentity
                          employee={e}
                          secondary={[
                            e.jobTitle,
                            e.employmentStatus === "active"
                              ? null
                              : EMPLOYMENT_LABEL[e.employmentStatus],
                            e.pilot ? "Pilot participant" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                        <div className="mt-1 sm:hidden">{status}</div>
                      </th>
                      <td className={cn(td, "hidden text-muted-foreground md:table-cell")}>
                        {deptName(e.departmentId)}
                      </td>
                      <td className={cn(td, "hidden min-w-36 sm:table-cell")}>
                        {p.assigned === 0 ? (
                          <span className="text-muted-foreground">None assigned</span>
                        ) : (
                          <span className="flex items-center gap-3">
                            <span className="whitespace-nowrap tnum">
                              <span className="font-semibold">{p.completed}</span> / {p.assigned}
                            </span>
                            <ProgressBar
                              className="max-w-24"
                              value={p.completed}
                              max={p.assigned}
                              label={`${p.completed} of ${p.assigned} assessments completed`}
                            />
                          </span>
                        )}
                      </td>
                      <td className={cn(td, "hidden lg:table-cell")}>
                        {p.nextDue && next ? (
                          <>
                            <span className="font-semibold">{next.name}</span>
                            <span className="block text-sm text-muted-foreground tnum">
                              Due {formatShortDate(p.nextDue.dueOn)}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={cn(td, "hidden sm:table-cell")}>{status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>
    </div>
  );
}
