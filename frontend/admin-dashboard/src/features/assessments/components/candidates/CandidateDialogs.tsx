import { useAdminText } from "@/i18n/admin-text";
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
  const tx = useAdminText();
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
        toast.success(tx("Details saved."));
        close();
      },
    });
  };
  return (
    <Shell
      wide
      title={tx("Edit {0}", detail.name)}
      description={tx("The team applied to decides which leader sees his results.")}
      close={close}
      busy={actions.update.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.update.isPending}>
            {tx("Cancel")}
          </Button>
          <Button loading={actions.update.isPending} onClick={save}>
            {tx("Save details")}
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
  const tx = useAdminText();
  const [selected, setSelected] = useState<string[]>([]);
  const [requestKey] = useState(newRequestKey);
  // Exams he already has (except cancelled ones, which the server drops) stay out of the list.
  const assigned = detail.exams.map((exam) => exam.instrument_id);
  const save = () =>
    actions.addExams.mutate(
      { instrument_ids: selected, revision: detail.revision ?? 0, request_key: requestKey },
      {
        onSuccess: () => {
          toast.success(
            selected.length === 1 ? tx("Exam added.") : tx("{0} exams added.", selected.length),
          );
          close();
        },
      },
    );
  return (
    <Shell
      wide
      title={tx("Add exams for {0}", detail.name)}
      description={tx(
        "Any published exam from the bank. No request or leader step, and no level order.",
      )}
      close={close}
      busy={actions.addExams.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.addExams.isPending}>
            {tx("Cancel")}
          </Button>
          <Button
            loading={actions.addExams.isPending}
            disabled={selected.length === 0}
            onClick={save}
          >
            {selected.length > 1 ? tx("Add {0} exams", selected.length) : tx("Add exam")}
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
  const tx = useAdminText();
  const remove = () =>
    actions.removeExam.mutate(
      { requestId: exam.request_id, revision: detail.revision ?? 0 },
      {
        onSuccess: () => {
          toast.success(tx("Exam removed."));
          close();
        },
      },
    );
  return (
    <Shell
      title={tx("Remove this exam?")}
      description={tx(
        "{0} comes off {1}'s list. You can add it again later.",
        examLine(exam),
        detail.name,
      )}
      close={close}
      busy={actions.removeExam.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.removeExam.isPending}>
            {tx("Keep it")}
          </Button>
          <Button variant="destructive" loading={actions.removeExam.isPending} onClick={remove}>
            {tx("Remove exam")}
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
  const tx = useAdminText();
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
          toast.success(tx("Sign-in now ends {0}.", formatDay(next.account_expires_at)));
          close();
        },
      },
    );
  };
  return (
    <Shell
      title={tx("Extend {0}'s sign-in", detail.name)}
      description={tx(
        "It ends {0}. The extra days are added to that date, or to today if it has passed.",
        tx.time(formatDay(detail.account_expires_at)),
      )}
      close={close}
      busy={actions.extend.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.extend.isPending}>
            {tx("Cancel")}
          </Button>
          <Button loading={actions.extend.isPending} onClick={save}>
            {tx("Extend sign-in")}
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
          label={tx("Days to add")}
          htmlFor="extend-days"
          error={tried ? problem : null}
          hint={tx("{0} to {1} days.", EXTEND_MIN_DAYS, EXTEND_MAX_DAYS)}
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
  const tx = useAdminText();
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
                ? tx("{0} is hired. The invitation email is on its way.", detail.name)
                : tx(
                    "{0} is hired, but the invitation email didn't send. Resend it from People.",
                    detail.name,
                  ),
            );
          } else {
            toast.success(tx("{0} is marked not hired. He can no longer sign in.", detail.name));
          }
          close();
        },
      },
    );
  return (
    <Shell
      title={hired ? tx("Hire {0}?", detail.name) : tx("Mark {0} not hired?", detail.name)}
      description={tx("This can't be undone from here.")}
      close={close}
      busy={actions.outcome.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.outcome.isPending}>
            {tx("Cancel")}
          </Button>
          <Button
            variant={hired ? "default" : "destructive"}
            loading={actions.outcome.isPending}
            onClick={save}
          >
            {hired ? tx("Hire") : tx("Mark not hired")}
          </Button>
        </>
      }
    >
      <ul className="cand-consequences">
        {hired ? (
          <>
            <li>
              {tx(
                "He becomes an employee and gets the usual invitation email to set his password.",
              )}
            </li>
            <li>
              {team
                ? tx("He joins {0}, the team he applied to.", team)
                : tx("He applied to no team, so add him to one from People afterwards.")}
            </li>
            <li>{tx("His temporary password stops working.")}</li>
            <li>{tx("His exam results stay on his record.")}</li>
          </>
        ) : (
          <>
            <li>{tx("His sign-in at the exam link stops now.")}</li>
            <li>
              {tx(
                "His details, answers and results are deleted automatically six months from today.",
              )}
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
  const tx = useAdminText();
  const [typed, setTyped] = useState("");
  const ok = deleteConfirmed(typed, detail.name);
  const remove = () =>
    actions.remove.mutate(detail.name, {
      onSuccess: () => {
        toast.success(tx("{0} is deleted.", detail.name));
        deleted();
      },
    });
  return (
    <Shell
      title={tx("Delete {0}?", detail.name)}
      description={tx(
        "His details, exam answers and results are erased now. This can't be undone.",
      )}
      close={close}
      busy={actions.remove.isPending}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={actions.remove.isPending}>
            {tx("Keep him")}
          </Button>
          <Button
            variant="destructive"
            disabled={!ok}
            loading={actions.remove.isPending}
            onClick={remove}
          >
            {tx("Delete candidate")}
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
        <Field label={tx("Type {0} to confirm", detail.name)} htmlFor="delete-confirm">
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
  const tx = useAdminText();
  return (
    <Shell
      title={tx("Reset {0}'s password?", name)}
      description={tx(
        "You'll see the new password once. Give it to him in person; it is never emailed.",
      )}
      close={close}
      busy={busy}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            {tx("Cancel")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={confirm}>
            {tx("Reset password")}
          </Button>
        </>
      }
    >
      <ul className="cand-consequences">
        {hasPassword ? <li>{tx("The password he has now stops working at once.")}</li> : null}
        <li>{tx("If he is signed in to take an exam, that session ends now.")}</li>
        <li>
          {tx(
            "An exam he already started keeps its saved answers and its deadline. He signs in again with the new password to finish it.",
          )}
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
