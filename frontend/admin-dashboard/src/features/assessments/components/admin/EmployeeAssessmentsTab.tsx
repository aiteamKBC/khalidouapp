import { Link } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { has } from "../../model/admin-access";
import { KIND_TEXT } from "../../model/admin-labels";
import { PLAN_STATUS, formatMonth, planErrorText } from "../../model/admin-plans";
import { STATUS_LABEL, STATUS_TONE, examLabel } from "../../model/admin-requests";
import { useAssessmentAccess } from "../../queries/access";
import { useEmployeeAssessments } from "../../queries/admin-exams";
import { Badge, Empty, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { ResultsTable } from "./ResultsPage";
import "./assessments-admin.css";

const OPEN_STATUS_TEXT: Record<string, string> = {
  assigned: "Not started",
  in_progress: "In progress",
  submitted: "Submitted",
  expired: "Closed without answers",
  withdrawn: "Withdrawn",
  purged: "Answers deleted",
};

/** Employee profile tab (H9). Mounted only while the tab is open; leaders get exam scores only. */
export function EmployeeAssessmentsTab({ employeeId }: { employeeId: string }) {
  const access = useAssessmentAccess().data;
  const isHr = has(access, "assessments.results.all");
  const data = useEmployeeAssessments(employeeId, true);
  return (
    <QueryState query={data} subject="assessments">
      {(detail) => (
        <div className="grid gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Level progress</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.progress.length === 0 ? (
                <p className="text-sm text-muted-foreground">No levelled exams passed yet.</p>
              ) : (
                <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  {detail.progress.map((entry) => (
                    <li
                      key={entry.subject_id ?? entry.subject}
                      className="rounded-md border border-border p-3"
                    >
                      <div className="font-medium">{entry.subject}</div>
                      <div
                        className="mt-1 flex flex-wrap gap-1"
                        aria-label={`Levels passed in ${entry.subject}`}
                      >
                        {[1, 2, 3, 4, 5, 6].map((level) => (
                          <span
                            key={level}
                            className="asm-cell"
                            data-tone={
                              entry.passed_levels.includes(level)
                                ? "passed"
                                : level === entry.next_level
                                  ? "pending"
                                  : "none"
                            }
                          >
                            L{level}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {entry.next_level ? `Next: level ${entry.next_level}` : "All levels passed"}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="p-0">
            <CardHeader>
              <CardTitle>{isHr ? "Results" : "Exam results"}</CardTitle>
            </CardHeader>
            {detail.results.length === 0 ? (
              <div className="p-4">
                <Empty title="No results yet" />
              </div>
            ) : (
              <ResultsTable
                rows={detail.results}
                showEmployee={false}
                linkProfiles={false}
                canDelete={isHr}
              />
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Exam requests</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">No exam requests.</p>
              ) : (
                <ul className="grid gap-2 text-sm">
                  {detail.requests.map((request) => (
                    <li
                      key={request.id}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        {examLabel(request.exam)}
                        <span className="text-muted-foreground">
                          , {formatDay(request.created_at)}
                        </span>
                      </span>
                      <Badge
                        status={STATUS_TONE[request.status]}
                        label={STATUS_LABEL[request.status]}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {isHr && detail.open_assessments ? (
            <Card>
              <CardHeader>
                <CardTitle>Questionnaires and conduct</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-2 text-xs text-muted-foreground">
                  Status only. Scores of submitted questionnaires and conduct papers are in Results.
                </p>
                {detail.open_assessments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing assigned.</p>
                ) : (
                  <ul className="grid gap-2 text-sm">
                    {detail.open_assessments.map((entry) => (
                      <li key={entry.id} className="flex flex-wrap justify-between gap-2">
                        <span>
                          {entry.title}{" "}
                          <span className="text-muted-foreground">
                            (
                            {entry.kind
                              ? KIND_TEXT[entry.kind].toLowerCase()
                              : entry.instrument_code}
                            )
                          </span>
                        </span>
                        <span className="text-muted-foreground">
                          {entry.submitted_at
                            ? `Submitted ${formatDay(entry.submitted_at)}`
                            : (OPEN_STATUS_TEXT[entry.status] ?? entry.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}

          {detail.plan ? (
            <Card>
              <CardHeader>
                <CardTitle>Development plan, {formatMonth(detail.plan.period)}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm">
                <Badge
                  status={PLAN_STATUS[detail.plan.status].tone}
                  label={PLAN_STATUS[detail.plan.status].label}
                />
                {detail.plan.plan?.en?.summary ? (
                  <p className="mt-2">{detail.plan.plan.en.summary}</p>
                ) : null}
                {detail.plan.plan?.ar?.summary ? (
                  <p className="asm-rtl mt-2" dir="rtl" lang="ar">
                    {detail.plan.plan.ar.summary}
                  </p>
                ) : null}
                {detail.plan.status === "error" ? (
                  <p className="mt-2 text-muted-foreground">
                    {planErrorText(detail.plan.error_code)}
                  </p>
                ) : null}
                <Link
                  to="/assessments/plans"
                  className="mt-3 inline-block text-sm underline underline-offset-4"
                >
                  Open development plans
                </Link>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </QueryState>
  );
}
