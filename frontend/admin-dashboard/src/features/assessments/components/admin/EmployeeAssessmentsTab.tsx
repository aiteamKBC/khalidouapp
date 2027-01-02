import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { TimerReset, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { has } from "../../model/admin-access";
import { PLAN_STATUS, formatMonth, planErrorText } from "../../model/admin-plans";
import type { PersonAssessmentRow } from "../../model/admin-types";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage } from "../../queries/admin-common";
import {
  useDeleteAttempt,
  useEmployeeAssessments,
  useResetPauseTime,
} from "../../queries/admin-exams";
import { Badge, Empty, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { PersonAssessmentsTable } from "./PersonAssessmentsTable";
import { ExitExemptionAction } from "./ExitExemption";
import { canExempt } from "../../model/exit-rule";
import { PersonRulesCard } from "./PersonRulesCard";
import { ReportLink } from "./ReportLink";
import "./assessments-admin.css";

/**
 * Employee profile tab (H9). Mounted only while the tab is open. One table for
 * every test (the same rows and component as the candidate page); leaders get
 * their teams' exam rows and scores only (server rule).
 */
export function EmployeeAssessmentsTab({ employeeId }: { employeeId: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const isHr = has(access, "assessments.results.all");
  const data = useEmployeeAssessments(employeeId, true);
  const [deleting, setDeleting] = useState<PersonAssessmentRow | null>(null);
  return (
    <QueryState query={data} subject={tx("assessments")}>
      {(detail) => (
        <div className="grid gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{tx("Level progress")}</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.progress.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {tx("No levelled exams passed yet.")}
                </p>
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
                        aria-label={tx("Levels passed in {0}", entry.subject)}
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
                            {tx("L")}
                            {level}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {entry.next_level
                          ? tx("Next: level {0}", entry.next_level)
                          : tx("All levels passed")}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="p-0">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>{tx("Assessments")}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {isHr
                      ? tx(
                          "Every test given to or requested by this person, newest first. Open a row for sections, earlier attempts and answers.",
                        )
                      : tx(
                          "Exams requested in your teams, newest first. Scores only; correct answers stay with HR.",
                        )}
                  </p>
                </div>
                <ReportLink employeeId={employeeId} />
              </div>
            </CardHeader>
            {detail.assessments.length === 0 ? (
              <div className="p-4">
                <Empty title={tx("Nothing assigned or requested yet")} />
              </div>
            ) : (
              <div className="px-2 pb-2">
                <PersonAssessmentsTable
                  rows={detail.assessments}
                  mode="person"
                  caption={tx("Assessments of {0}", detail.employee.name)}
                  actions={
                    isHr
                      ? (row) =>
                          row.attempt_id &&
                          (row.status === "submitted" || row.status === "awaiting_marking") ? (
                            <Button size="sm" variant="ghost" onClick={() => setDeleting(row)}>
                              <Trash2 className="h-4 w-4" /> {tx("Delete answers and result")}
                            </Button>
                          ) : row.attempt_id && row.pause_seconds_used ? (
                            <PauseTimeAction row={row} used={row.pause_seconds_used} />
                          ) : canExempt(row) ? (
                            <ExitExemptionAction row={row} />
                          ) : null
                      : undefined
                  }
                />
              </div>
            )}
          </Card>

          <PersonRulesCard employeeId={employeeId} name={detail.employee.name} />

          {detail.plan ? (
            <Card>
              <CardHeader>
                <CardTitle>
                  {tx("Development plan,")} {formatMonth(detail.plan.period)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm">
                <Badge
                  status={PLAN_STATUS[detail.plan.status].tone}
                  label={tx.label(PLAN_STATUS[detail.plan.status].label)}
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
                    {tx.label(planErrorText(detail.plan.error_code))}
                  </p>
                ) : null}
                <Link
                  to="/assessments/plans"
                  className="mt-3 inline-block text-sm underline underline-offset-4"
                >
                  {tx("Open development plans")}
                </Link>
              </CardContent>
            </Card>
          ) : null}
          {deleting ? <DeleteAnswersDialog row={deleting} close={() => setDeleting(null)} /> : null}
        </div>
      )}
    </QueryState>
  );
}

/** An unfinished check-in hides its questions once its screenshot-pause time is used. */
function PauseTimeAction({ row, used }: { row: PersonAssessmentRow; used: number }) {
  const tx = useAdminText();
  const reset = useResetPauseTime();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">
        {Math.ceil(used / 60)} {tx("min of screenshot pause used")}
      </span>
      <Button
        size="sm"
        variant="ghost"
        loading={reset.isPending}
        disabled={reset.isPending}
        onClick={() =>
          reset.mutate(row.attempt_id!, {
            onSuccess: () =>
              toast.success(tx("{0} can continue {1}.", row.person.name, row.instrument.title)),
            onError: (error) => toast.error(errorMessage(error, tx("Couldn't reset the time."))),
          })
        }
      >
        <TimerReset className="h-4 w-4" aria-hidden="true" /> {tx("Reset pause time")}
        <span className="sr-only">
          {" "}
          {tx("for")} {row.person.name}, {row.instrument.title}
        </span>
      </Button>
    </span>
  );
}

function DeleteAnswersDialog({ row, close }: { row: PersonAssessmentRow; close: () => void }) {
  const tx = useAdminText();
  const remove = useDeleteAttempt();
  const submit = () =>
    remove.mutate(row.attempt_id!, {
      onSuccess: () => {
        toast.success(tx("Answers and result deleted."));
        close();
      },
    });
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tx("Delete")} {row.person.name}
            {tx("'s answers and result?")}
          </DialogTitle>
          <DialogDescription>
            {row.instrument.title} ({row.instrument.code})
            {row.taken_at ? tx(", submitted {0}", tx.time(formatDay(row.taken_at))) : ""}
            {tx(
              ". This erases the answers and the result for good. It cannot be undone. The deletion is recorded in the audit log without its content.",
            )}
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(remove.error, tx("Couldn't delete the attempt."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Keep it")}
          </Button>
          <Button variant="destructive" loading={remove.isPending} onClick={submit}>
            {tx("Delete for good")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
