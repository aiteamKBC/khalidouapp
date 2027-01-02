// Spec 021: HR's "No forced submit for this attempt" on a person's exam that
// has not started: on the exam request before the person opens it, on the
// attempt once opened (the server copies the request's choice onto the
// attempt at open and keeps both in step). The exits are still counted and shown; only the automatic
// submit is switched off. Setting needs a reason (3 to 500 characters, kept
// sealed and in the audit log); removing asks first, naming the exam.
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { ShieldOff } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type { PersonAssessmentRow } from "../../model/admin-types";
import { EXEMPTION_REASON_MAX, canExempt, exemptionReasonProblem } from "../../model/exit-rule";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useExitExemption } from "../../queries/admin-exams";

const failureText = (error: unknown, fallback: string) =>
  errorCode(error) === "EXAM_ATTEMPT_STARTED"
    ? "The person has already started this exam, so the rule can no longer change. Refresh to see the attempt."
    : errorCode(error) === "FORBIDDEN" || errorCode(error) === "ASSESSMENT_FORBIDDEN"
      ? "Only HR can change this rule."
      : errorMessage(error, fallback);

/** What the control names: the attempt or exam request, its person and exam. */
export type ExemptionTarget = {
  /** The opened, not started attempt; when absent the exam request is used. */
  attemptId?: string | null;
  requestId?: string | null;
  person: string;
  /** Exam code or title. */
  exam: string;
  exempt: boolean;
};

/** Row action for HR; renders nothing when the attempt can't take an exemption. */
export function ExitExemptionAction({ row }: { row: PersonAssessmentRow }) {
  if (!canExempt(row)) return null;
  return (
    <ExitExemptionControl
      target={{
        attemptId: row.attempt_id,
        requestId: row.request_id,
        person: row.person.name,
        exam: row.instrument.code,
        exempt: Boolean(row.exit_exempt),
      }}
    />
  );
}

/** "No forced submit for this attempt", or its state with "Remove". */
export function ExitExemptionControl({ target }: { target: ExemptionTarget }) {
  const tx = useAdminText();
  const [open, setOpen] = useState<"set" | "remove" | null>(null);
  const what = `${target.person}, ${target.exam}`;
  return (
    <>
      {target.exempt ? (
        <span className="inline-flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 font-medium">
            <ShieldOff className="h-4 w-4" aria-hidden="true" />
            {tx("No forced submit for this attempt")}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setOpen("remove")}>
            {tx("Remove")}
            <span className="sr-only">
              {" "}
              {tx("no forced submit for")} {what}
            </span>
          </Button>
        </span>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setOpen("set")}>
          <ShieldOff className="h-4 w-4" aria-hidden="true" />{" "}
          {tx("No forced submit for this attempt")}
          <span className="sr-only">: {what}</span>
        </Button>
      )}
      {open === "set" ? <SetDialog target={target} close={() => setOpen(null)} /> : null}
      {open === "remove" ? <RemoveDialog target={target} close={() => setOpen(null)} /> : null}
    </>
  );
}

function SetDialog({ target, close }: { target: ExemptionTarget; close: () => void }) {
  const tx = useAdminText();
  const save = useExitExemption();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const problem = exemptionReasonProblem(reason);
  const shownProblem = touched ? problem : null;
  const submit = () => {
    setTouched(true);
    if (problem) return;
    save.mutate(
      { ref: target, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(tx("{0} won't be submitted automatically on this attempt.", target.person));
          close();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tx("No forced submit for")} {target.person}, {target.exam}?
          </DialogTitle>
          <DialogDescription>
            {tx(
              "Leaving the exam page will not submit this attempt. Every exit is still counted and shown on the answer sheet. Use this only with a reason, for example a medical need.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-1 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor="asm-exempt-reason" className="font-medium">
            {tx("Reason (sealed; kept in the audit log)")}
          </label>
          <Textarea
            id="asm-exempt-reason"
            value={reason}
            maxLength={EXEMPTION_REASON_MAX}
            rows={3}
            required
            aria-invalid={shownProblem ? true : undefined}
            aria-describedby={shownProblem ? "asm-exempt-reason-error" : undefined}
            onBlur={() => setTouched(reason.length > 0)}
            onChange={(event) => setReason(event.target.value)}
          />
          {shownProblem ? (
            <p id="asm-exempt-reason-error" className="text-destructive">
              {shownProblem}
            </p>
          ) : null}
          {save.isError ? (
            <p role="alert" className="text-destructive">
              {failureText(save.error, tx("Couldn't save. Check the connection and try again."))}
            </p>
          ) : null}
          <DialogFooter className="mt-3">
            <Button type="button" variant="outline" onClick={close}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" loading={save.isPending} disabled={save.isPending}>
              {tx("Turn off forced submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ target, close }: { target: ExemptionTarget; close: () => void }) {
  const tx = useAdminText();
  const remove = useExitExemption();
  const submit = () =>
    remove.mutate(
      { ref: target, reason: null },
      {
        onSuccess: () => {
          toast.success(tx("The exit rule applies to {0} again.", target.person));
          close();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tx("Apply the exit rule to")} {target.person}, {target.exam} {tx("again?")}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "When this exam starts, leaving the exam page too many times submits it automatically, like everyone else's.",
            )}
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {failureText(remove.error, tx("Couldn't save. Check the connection and try again."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close} autoFocus>
            {tx("Cancel")}
          </Button>
          <Button loading={remove.isPending} disabled={remove.isPending} onClick={submit}>
            {tx("Apply the rule again")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
