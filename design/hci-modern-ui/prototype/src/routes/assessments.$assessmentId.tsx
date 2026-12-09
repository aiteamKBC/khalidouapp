import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Eye,
  FileCheck2,
  FileQuestion,
  Info,
  Lock,
  MessagesSquare,
  PencilLine,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";

import { QuestionEditor } from "@/components/hc/question-editor";
import { useHc } from "@/components/hc/store";
import {
  EmployeeIdentity,
  EmptyState,
  Field,
  PageHeader,
  Pill,
  SectionTitle,
  StatusPill,
  TabPanel,
  TabStrip,
  TableScroll,
  td,
  th,
  tr,
} from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { MODULES } from "@/lib/hc/data";
import { formatDate, plural } from "@/lib/hc/format";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import {
  assessmentStats,
  displayStatus,
  draftVersion,
  eligibility,
  inUseVersion,
  questionCount,
} from "@/lib/hc/selectors";
import type { Section } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/assessments/$assessmentId")({
  validateSearch: stringSearch(["tab", "edit", "v"] as const),
  head: () =>
    pageHead(
      "Assessment detail",
      "Overview, illustrative questions and audience for one assessment in the design preview.",
    ),
  component: AssessmentDetail,
});

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "questions", label: "Questions" },
  { value: "audience", label: "Audience" },
];

function AssessmentDetail() {
  const { assessmentId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { state, dispatch, openAssign } = useHc();

  const assessment = state.assessments.find((a) => a.id === assessmentId);
  if (!assessment) {
    return (
      <div className="surface">
        <EmptyState
          icon={FileQuestion}
          title="Assessment not found"
          body="This assessment is not part of the sample records."
          action={
            <Button asChild variant="outline">
              <Link to="/assessments">Back to assessments</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const tab = TABS.some((t) => t.value === search.tab) ? (search.tab ?? "overview") : "overview";
  const editing = tab === "questions" && search.edit === "open";
  const used = inUseVersion(assessment);
  const draft = draftVersion(assessment);
  const viewing =
    search.v === "draft" && draft ? draft : search.v === "in_use" && used ? used : (used ?? draft);
  const stats = assessmentStats(state, assessment.id);
  const moduleName = MODULES.find((m) => m.id === assessment.moduleId)?.name ?? "";
  const deptName = (id: string) => state.departments.find((d) => d.id === id)?.name ?? id;
  const attempts = state.assignments.filter((a) => a.assessmentId === assessment.id);
  const eligible = eligibility(state, assessment.id).filter((e) => e.eligible);
  const nextDraftNumber = draft ? draft.version : (used?.version ?? 0) + 1;

  const go = (next: { tab?: string; edit?: string; v?: string }) =>
    navigate({ to: ".", search: next, replace: true });

  function save(sections: Section[]) {
    dispatch({ type: "saveDraft", assessmentId, sections });
    toast.success("Preview draft saved", {
      description: used
        ? `Version ${nextDraftNumber} is a local draft. Version ${used.version} stays in use and existing attempts keep it.`
        : `Version ${nextDraftNumber} draft updated in this browser only.`,
    });
    go({ tab: "questions", v: "draft" });
  }

  return (
    <div className="space-y-6">
      <Link
        to="/assessments"
        className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Assessments
      </Link>

      <PageHeader
        title={assessment.name}
        eyebrow={
          <div className="flex flex-wrap gap-1.5">
            <Pill tone="neutral" className="max-w-full whitespace-normal">
              {assessment.moduleId} {moduleName}
            </Pill>
            {assessment.type === "exam" ? (
              <Pill tone="info" icon={FileCheck2} className="max-w-full whitespace-normal">
                Exam
              </Pill>
            ) : (
              <Pill tone="rose" icon={MessagesSquare} className="max-w-full whitespace-normal">
                Survey
              </Pill>
            )}
            {used ? (
              <Pill tone="success">Version {used.version} in use</Pill>
            ) : (
              <Pill tone="warning">Draft, not in use</Pill>
            )}
            {draft && used ? <Pill tone="warning">Draft v{draft.version}</Pill> : null}
          </div>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/preview/$assessmentId" params={{ assessmentId }}>
                <Eye aria-hidden="true" />
                Preview
              </Link>
            </Button>
            <Button variant="outline" onClick={() => go({ tab: "questions", edit: "open" })}>
              <PencilLine aria-hidden="true" />
              Edit draft
            </Button>
            <Button
              disabled={!used}
              title={used ? undefined : "This draft has no version in use to assign"}
              onClick={() => openAssign({ assessmentId })}
            >
              <UserPlus aria-hidden="true" />
              Assign
            </Button>
          </>
        }
      />

      <div>
        <TabStrip
          label="Assessment sections"
          idPrefix="assessment"
          tabs={TABS}
          value={tab}
          onChange={(value) => go({ tab: value })}
        />

        {tab === "overview" ? (
          <TabPanel idPrefix="assessment" value="overview">
            <div className="flex flex-wrap items-start gap-6">
              <section
                className="surface min-w-0 flex-[1.5_1_28rem] p-[min(1.25rem,5vw)] sm:p-6"
                aria-labelledby="purpose-title"
              >
                <h2 id="purpose-title" className="text-[1.3125rem] font-bold">
                  Purpose
                </h2>
                <p className="mt-2 max-w-[60ch]">{assessment.purpose}</p>
                <dl className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-6 gap-y-4 border-t border-border/70 pt-5">
                  <Field label="Duration" value={`${assessment.durationMinutes} minutes`} />
                  <Field
                    label="Questions"
                    value={questionCount(viewing ?? null)}
                    hint={`in ${plural(viewing?.sections.length ?? 0, "section")}`}
                  />
                  {assessment.type === "exam" ? (
                    <Field
                      label="Result"
                      value={
                        assessment.illustrativeThresholdPercent !== null
                          ? `Pass/fail at ${assessment.illustrativeThresholdPercent}%`
                          : "Score only"
                      }
                      hint="Illustrative threshold for this preview"
                    />
                  ) : (
                    <Field
                      label="Result"
                      value="No pass/fail"
                      hint={`Separate dimensions: ${assessment.dimensions.join(", ")}`}
                    />
                  )}
                  <Field
                    label="Assignments"
                    value={
                      stats.assigned === 0
                        ? "None yet"
                        : `${stats.completed} of ${stats.assigned} completed`
                    }
                    hint={
                      stats.assigned > 0
                        ? `${plural(stats.employeesAssigned, "employee")} assigned`
                        : "Not assigned to anyone"
                    }
                  />
                </dl>
              </section>

              <section
                className="surface min-w-0 flex-[1_1_20rem] p-[min(1.25rem,5vw)] sm:p-6"
                aria-labelledby="version-title"
              >
                <h2 id="version-title" className="text-[1.3125rem] font-bold">
                  Version and source
                </h2>
                <ul className="mt-3 divide-y divide-border/70">
                  {assessment.versions.map((v) => {
                    const n = attempts.filter((a) => a.version === v.version).length;
                    return (
                      <li
                        key={v.version}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                      >
                        <span>
                          <span className="font-semibold">Version {v.version}</span>
                          <span className="block text-sm text-muted-foreground">
                            {v.state === "in_use"
                              ? n > 0
                                ? `${plural(n, "attempt")} recorded on this version`
                                : "No attempts yet"
                              : "Local preview draft, not published"}
                          </span>
                        </span>
                        {v.state === "in_use" ? (
                          <Pill tone="success">In use</Pill>
                        ) : (
                          <Pill tone="warning">Draft</Pill>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-4 rounded-xl bg-muted p-4">
                  <p className="flex items-center gap-2 font-semibold">
                    <Info aria-hidden="true" className="size-5 shrink-0" />
                    Source: awaiting reviewed source
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Design example. No source document is linked or verified, and the questions are
                    illustrative rather than approved content.
                  </p>
                </div>
              </section>
            </div>
          </TabPanel>
        ) : null}

        {tab === "questions" ? (
          <TabPanel idPrefix="assessment" value="questions">
            {editing ? (
              <>
                <p className="mb-4 flex gap-2 rounded-xl bg-secondary p-3 text-secondary-foreground">
                  <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                  <span>
                    {used
                      ? `You are editing draft version ${nextDraftNumber}. Version ${used.version} stays in use, and recorded attempts keep their version and score.`
                      : `You are editing draft version ${nextDraftNumber}. This assessment is not in use yet.`}
                  </span>
                </p>
                <QuestionEditor
                  key={`${assessment.id}-${nextDraftNumber}`}
                  initial={(draft ?? used)?.sections ?? []}
                  targetLabel={`draft version ${nextDraftNumber}`}
                  onSave={save}
                  onCancel={() => go({ tab: "questions" })}
                />
              </>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {used && draft ? (
                    <div
                      role="group"
                      aria-label="Version shown"
                      className="inline-flex rounded-xl bg-muted p-1"
                    >
                      {[used, draft].map((v) => (
                        <button
                          key={v.version}
                          type="button"
                          aria-pressed={viewing?.version === v.version}
                          onClick={() => go({ tab: "questions", v: v.state })}
                          className={cn(
                            "min-h-11 cursor-pointer rounded-lg px-3 font-semibold transition-colors duration-150",
                            viewing?.version === v.version
                              ? "bg-card text-foreground shadow-card"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          Version {v.version} {v.state === "in_use" ? "in use" : "draft"}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="font-semibold">
                      Version {viewing?.version} {viewing?.state === "in_use" ? "in use" : "draft"}
                    </p>
                  )}
                  <div className="flex min-w-0 max-w-full flex-wrap gap-2">
                    {used && draft ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          dispatch({ type: "discardDraft", assessmentId });
                          toast("Preview draft discarded", {
                            description: `Version ${used.version} is unchanged.`,
                          });
                          go({ tab: "questions" });
                        }}
                      >
                        Discard draft
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 max-w-full whitespace-normal py-2"
                      onClick={() => go({ tab: "questions", edit: "open" })}
                    >
                      <PencilLine aria-hidden="true" />
                      {draft ? "Edit draft" : "Edit as new draft"}
                    </Button>
                  </div>
                </div>

                <p className="flex gap-2 text-sm text-muted-foreground">
                  <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  Illustrative questions for layout only. Answer keys and response details are
                  restricted and are not part of this view.
                </p>

                {viewing?.sections.map((section, si) => {
                  const offset = viewing.sections
                    .slice(0, si)
                    .reduce((n, s) => n + s.questions.length, 0);
                  return (
                    <section
                      key={section.id}
                      className="surface p-[min(1.25rem,5vw)] sm:p-6"
                      aria-labelledby={`sec-${section.id}`}
                    >
                      <h2 id={`sec-${section.id}`} className="text-lg font-bold">
                        {section.title}
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                          {plural(section.questions.length, "question")}
                        </span>
                      </h2>
                      <ol className="mt-3 space-y-4">
                        {section.questions.map((question, qi) => (
                          <li
                            key={question.id}
                            className="grid grid-cols-[auto_minmax(0,1fr)] gap-3"
                          >
                            <span
                              aria-hidden="true"
                              className="flex size-7 items-center justify-center rounded-full bg-secondary text-sm font-bold text-secondary-foreground tnum"
                            >
                              {offset + qi + 1}
                            </span>
                            <div>
                              <p className="font-semibold">{question.text}</p>
                              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                                {question.options.map((o, oi) => (
                                  <li
                                    key={oi}
                                    className="rounded-lg border border-border px-2.5 py-1 text-sm text-muted-foreground"
                                  >
                                    {o}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </section>
                  );
                })}
              </div>
            )}
          </TabPanel>
        ) : null}

        {tab === "audience" ? (
          <TabPanel idPrefix="assessment" value="audience">
            <div className="space-y-6">
              <section
                className="surface p-[min(1.25rem,5vw)] sm:p-6"
                aria-labelledby="criteria-title"
              >
                <h2 id="criteria-title" className="text-[1.3125rem] font-bold">
                  Who this is for
                </h2>
                <p className="mt-1 max-w-[65ch] text-muted-foreground">
                  {assessment.audience.kind === "technical"
                    ? "Technical audience: the AI Team, which is the software department."
                    : "General audience: every department receives this assessment."}{" "}
                  Matching uses recorded HR fields and is never inferred from a job title.
                </p>
                <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-x-6 gap-y-4 border-t border-border/70 pt-4">
                  <div className="col-span-full">
                    <dt className="text-sm text-muted-foreground">Departments</dt>
                    <dd className="mt-1.5 flex flex-wrap gap-1.5">
                      {assessment.audience.departmentIds.map((id) => (
                        <Pill key={id} tone="info" className="max-w-full whitespace-normal">
                          {deptName(id)}
                        </Pill>
                      ))}
                    </dd>
                  </div>
                  <Field
                    label="Specialization"
                    value={assessment.audience.specialization ?? "Not used"}
                  />
                  <Field label="Stack" value={assessment.audience.stack ?? "Not used"} />
                  <Field label="Level" value={assessment.audience.level ?? "Not used"} />
                </dl>
              </section>

              <section className="surface" aria-labelledby="assigned-title">
                <div className="px-5 pb-3 pt-5 sm:px-6">
                  <SectionTitle
                    aside={
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 max-w-full whitespace-normal py-2"
                        disabled={!used}
                        title={used ? undefined : "This draft has no version in use to assign"}
                        onClick={() => openAssign({ assessmentId })}
                      >
                        <UserPlus aria-hidden="true" />
                        Assign to more
                      </Button>
                    }
                  >
                    <span id="assigned-title">Assigned employees</span>
                  </SectionTitle>
                  <p className="text-muted-foreground">
                    {attempts.length === 0
                      ? "No one has been assigned this assessment."
                      : `${plural(stats.employeesAssigned, "employee")} assigned, ${stats.completed} completed.`}{" "}
                    {used ? `${plural(eligible.length, "more employee")} eligible.` : ""}
                  </p>
                </div>
                {attempts.length > 0 ? (
                  <TableScroll label="Assigned employees">
                    <table className="w-full min-w-[30rem] border-collapse">
                      <thead>
                        <tr>
                          <th scope="col" className={th}>
                            Employee
                          </th>
                          <th scope="col" className={cn(th, "hidden md:table-cell")}>
                            Department
                          </th>
                          <th scope="col" className={th}>
                            Status
                          </th>
                          <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                            Version taken
                          </th>
                          <th scope="col" className={cn(th, "hidden sm:table-cell")}>
                            Due
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {attempts.map((a) => {
                          const e = state.employees.find((x) => x.id === a.employeeId);
                          if (!e) return null;
                          return (
                            <tr key={a.id} className={tr}>
                              <td className={td}>
                                <EmployeeIdentity employee={e} size={36} />
                              </td>
                              <td className={cn(td, "hidden text-muted-foreground md:table-cell")}>
                                {deptName(e.departmentId)}
                              </td>
                              <td className={td}>
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <StatusPill status={displayStatus(a, state.today)} />
                                  {a.previewCreated ? (
                                    <Pill tone="neutral">Preview record</Pill>
                                  ) : null}
                                </span>
                              </td>
                              <td className={cn(td, "hidden tnum sm:table-cell")}>
                                Version {a.version}
                              </td>
                              <td
                                className={cn(
                                  td,
                                  "hidden whitespace-nowrap text-muted-foreground tnum sm:table-cell",
                                )}
                              >
                                {formatDate(a.dueOn)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableScroll>
                ) : null}
              </section>
            </div>
          </TabPanel>
        ) : null}
      </div>
    </div>
  );
}
