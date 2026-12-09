import { createFileRoute, Link } from "@tanstack/react-router";
import { FileCheck2, FilterX, MessagesSquare, SearchX, UserPlus } from "lucide-react";

import { useHc } from "@/components/hc/store";
import {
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
import { MODULES } from "@/lib/hc/data";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import {
  assessmentStats,
  draftVersion,
  filterAssignments,
  inUseVersion,
  summarize,
} from "@/lib/hc/selectors";
import type { Assessment } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/assessments/")({
  validateSearch: stringSearch([
    "q",
    "module",
    "type",
    "status",
    "audience",
    "progress",
    "dept",
    "assessment",
  ] as const),
  head: () =>
    pageHead(
      "Assessments",
      "Exam and survey administration: search, preview, edit a draft and assign, using sample records.",
    ),
  component: AssessmentsPage,
});

const PROGRESS_OPTIONS = [
  { value: "completed", label: "Has completed" },
  { value: "in_progress", label: "Has in progress" },
  { value: "overdue", label: "Has overdue" },
];

function audienceLabel(a: Assessment, departmentName: (id: string) => string): string {
  if (a.audience.kind === "technical")
    return a.audience.departmentIds.map(departmentName).join(", ");
  return "All departments";
}

function AssessmentsPage() {
  const { state, openAssign } = useHc();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const set = (key: keyof typeof search, value: string | undefined) =>
    navigate({ to: ".", search: (prev) => ({ ...prev, [key]: value }), replace: true });

  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;
  const q = (search.q ?? "").trim().toLowerCase();

  // Department and assessment scope the assignment counts, not just the rows shown.
  const department = state.departments.find((d) => d.id === search.dept);
  const departmentId = department?.id;
  const assessmentId = state.assessments.find((a) => a.id === search.assessment)?.id;
  const scoped = Boolean(departmentId || assessmentId);
  const scopeSummary = summarize(
    filterAssignments(state, { departmentId, assessmentId }),
    state.today,
  );

  const rows = state.assessments
    .map((a) => ({ a, stats: assessmentStats(state, a.id, departmentId) }))
    .filter(({ a, stats }) => {
      if (assessmentId && a.id !== assessmentId) return false;
      if (departmentId && stats.assigned === 0) return false;
      const moduleName = MODULES.find((m) => m.id === a.moduleId)?.name ?? "";
      if (q && !`${a.name} ${a.moduleId} ${moduleName}`.toLowerCase().includes(q)) return false;
      if (search.module && a.moduleId !== search.module) return false;
      if (search.type && a.type !== search.type) return false;
      if (search.status && a.status !== search.status) return false;
      if (search.audience && a.audience.kind !== search.audience) return false;
      if (search.progress === "completed" && stats.completed === 0) return false;
      if (search.progress === "in_progress" && stats.inProgress === 0) return false;
      if (search.progress === "overdue" && stats.overdue === 0) return false;
      return true;
    });

  const filtered = Object.values(search).some(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessments"
        description="Every exam and survey in one place. Question content here is illustrative and awaits a reviewed source."
        actions={
          <Button onClick={() => openAssign()}>
            <UserPlus aria-hidden="true" />
            Assign assessment
          </Button>
        }
      />

      <section aria-label="Assessment list" className="surface">
        <div
          className="flex flex-wrap items-center gap-2 p-[min(1rem,4vw)] sm:p-5"
          role="group"
          aria-label="Search and filters"
        >
          <SearchField
            label="Search assessments"
            value={search.q ?? ""}
            onChange={(v) => set("q", v || undefined)}
            placeholder="Search by name or module"
            className="w-full sm:w-64"
          />
          <FilterSelect
            label="Module"
            value={search.module}
            onChange={(v) => set("module", v)}
            options={MODULES.map((m) => ({ value: m.id, label: `${m.id} ${m.name}` }))}
          />
          <FilterSelect
            label="Type"
            value={search.type}
            onChange={(v) => set("type", v)}
            options={[
              { value: "exam", label: "Exam" },
              { value: "survey", label: "Survey" },
            ]}
          />
          <FilterSelect
            label="Status"
            value={search.status}
            onChange={(v) => set("status", v)}
            options={[
              { value: "active", label: "In use" },
              { value: "draft", label: "Draft" },
            ]}
          />
          <FilterSelect
            label="Audience"
            value={search.audience}
            onChange={(v) => set("audience", v)}
            options={[
              { value: "technical", label: "Technical (AI Team)" },
              { value: "general", label: "General" },
            ]}
          />
          <FilterSelect
            label="Department"
            value={departmentId}
            onChange={(v) => set("dept", v)}
            options={state.departments.map((d) => ({ value: d.id, label: d.name }))}
          />
          <FilterSelect
            label="Assessment"
            value={assessmentId}
            onChange={(v) => set("assessment", v)}
            options={state.assessments.map((a) => ({ value: a.id, label: a.name }))}
          />
          <FilterSelect
            label="Progress"
            value={search.progress}
            onChange={(v) => set("progress", v)}
            options={PROGRESS_OPTIONS}
            allLabel="Any"
          />
          {filtered ? (
            <Button
              variant="ghost"
              onClick={() => navigate({ to: ".", search: {}, replace: true })}
            >
              <FilterX aria-hidden="true" />
              Clear
            </Button>
          ) : null}
        </div>

        <p className="px-5 pb-2 text-sm text-muted-foreground" role="status">
          Showing {rows.length} of {state.assessments.length} assessments
          {scoped ? (
            <>
              {" · "}
              <span className="font-semibold text-foreground" data-testid="scope-note">
                {department ? `Counts cover ${department.name} assignments only` : "Filtered"}:{" "}
                <span className="tnum">
                  {scopeSummary.completed} completed of {scopeSummary.assigned} assigned
                </span>
              </span>
            </>
          ) : null}
        </p>

        {rows.length === 0 ? (
          <div className="border-t border-border/70">
            <EmptyState
              icon={SearchX}
              title="No assessments match"
              body="Try a different search or remove a filter."
              action={
                <Button
                  variant="outline"
                  onClick={() => navigate({ to: ".", search: {}, replace: true })}
                >
                  Clear search and filters
                </Button>
              }
            />
          </div>
        ) : (
          <TableScroll label="Assessments">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={th}>
                    Assessment
                  </th>
                  <th scope="col" className={cn(th, "hidden md:table-cell")}>
                    Type and audience
                  </th>
                  <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                    Assigned
                  </th>
                  <th scope="col" className={cn(th, "hidden lg:table-cell")}>
                    Version and source
                  </th>
                  <th scope="col" className={cn(th, "hidden md:table-cell")}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ a, stats }) => {
                  const used = inUseVersion(a);
                  const draft = draftVersion(a);
                  const moduleName = MODULES.find((m) => m.id === a.moduleId)?.name;
                  const actions = (
                    <div className="flex flex-wrap items-center gap-1 lg:flex-nowrap">
                      <Button asChild variant="ghost" size="sm">
                        <Link
                          to="/preview/$assessmentId"
                          params={{ assessmentId: a.id }}
                          aria-label={`Preview ${a.name}`}
                        >
                          Preview
                        </Link>
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <Link
                          to="/assessments/$assessmentId"
                          params={{ assessmentId: a.id }}
                          search={{ tab: "questions", edit: "open" }}
                          aria-label={`Edit draft of ${a.name}`}
                        >
                          Edit draft
                        </Link>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!used}
                        title={used ? undefined : "This draft has no version in use to assign"}
                        aria-label={`Assign ${a.name}`}
                        onClick={() => openAssign({ assessmentId: a.id })}
                      >
                        Assign
                      </Button>
                    </div>
                  );
                  return (
                    <tr key={a.id} className={tr}>
                      <th
                        scope="row"
                        className={cn(td, "min-w-44 text-left font-normal xl:min-w-56")}
                      >
                        <Link
                          to="/assessments/$assessmentId"
                          params={{ assessmentId: a.id }}
                          className="font-semibold underline-offset-4 hover:underline"
                        >
                          {a.name}
                        </Link>
                        <span className="block text-sm text-muted-foreground">
                          {a.moduleId} {moduleName}
                        </span>
                        <span className="block text-sm text-muted-foreground md:hidden">
                          {a.type === "exam" ? "Exam" : "Survey"} · {audienceLabel(a, deptName)}
                        </span>
                        <div className="-ml-3 mt-1 md:hidden">{actions}</div>
                      </th>
                      <td className={cn(td, "hidden md:table-cell")}>
                        {a.type === "exam" ? (
                          <Pill tone="info" icon={FileCheck2}>
                            Exam
                          </Pill>
                        ) : (
                          <Pill tone="rose" icon={MessagesSquare}>
                            Survey
                          </Pill>
                        )}
                        <span className="mt-1 block text-sm text-muted-foreground">
                          {audienceLabel(a, deptName)} ·{" "}
                          {a.audience.kind === "technical" ? "technical" : "general"}
                        </span>
                      </td>
                      <td className={cn(td, "hidden min-w-40 sm:table-cell")}>
                        {stats.assigned === 0 ? (
                          <span className="text-muted-foreground">Not assigned yet</span>
                        ) : (
                          <>
                            <span className="tnum">
                              <span className="font-semibold">{stats.assigned}</span> assigned
                              {department ? ` in ${department.name}` : ""}
                            </span>
                            <ProgressBar
                              className="my-1.5 max-w-36"
                              value={stats.completed}
                              max={stats.assigned}
                              label={`${stats.completed} of ${stats.assigned} completed`}
                            />
                            <span className="block text-sm text-muted-foreground tnum">
                              {stats.completed} completed
                              {stats.overdue > 0 ? ` · ${stats.overdue} overdue` : ""}
                            </span>
                          </>
                        )}
                      </td>
                      <td className={cn(td, "hidden lg:table-cell")}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {used ? (
                            <span className="font-semibold">Version {used.version} in use</span>
                          ) : (
                            <span className="font-semibold">Not in use</span>
                          )}
                          {draft ? <Pill tone="warning">Draft v{draft.version}</Pill> : null}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          Awaiting reviewed source
                        </span>
                      </td>
                      <td className={cn(td, "hidden md:table-cell")}>{actions}</td>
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
