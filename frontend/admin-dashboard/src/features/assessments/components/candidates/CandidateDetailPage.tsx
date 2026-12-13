import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarPlus,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import type {
  CandidateCodeReveal,
  CandidateDetail,
  CandidateExam,
  CandidateOutcome,
} from "../../model/candidates";
import {
  EXAM_STATE_TEXT,
  candidateErrorText,
  canManageCandidates,
  daysLeft,
  examLine,
  hasResult,
  isOpen,
  openExamCount,
  outcomeText,
  passText,
  scoreValue,
  timeLeftText,
  visibleRow,
} from "../../model/candidate-view";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, errorStatus } from "../../queries/admin-common";
import {
  useCandidate,
  useCandidateActions,
  useIssuePassword,
  useRevealCandidateCode,
} from "../../queries/candidates";
import { AssessmentsPage, Badge, Empty, ErrorNote } from "../admin/AdminParts";
import { formatDay, formatWhen, useNow } from "../admin/admin-ui";
import {
  AddExamDialog,
  DeleteDialog,
  EditDetailsDialog,
  ExtendDialog,
  OutcomeDialog,
  RemoveExamDialog,
  ReplaceSecretDialog,
} from "./CandidateDialogs";
import { CodePanel, PasswordPanel } from "./OneTimeSecret";
import { dayText } from "./format";
import "./candidates.css";

type Open =
  | { kind: "edit" }
  | { kind: "add-exam" }
  | { kind: "remove-exam"; exam: CandidateExam }
  | { kind: "extend" }
  | { kind: "outcome"; outcome: CandidateOutcome }
  | { kind: "delete" }
  | { kind: "replace-password" }
  | { kind: "replace-code" }
  | null;

/** One-time values, held here only while their panel is open. */
type Secret =
  { kind: "password"; value: string } | { kind: "code"; reveal: CandidateCodeReveal } | null;

function BackLink() {
  return (
    <Button variant="outline" asChild>
      <Link to="/assessments/candidates">
        <ArrowLeft className="h-4 w-4" /> All candidates
      </Link>
    </Button>
  );
}

export function CandidateDetailPage({ candidateId }: { candidateId: string }) {
  const access = useAssessmentAccess().data;
  const hr = canManageCandidates(access);
  const query = useCandidate(candidateId);
  const detail = query.data ? visibleRow(query.data, hr) : undefined;

  if (query.isPending) {
    return (
      <AssessmentsPage title="Candidate" actions={<BackLink />}>
        <p role="status" className="py-6 text-sm text-muted-foreground">
          Loading the candidate…
        </p>
      </AssessmentsPage>
    );
  }
  if (!detail) {
    const missing = errorStatus(query.error) === 404 || errorStatus(query.error) === 403;
    return (
      <AssessmentsPage title="Candidate" actions={<BackLink />}>
        {missing ? (
          <Empty title="This candidate isn't available">
            {candidateErrorText(errorCode(query.error), undefined)}
          </Empty>
        ) : (
          <ErrorNote
            error={query.error}
            subject="the candidate"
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
  const actions = useCandidateActions(detail.id);
  const issuePassword = useIssuePassword(detail.id);
  const revealCode = useRevealCandidateCode(detail.id);
  const navigate = useNavigate();
  const now = useNow();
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
  const codeActive = Boolean(detail.code && Date.parse(detail.code.expires_at) > now);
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

  const showCode = async () => {
    setSecretError(null);
    try {
      const result = await revealCode.run();
      if (result) {
        setOpenState(null);
        setSecret({ kind: "code", reveal: result });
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
          ? "Interview testing. He signs in only at an exam device and never sees a score."
          : "Read-only. Candidate for one of your teams."
      }
      actions={<BackLink />}
    >
      {stale ? (
        <ErrorNote error={staleError} subject="the candidate" retry={refetch} stale />
      ) : null}

      <div className="cand-detail">
        <Card className="p-0">
          <div className="cand-section-head">
            <div>
              <h2>Exams and results</h2>
              <p className="text-xs text-muted-foreground">
                Scores are out of 10.{" "}
                {hr
                  ? "Open an exam\u2019s answers to see each question, the answer given and the correct answer."
                  : "Open an exam\u2019s answers to see each question and the answer given."}
              </p>
            </div>
            {hr && decidedOpen ? (
              <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "add-exam" })}>
                <Plus className="h-4 w-4" /> Add exam
              </Button>
            ) : null}
          </div>
          {detail.exams.length === 0 ? (
            <div className="p-4">
              <Empty title="No exams assigned">
                {hr && decidedOpen
                  ? "Add the exams he should take at the interview."
                  : "Nothing was assigned to him."}
              </Empty>
            </div>
          ) : (
            <div>
              {detail.exams.map((exam) => (
                <ExamResult
                  key={exam.request_id}
                  exam={exam}
                  canRemove={hr && decidedOpen && exam.can_remove}
                  remove={() => setOpen({ kind: "remove-exam", exam })}
                />
              ))}
            </div>
          )}
        </Card>

        <div className="cand-rail">
          <Card className="p-0">
            <div className="cand-section-head">
              <h2>Details</h2>
              {hr && decidedOpen ? (
                <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "edit" })}>
                  <Pencil className="h-4 w-4" /> Edit
                </Button>
              ) : null}
            </div>
            <dl className="cand-facts">
              <dt>Position</dt>
              <dd>{detail.position}</dd>
              <dt>Team applied to</dt>
              <dd>{detail.applied_team?.name ?? "None"}</dd>
              <dt>Interview</dt>
              <dd>{dayText(detail.interview_date)}</dd>
              {hr ? (
                <>
                  <dt>Email</dt>
                  <dd>{detail.email ?? "—"}</dd>
                  <dt>Phone</dt>
                  <dd>{detail.phone || "—"}</dd>
                  <dt>Candidate no.</dt>
                  <dd>{detail.employee_code ?? "—"}</dd>
                </>
              ) : null}
              <dt>Outcome</dt>
              <dd>
                <Badge status={outcome.tone} label={outcome.label} />
                {detail.outcome_at ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {formatDay(detail.outcome_at)}
                  </span>
                ) : null}
              </dd>
            </dl>
          </Card>

          {hr && decidedOpen ? (
            <Card className="p-0">
              <div className="cand-section-head">
                <h2>Sign-in at the exam device</h2>
              </div>
              <div className="cand-rail-body">
                <p>
                  {signInOpen
                    ? `Open until ${formatDay(detail.account_expires_at)} (${days.label} left).`
                    : `Closed since ${formatDay(detail.account_expires_at)}. Extend it to let him sign in again.`}
                </p>
                <p className="cand-quiet">
                  {detail.password_issued_at
                    ? `Temporary password created ${formatWhen(detail.password_issued_at)}.`
                    : "No temporary password yet."}
                </p>
                <p className="cand-quiet">
                  {codeActive && detail.code
                    ? `Candidate code valid until ${formatWhen(detail.code.expires_at)} (${timeLeftText(detail.code.expires_at, now).toLowerCase()}).`
                    : untaken > 0
                      ? `No valid code. Reveal one when he is at the exam device; it opens his ${untaken === 1 ? "exam" : `${untaken} exams`}.`
                      : "No valid code. Every assigned exam is taken."}
                </p>
                {secretError && open === null ? (
                  <p role="alert" className="text-sm text-destructive">
                    {secretError}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    loading={revealCode.pending && open === null}
                    disabled={!signInOpen || untaken === 0}
                    onClick={() =>
                      codeActive ? setOpen({ kind: "replace-code" }) : void showCode()
                    }
                  >
                    <KeyRound className="h-4 w-4" /> {codeActive ? "New code" : "Reveal code"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOpen({ kind: "replace-password" })}
                  >
                    <RefreshCw className="h-4 w-4" /> New temporary password
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "extend" })}>
                    <CalendarPlus className="h-4 w-4" /> Extend
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}

          {hr ? (
            <Card className="p-0">
              <div className="cand-section-head">
                <h2>Decision</h2>
              </div>
              <div className="cand-rail-body">
                {decidedOpen ? (
                  <>
                    <p className="cand-quiet">
                      Record the outcome after the interview. Hiring makes him an employee; not
                      hired closes his sign-in.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => setOpen({ kind: "outcome", outcome: "hired" })}
                      >
                        <UserCheck className="h-4 w-4" /> Mark hired
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setOpen({ kind: "outcome", outcome: "not_hired" })}
                      >
                        <UserX className="h-4 w-4" /> Mark not hired
                      </Button>
                    </div>
                  </>
                ) : detail.outcome === "hired" ? (
                  <p>
                    Hired {formatDay(detail.outcome_at)}. He is an employee now; manage him from
                    People.
                  </p>
                ) : (
                  <p>
                    Not hired {formatDay(detail.outcome_at)}.{" "}
                    {detail.delete_after
                      ? `His details are deleted automatically on ${formatDay(detail.delete_after)}.`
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
                      <Trash2 className="h-4 w-4" /> Delete candidate now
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
      {hr && open?.kind === "replace-password" ? (
        <ReplaceSecretDialog
          title={`New temporary password for ${detail.name}?`}
          description={
            detail.password_issued_at
              ? "The password he has now stops working at once. You'll see the new one once."
              : "You'll see it once. Give it to him at the interview."
          }
          confirmLabel="Create password"
          busy={issuePassword.pending}
          error={secretError}
          confirm={() => void newPassword()}
          close={close}
        />
      ) : null}
      {hr && open?.kind === "replace-code" ? (
        <ReplaceSecretDialog
          title="Replace the valid code?"
          description={`${detail.name} already has a code that works until ${formatWhen(detail.code?.expires_at)}. A new code cancels it straight away.`}
          confirmLabel="Create a new code"
          busy={revealCode.pending}
          error={secretError}
          confirm={() => void showCode()}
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
      {secret?.kind === "code" ? (
        <CodePanel
          candidateName={secret.reveal.candidate_name || detail.name}
          code={secret.reveal.code}
          expiresAt={secret.reveal.expires_at}
          onClose={() => setSecret(null)}
        />
      ) : null}
    </AssessmentsPage>
  );
}

function ExamResult({
  exam,
  canRemove,
  remove,
}: {
  exam: CandidateExam;
  canRemove: boolean;
  remove: () => void;
}) {
  const state = EXAM_STATE_TEXT[exam.state];
  const pass = passText(exam.passed);
  const result = hasResult(exam);
  return (
    <div className="cand-exam">
      <div>
        <h3>{examLine(exam)}</h3>
        <p className="cand-exam-meta">
          {[
            exam.subject,
            exam.time_limit_minutes ? `${exam.time_limit_minutes} min` : null,
            exam.submitted_at ? `submitted ${formatWhen(exam.submitted_at)}` : null,
          ]
            .filter(Boolean)
            .join(", ") || "No subject"}
        </p>
        <div className="mt-2">
          <Badge status={state.tone} label={state.label} />
        </div>
      </div>
      <div className="cand-score">
        {result ? (
          <>
            <span className="cand-score-value">
              {scoreValue(exam.score_total)}
              <small> / 10</small>
            </span>
            {pass ? (
              <span className="cand-pass" data-tone={pass.tone}>
                {pass.label}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            {exam.state === "awaiting_marking" ? "Waiting for marking" : "No result yet"}
          </span>
        )}
      </div>
      {result && exam.sections.length > 0 ? (
        <ul className="cand-sections" aria-label="Section scores">
          {exam.sections.map((section) => (
            <li key={section.name}>
              <span className="cand-section-line">
                <span>{section.name}</span>
                <b>{section.score}</b>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {exam.attempt_id && (exam.state === "released" || exam.state === "awaiting_marking") ? (
        <div className="cand-exam-actions">
          <Button asChild size="sm" variant="outline">
            <Link
              to="/assessments/results/answers/$attemptId"
              params={{ attemptId: exam.attempt_id }}
            >
              <FileText className="h-4 w-4" /> View answers
            </Link>
          </Button>
        </div>
      ) : null}
      {canRemove ? (
        <div className="cand-exam-actions">
          <Button size="sm" variant="ghost" onClick={remove}>
            <Trash2 className="h-4 w-4" /> Remove exam
          </Button>
        </div>
      ) : null}
    </div>
  );
}
