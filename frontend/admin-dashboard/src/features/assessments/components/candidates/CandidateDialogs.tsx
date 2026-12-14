import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import type { CandidateDetail, CandidateExam, CandidateOutcome } from "../../model/candidates";
import {
  EXTEND_MAX_DAYS,
  EXTEND_MIN_DAYS,
  candidateErrorText,
  deleteConfirmed,
  examLine,
  extendProblem,
  formFromDetail,
  formProblems,
  hasProblems,
  patchBody,
  type CandidateForm,
} from "../../model/candidate-view";
import { errorCode, newRequestKey } from "../../queries/admin-common";
import type { useCandidateActions } from "../../queries/candidates";
import { Field } from "../admin/AdminParts";
import { formatDay } from "../admin/admin-ui";
import { CandidateFields, ExamPicker } from "./CandidateForm";

// HR-only dialogs on the candidate page. Each sends the revision it was opened
// against; a 409 reloads the candidate (see queries/candidates.ts) and the
// dialog explains calmly so HR can check and try again.

type Actions = ReturnType<typeof useCandidateActions>;

const failureText = (error: unknown) =>
  error
    ? candidateErrorText(errorCode(error), error instanceof Error ? error.message : undefined)
    : null;

function Failure({ error }: { error: unknown }) {
  const text = failureText(error);
  return text ? (
    <p role="alert" className="text-sm text-destructive">
      {text}
    </p>
  ) : null;
}

function Shell({
  title,
  description,
  close,
  busy,
  children,
  footer,
  wide = false,
}: {
  title: string;
  description?: ReactNode;
  close: () => void;
  busy: boolean;
  children?: ReactNode;
  footer: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog open onOpenChange={(open) => (!open && !busy ? close() : undefined)}>
      <DialogContent className={wide ? "max-h-[92dvh] max-w-2xl overflow-y-auto" : "max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EditDetailsDialog({
  detail,
  actions,
  close,
}: {
  detail: CandidateDetail;
  actions: Actions;
  close: () => void;
}) {
  const [form, setForm] = useState<CandidateForm>(() => formFromDetail(detail));
  const [tried, setTried] = useState(false);
  const problems = formProblems(form);
  const save = () => {
    setTried(true);
    if (hasProblems(problems)) return;
    const body = patchBody(form, detail);
    if (!body) return close();
    actions.update.mutate(body, {
      onSuccess: () => {
        toast.success("Details saved.");
        close();
      },
    });
  };
  return (
    <Shell
      wide
      title={`Edit ${detail.name}`}
      description="The team applied to decides which leader sees his results."
      close={close}
      busy={actions.update.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.update.isPending}>
            Cancel
          </Button>
          <Button loading={actions.update.isPending} onClick={save}>
            Save details
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <CandidateFields
          form={form}
          set={(patch) => setForm((current) => ({ ...current, ...patch }))}
          problems={tried ? problems : null}
          idPrefix="edit-candidate"
        />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      <Failure error={actions.update.error} />
    </Shell>
  );
}

export function AddExamDialog({
  detail,
  actions,
  close,
}: {
  detail: CandidateDetail;
  actions: Actions;
  close: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [requestKey] = useState(newRequestKey);
  // Exams he already has (except cancelled ones, which the server drops) stay out of the list.
  const assigned = detail.exams.map((exam) => exam.instrument_id);
  const save = () =>
    actions.addExams.mutate(
      { instrument_ids: selected, revision: detail.revision ?? 0, request_key: requestKey },
      {
        onSuccess: () => {
          toast.success(selected.length === 1 ? "Exam added." : `${selected.length} exams added.`);
          close();
        },
      },
    );
  return (
    <Shell
      wide
      title={`Add exams for ${detail.name}`}
      description="Any published exam from the bank. No request or leader step, and no level order."
      close={close}
      busy={actions.addExams.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.addExams.isPending}>
            Cancel
          </Button>
          <Button
            loading={actions.addExams.isPending}
            disabled={selected.length === 0}
            onClick={save}
          >
            {selected.length > 1 ? `Add ${selected.length} exams` : "Add exam"}
          </Button>
        </>
      }
    >
      <ExamPicker
        selected={selected}
        onChange={setSelected}
        exclude={assigned}
        idPrefix="add-exam"
      />
      <Failure error={actions.addExams.error} />
    </Shell>
  );
}

export function RemoveExamDialog({
  detail,
  exam,
  actions,
  close,
}: {
  detail: CandidateDetail;
  exam: CandidateExam;
  actions: Actions;
  close: () => void;
}) {
  const remove = () =>
    actions.removeExam.mutate(
      { requestId: exam.request_id, revision: detail.revision ?? 0 },
      {
        onSuccess: () => {
          toast.success("Exam removed.");
          close();
        },
      },
    );
  return (
    <Shell
      title="Remove this exam?"
      description={`${examLine(exam)} comes off ${detail.name}'s list. You can add it again later.`}
      close={close}
      busy={actions.removeExam.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.removeExam.isPending}>
            Keep it
          </Button>
          <Button variant="destructive" loading={actions.removeExam.isPending} onClick={remove}>
            Remove exam
          </Button>
        </>
      }
    >
      <Failure error={actions.removeExam.error} />
    </Shell>
  );
}

export function ExtendDialog({
  detail,
  actions,
  close,
}: {
  detail: CandidateDetail;
  actions: Actions;
  close: () => void;
}) {
  const [days, setDays] = useState("7");
  const [tried, setTried] = useState(false);
  const problem = extendProblem(days);
  const save = () => {
    setTried(true);
    if (problem) return;
    actions.extend.mutate(
      { days: Number(days.trim()), revision: detail.revision ?? 0 },
      {
        onSuccess: (next) => {
          toast.success(`Sign-in now ends ${formatDay(next.account_expires_at)}.`);
          close();
        },
      },
    );
  };
  return (
    <Shell
      title={`Extend ${detail.name}'s sign-in`}
      description={`It ends ${formatDay(detail.account_expires_at)}. The extra days are added to that date, or to today if it has passed.`}
      close={close}
      busy={actions.extend.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.extend.isPending}>
            Cancel
          </Button>
          <Button loading={actions.extend.isPending} onClick={save}>
            Extend sign-in
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field
          label="Days to add"
          htmlFor="extend-days"
          error={tried ? problem : null}
          hint={`${EXTEND_MIN_DAYS} to ${EXTEND_MAX_DAYS} days.`}
        >
          <Input
            id="extend-days"
            inputMode="numeric"
            className="w-28"
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
        </Field>
      </form>
      <Failure error={actions.extend.error} />
    </Shell>
  );
}

export function OutcomeDialog({
  detail,
  outcome,
  actions,
  close,
}: {
  detail: CandidateDetail;
  outcome: CandidateOutcome;
  actions: Actions;
  close: () => void;
}) {
  const hired = outcome === "hired";
  const team = detail.applied_team?.name;
  const save = () =>
    actions.outcome.mutate(
      { outcome, revision: detail.revision ?? 0 },
      {
        onSuccess: (result) => {
          if (hired) {
            const sent = "invitation_sent" in result ? result.invitation_sent : false;
            toast.success(
              sent
                ? `${detail.name} is hired. The invitation email is on its way.`
                : `${detail.name} is hired, but the invitation email didn't send. Resend it from People.`,
            );
          } else {
            toast.success(`${detail.name} is marked not hired. He can no longer sign in.`);
          }
          close();
        },
      },
    );
  return (
    <Shell
      title={hired ? `Hire ${detail.name}?` : `Mark ${detail.name} not hired?`}
      description="This can't be undone from here."
      close={close}
      busy={actions.outcome.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.outcome.isPending}>
            Cancel
          </Button>
          <Button
            variant={hired ? "default" : "destructive"}
            loading={actions.outcome.isPending}
            onClick={save}
          >
            {hired ? "Hire" : "Mark not hired"}
          </Button>
        </>
      }
    >
      <ul className="cand-consequences">
        {hired ? (
          <>
            <li>He becomes an employee and gets the usual invitation email to set his password.</li>
            <li>
              {team
                ? `He joins ${team}, the team he applied to.`
                : "He applied to no team, so add him to one from People afterwards."}
            </li>
            <li>His temporary password stops working.</li>
            <li>His exam results stay on his record.</li>
          </>
        ) : (
          <>
            <li>His sign-in at the exam link stops now.</li>
            <li>
              His details, answers and results are deleted automatically six months from today.
            </li>
          </>
        )}
      </ul>
      <Failure error={actions.outcome.error} />
    </Shell>
  );
}

export function DeleteDialog({
  detail,
  actions,
  close,
  deleted,
}: {
  detail: CandidateDetail;
  actions: Actions;
  close: () => void;
  deleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const ok = deleteConfirmed(typed, detail.name);
  const remove = () =>
    actions.remove.mutate(detail.name, {
      onSuccess: () => {
        toast.success(`${detail.name} is deleted.`);
        deleted();
      },
    });
  return (
    <Shell
      title={`Delete ${detail.name}?`}
      description="His details, exam answers and results are erased now. This can't be undone."
      close={close}
      busy={actions.remove.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.remove.isPending}>
            Keep him
          </Button>
          <Button
            variant="destructive"
            disabled={!ok}
            loading={actions.remove.isPending}
            onClick={remove}
          >
            Delete candidate
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (ok) remove();
        }}
      >
        <Field label={`Type ${detail.name} to confirm`} htmlFor="delete-confirm">
          <Input
            id="delete-confirm"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
      </form>
      <Failure error={actions.remove.error} />
    </Shell>
  );
}

/**
 * Confirm "Reset password" (spec 015): the old password stops working at once
 * and any open exam session of the candidate ends. The new one is shown once.
 */
export function ResetPasswordDialog({
  name,
  hasPassword,
  busy,
  error,
  confirm,
  close,
}: {
  name: string;
  hasPassword: boolean;
  busy: boolean;
  error: string | null;
  confirm: () => void;
  close: () => void;
}) {
  return (
    <Shell
      title={`Reset ${name}'s password?`}
      description="You'll see the new password once. Give it to him in person; it is never emailed."
      close={close}
      busy={busy}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" loading={busy} onClick={confirm}>
            Reset password
          </Button>
        </>
      }
    >
      <ul className="cand-consequences">
        {hasPassword ? <li>The password he has now stops working at once.</li> : null}
        <li>If he is signed in to take an exam, that session ends now.</li>
        <li>
          An exam he already started keeps its saved answers and its deadline. He signs in again
          with the new password to finish it.
        </li>
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </Shell>
  );
}
