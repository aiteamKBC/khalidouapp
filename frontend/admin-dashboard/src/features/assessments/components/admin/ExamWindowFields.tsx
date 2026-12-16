// Spec 022: optional "Available from" / "Available until" for an exam, typed
// in the company's time zone (from GET /assessments/settings). The exam can be
// opened only inside the window; outside it the person sees when it opens or
// that it closed, and it is left off codes.
import { useState } from "react";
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
import type { ExamRequest } from "../../model/contracts";
import {
  isoToZonedInput,
  windowBody,
  windowStateText,
  windowSummary,
  type ExamWindow,
  type WindowInputs,
} from "../../model/own-device";
import { errorMessage } from "../../queries/admin-common";
import { useCompanyTimeZone, useSetRequestWindow } from "../../queries/own-device";
import "./own-device.css";

/** The two optional inputs; `problems` come from windowBody(). */
export function ExamWindowFields({
  value,
  onChange,
  timeZone,
  idPrefix,
  disabled = false,
}: {
  value: WindowInputs;
  onChange: (next: WindowInputs) => void;
  timeZone: string | null;
  idPrefix: string;
  disabled?: boolean;
}) {
  return (
    <fieldset className="grid gap-1.5" disabled={disabled}>
      <legend className="text-xs font-medium text-muted-foreground">
        When it can be taken (optional)
      </legend>
      <div className="asm-window-fields">
        <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${idPrefix}-from`}>
          Available from
          <Input
            id={`${idPrefix}-from`}
            type="datetime-local"
            value={value.from}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
            className="w-56"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${idPrefix}-until`}>
          Available until
          <Input
            id={`${idPrefix}-until`}
            type="datetime-local"
            value={value.until}
            onChange={(event) => onChange({ ...value, until: event.target.value })}
            className="w-56"
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Times are in the company time zone ({timeZone ?? "loading…"}). Leave both empty to keep it
        open until it is taken.
      </p>
    </fieldset>
  );
}

/** The window under a request row: "From 14 Jan 2027, 09:00 · Not open yet". */
export function RequestWindowLine({
  request,
  timeZone,
}: {
  request: ExamWindow;
  timeZone: string | null;
}) {
  const text = windowSummary(request, timeZone);
  if (!text) return null;
  const state = request.window_state;
  const full = state && state !== "open" ? `${text} (${windowStateText(state)})` : text;
  return (
    <span className="asm-window-line" data-state={state} title={full}>
      {full}
    </span>
  );
}

/** HR edits one request's window (PUT /assessments/exam-requests/{id}/availability). */
export function RequestWindowDialog({
  request,
  close,
}: {
  request: ExamRequest & ExamWindow;
  close: () => void;
}) {
  const timeZone = useCompanyTimeZone();
  const save = useSetRequestWindow();
  const [value, setValue] = useState<WindowInputs>(() => ({
    from: isoToZonedInput(request.available_from, timeZone),
    until: isoToZonedInput(request.available_until, timeZone),
  }));
  const { body, problems } = windowBody(value.from, value.until, timeZone);
  const submit = () =>
    save.mutate(
      { requestId: request.id, body },
      {
        onSuccess: () => {
          toast.success(`Saved when ${request.employee.name} can take ${request.exam.title}.`);
          close();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>When can {request.employee.name} take this exam?</DialogTitle>
          <DialogDescription>
            {request.exam.title}. Outside these times the exam can't be opened and is left off
            codes.
          </DialogDescription>
        </DialogHeader>
        <ExamWindowFields
          value={value}
          onChange={setValue}
          timeZone={timeZone}
          idPrefix="request-window"
        />
        {problems.length > 0 && (value.from || value.until) ? (
          <p role="alert" className="text-sm text-destructive">
            {problems[0]}
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(save.error, "Couldn't save the times.")}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={problems.length > 0} loading={save.isPending} onClick={submit}>
            Save times
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
