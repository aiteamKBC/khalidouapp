import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarPlus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import type { CandidateDetail, CandidateExam, CandidateOutcome } from "../../model/candidates";
import {
  candidateErrorText,
  canManageCandidates,
  daysLeft,
  isOpen,
  openExamCount,
  outcomeText,
  visibleRow,
} from "../../model/candidate-view";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, errorStatus } from "../../queries/admin-common";
import { useCandidate, useCandidateActions, useIssuePassword } from "../../queries/candidates";
import { AssessmentsPage, Badge, Empty, ErrorNote } from "../admin/AdminParts";
import { formatDay, formatWhen } from "../admin/admin-ui";
import {
  AddExamDialog,
  DeleteDialog,
  EditDetailsDialog,
  ExtendDialog,
  OutcomeDialog,
  RemoveExamDialog,
  ResetPasswordDialog,
} from "./CandidateDialogs";
import { PersonAssessmentsTable } from "../admin/PersonAssessmentsTable";
import { ExitExemptionAction } from "../admin/ExitExemption";
import { canExempt } from "../../model/exit-rule";
import { ReportLink } from "../admin/ReportLink";
import { PasswordPanel } from "./OneTimeSecret";
import { dayText } from "./format";
import "./candidates.css";

type Open =
  | { kind: "edit" }
  | { kind: "add-exam" }
  | { kind: "remove-exam"; exam: CandidateExam }
  | { kind: "extend" }
  | { kind: "outcome"; outcome: CandidateOutcome }
  | { kind: "delete" }
  | { kind: "reset-password" }
  | null;

/** The one-time password, held here only while its panel is open. */
type Secret = { kind: "password"; value: string } | null;

function BackLink() {
  const tx = useAdminText();
  return (
    <Button variant="outline" asChild>
      <Link to="/assessments/candidates">
        <ArrowLeft className="h-4 w-4" /> {tx("All candidates")}
      </Link>
    </Button>
  );
}

export function CandidateDetailPage({ candidateId }: { candidateId: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  const query = useCandidate(candidateId);
  const detail = query.data ? visibleRow(query.data, hr) : undefined;

  if (query.isPending) {
    return (
      <AssessmentsPage title={tx("Candidate")} actions={<BackLink />}>
        <p role="status" className="py-6 text-sm text-muted-foreground">
          {tx("Loading the candidate…")}
        </p>
      </AssessmentsPage>
    );
  }
  if (!detail) {
    const missing = errorStatus(query.error) === 404 || errorStatus(query.error) === 403;
    return (
      <AssessmentsPage title={tx("Candidate")} actions={<BackLink />}>
        {missing ? (
          <Empty title={tx("This candidate isn't available")}>
            {candidateErrorText(errorCode(query.error), undefined)}
          </Empty>
        ) : (
          <ErrorNote
            error={query.error}
            subject={tx("the candidate")}
            retry={() => void query.refetch()}
          />
        )}
      </AssessmentsPage>
    );
  }
  return (
    <CandidateView
      detail={detail}
      hr={hr}
      stale={query.isError}
      staleError={query.error}
      refetch={() => void query.refetch()}
    />
  );
}

function CandidateView({
  detail,
  hr,
  stale,
  staleError,
  refetch,
}: {
  detail: CandidateDetail;
  hr: boolean;
  stale: boolean;
  staleError: unknown;
  refetch: () => void;
}) {
  const tx = useAdminText();
  const actions = useCandidateActions(detail.id);
  const issuePassword = useIssuePassword(detail.id);
  const navigate = useNavigate();
  const [open, setOpenState] = useState<Open>(null);
  const [secret, setSecret] = useState<Secret>(null);
  const [secretError, setSecretError] = useState<string | null>(null);

  const setOpen = (next: Open) => {
    // Each dialog starts clean: no error left over from an earlier try.
    Object.values(actions).forEach((mutation) => mutation.reset());
    setSecretError(null);
    setOpenState(next);
  };
  const close = () => setOpen(null);

  const outcome = outcomeText(detail);
  const days = daysLeft(detail);
  const decidedOpen = isOpen(detail);
  const untaken = openExamCount(detail.exams);
  const signInOpen = detail.can_sign_in ?? (decidedOpen && detail.days_left > 0);

  const secretFailed = (error: unknown) => {
    const code = errorCode(error);
    setSecretError(candidateErrorText(code, error instanceof Error ? error.message : undefined));
  };

  const newPassword = async () => {
    setSecretError(null);
    try {
      const result = await issuePassword.run(detail.revision ?? 0);
      if (result) {
        setOpenState(null);
        setSecret({ kind: "password", value: result.temporary_password });
      }
    } catch (error) {
      secretFailed(error);
    }
  };

  return (
    <AssessmentsPage
      title={detail.name}
      description={
        hr
          ? tx("Interview testing. He signs in only at the exam link and never sees a score.")
          : tx("Read-only. Candidate for one of your teams.")
      }
      actions={<BackLink />}
    >
      {stale ? (
        <ErrorNote error={staleError} subject={tx("the candidate")} retry={refetch} stale />
      ) : null}

      <div className="cand-detail">
        <Card className="p-0">
          <div className="cand-section-head">
            <div>
              <h2>{tx("Exams and results")}</h2>
              <p className="text-xs text-muted-foreground">
                {tx("Scores are out of 10.")}{" "}
                {hr
                  ? tx(
                      "Open an exam’s answers to see each question, the answer given and the correct answer.",
                    )
                  : tx("Open an exam’s answers to see each question and the answer given.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ReportLink employeeId={detail.id} />
              {hr && decidedOpen ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "add-exam" })}>
                  <Plus className="h-4 w-4" /> {tx("Add exam")}
                </Button>
              ) : null}
            </div>
          </div>
          {detail.assessments.length === 0 ? (
            <div className="p-4">
              <Empty title={tx("No exams assigned")}>
                {hr && decidedOpen
                  ? tx("Add the exams he should take at the interview.")
                  : tx("Nothing was assigned to him.")}
              </Empty>
            </div>
          ) : (
            <div className="px-2 pb-2">
              <PersonAssessmentsTable
                rows={detail.assessments}
                mode="person"
                caption={tx("Exams of {0}", detail.name)}
                actions={(row) => {
                  const exam = detail.exams.find((entry) => entry.request_id === row.request_id);
                  const removable = hr && decidedOpen && row.can_remove ? exam : undefined;
                  const exemptable = hr && decidedOpen && canExempt(row);
                  if (!removable && !exemptable) return null;
                  return (
                    <>
                      {removable ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setOpen({ kind: "remove-exam", exam: removable })}
                        >
                          <Trash2 className="h-4 w-4" /> {tx("Remove exam")}
                        </Button>
                      ) : null}
                      {exemptable ? <ExitExemptionAction row={row} /> : null}
                    </>
                  );
                }}
              />
            </div>
          )}
        </Card>

        <div className="cand-rail">
          <Card className="p-0">
            <div className="cand-section-head">
              <h2>{tx("Details")}</h2>
              {hr && decidedOpen ? (
                <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "edit" })}>
                  <Pencil className="h-4 w-4" /> {tx("Edit")}
                </Button>
              ) : null}
            </div>
            <dl className="cand-facts">
              <dt>{tx("Position")}</dt>
              <dd>{detail.position}</dd>
              <dt>{tx("Team applied to")}</dt>
              <dd>{detail.applied_team?.name ?? tx("None")}</dd>
              <dt>{tx("Interview")}</dt>
              <dd>{dayText(detail.interview_date)}</dd>
              {hr ? (
                <>
                  <dt>{tx("Email")}</dt>
                  <dd>{detail.email ?? "—"}</dd>
                  <dt>{tx("Phone")}</dt>
                  <dd>{detail.phone || "—"}</dd>
                  <dt>{tx("Candidate no.")}</dt>
                  <dd>{detail.employee_code ?? "—"}</dd>
                </>
              ) : null}
              <dt>{tx("Outcome")}</dt>
              <dd>
                <Badge status={outcome.tone} label={tx.label(outcome.label)} />
                {detail.outcome_at ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {tx.time(formatDay(detail.outcome_at))}
                  </span>
                ) : null}
              </dd>
            </dl>
          </Card>

          {hr && decidedOpen ? (
            <Card className="p-0">
              <div className="cand-section-head">
                <h2>{tx("Sign-in at the exam link")}</h2>
              </div>
              <div className="cand-rail-body">
                <p>
                  {untaken === 0
                    ? tx(
                        "Closed: every assigned exam is submitted. Add an exam to let him sign in again.",
                      )
                    : signInOpen
                      ? tx(
                          "Open until {0} ({1} left), or until his last exam is submitted.",
                          tx.time(formatDay(detail.account_expires_at)),
                          days.label,
                        )
                      : tx(
                          "Closed since {0}. Extend it to let him sign in again.",
                          tx.time(formatDay(detail.account_expires_at)),
                        )}
                </p>
                <p className="cand-quiet">
                  {tx(
                    "He signs in at the exam link with his email and temporary password, then picks each exam from his list. No code is needed.",
                  )}
                </p>
                <p className="cand-quiet">
                  {detail.password_issued_at
                    ? tx(
                        "Temporary password created {0}.",
                        tx.time(formatWhen(detail.password_issued_at)),
                      )
                    : tx("No temporary password yet.")}
                </p>
                {secretError && open === null ? (
                  <p role="alert" className="text-sm text-destructive">
                    {secretError}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOpen({ kind: "reset-password" })}
                  >
                    <RefreshCw className="h-4 w-4" /> {tx("Reset password")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "extend" })}>
                    <CalendarPlus className="h-4 w-4" /> {tx("Extend")}
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}

          {hr ? (
            <Card className="p-0">
              <div className="cand-section-head">
                <h2>{tx("Decision")}</h2>
              </div>
              <div className="cand-rail-body">
                {decidedOpen ? (
                  <>
                    <p className="cand-quiet">
                      {tx(
                        "Record the outcome after the interview. Hiring makes him an employee; not hired closes his sign-in.",
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => setOpen({ kind: "outcome", outcome: "hired" })}
                      >
                        <UserCheck className="h-4 w-4" /> {tx("Mark hired")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setOpen({ kind: "outcome", outcome: "not_hired" })}
                      >
                        <UserX className="h-4 w-4" /> {tx("Mark not hired")}
                      </Button>
                    </div>
                  </>
                ) : detail.outcome === "hired" ? (
                  <p>
                    {tx("Hired")} {tx.time(formatDay(detail.outcome_at))}
                    {tx(". He is an employee now; manage him from People.")}
                  </p>
                ) : (
                  <p>
                    {tx("Not hired")} {tx.time(formatDay(detail.outcome_at))}.{" "}
                    {detail.delete_after
                      ? tx(
                          "His details are deleted automatically on {0}.",
                          tx.time(formatDay(detail.delete_after)),
                        )
                      : ""}
                  </p>
                )}
                {detail.outcome !== "hired" ? (
                  <div className="border-t border-border pt-3">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => setOpen({ kind: "delete" })}
                    >
                      <Trash2 className="h-4 w-4" /> {tx("Delete candidate now")}
                    </Button>
                  </div>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      {hr && open?.kind === "edit" ? (
        <EditDetailsDialog detail={detail} actions={actions} close={close} />
      ) : null}
      {hr && open?.kind === "add-exam" ? (
        <AddExamDialog detail={detail} actions={actions} close={close} />
      ) : null}
      {hr && open?.kind === "remove-exam" ? (
        <RemoveExamDialog detail={detail} exam={open.exam} actions={actions} close={close} />
      ) : null}
      {hr && open?.kind === "extend" ? (
        <ExtendDialog detail={detail} actions={actions} close={close} />
      ) : null}
      {hr && open?.kind === "outcome" ? (
        <OutcomeDialog detail={detail} outcome={open.outcome} actions={actions} close={close} />
      ) : null}
      {hr && open?.kind === "delete" ? (
        <DeleteDialog
          detail={detail}
          actions={actions}
          close={close}
          deleted={() => void navigate({ to: "/assessments/candidates" })}
        />
      ) : null}
      {hr && open?.kind === "reset-password" ? (
        <ResetPasswordDialog
          name={detail.name}
          hasPassword={Boolean(detail.password_issued_at)}
          busy={issuePassword.pending}
          error={secretError}
          confirm={() => void newPassword()}
          close={close}
        />
      ) : null}

      {secret?.kind === "password" ? (
        <PasswordPanel
          fresh={false}
          candidateName={detail.name}
          password={secret.value}
          onClose={() => setSecret(null)}
        />
      ) : null}
    </AssessmentsPage>
  );
}
