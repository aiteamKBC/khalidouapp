// Spec 022: optional "Available from" / "Available until" for an exam, typed
// in the company's time zone (from GET /assessments/settings). The exam can be
// opened only inside the window; outside it the person sees when it opens or
// that it closed, and it is left off codes.
import { useAdminText } from "@/i18n/admin-text";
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
  NO_WINDOW,
  usableZone,
  windowBody,
  windowInputsFor,
  windowStateText,
  windowSummary,
  type ExamWindow,
  type WindowInputs,
} from "../../model/own-device";
import { errorMessage } from "../../queries/admin-common";
import { useCompanyZone, useSetRequestWindow, type CompanyZone } from "../../queries/own-device";
import "./own-device.css";

/**
 * The two optional inputs; `problems` come from windowBody(). They stay
 * disabled until the company zone is known, so nothing is typed (or saved)
 * against a guessed zone.
 */
export function ExamWindowFields({
  value,
  onChange,
  zone,
  idPrefix,
  disabled = false,
}: {
  value: WindowInputs;
  onChange: (next: WindowInputs) => void;
  zone: CompanyZone;
  idPrefix: string;
  disabled?: boolean;
}) {
  const tx = useAdminText();
  const timeZone = usableZone(zone.timeZone);
  return (
    <fieldset className="grid gap-1.5" disabled={disabled || !timeZone} aria-busy={!timeZone}>
      <legend className="text-xs font-medium text-muted-foreground">
        {tx("When it can be taken (optional)")}
      </legend>
      <div className="asm-window-fields">
        <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${idPrefix}-from`}>
          {tx("Available from")}
          <Input
            id={`${idPrefix}-from`}
            type="datetime-local"
            value={value.from}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
            className="w-56"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${idPrefix}-until`}>
          {tx("Available until")}
          <Input
            id={`${idPrefix}-until`}
            type="datetime-local"
            value={value.until}
            onChange={(event) => onChange({ ...value, until: event.target.value })}
            className="w-56"
          />
        </label>
      </div>
      {timeZone ? (
        <p className="text-xs text-muted-foreground">
          {tx("Times are in the company time zone (")}
          {timeZone}
          {tx("). Leave both empty to keep it open until it is taken.")}
        </p>
      ) : zone.failed ? (
        <p role="alert" className="text-xs text-destructive">
          {tx("Couldn't load the company time zone, so times can't be set yet.")}{" "}
          <button type="button" className="font-medium underline" onClick={zone.retry}>
            {tx("Retry")}
          </button>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{tx("Loading the company time zone…")}</p>
      )}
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
  const tx = useAdminText();
  const zone = useCompanyZone();
  const timeZone = zone.timeZone;
  const save = useSetRequestWindow();
  // Filled from the saved window once the zone is known; edits take over after.
  const [edited, setValue] = useState<WindowInputs | null>(null);
  const value = edited ?? windowInputsFor(request, timeZone) ?? NO_WINDOW;
  const { body, problems } = windowBody(value.from, value.until, timeZone);
  const submit = () =>
    save.mutate(
      { requestId: request.id, body },
      {
        onSuccess: () => {
          toast.success(
            tx("Saved when {0} can take {1}.", request.employee.name, request.exam.title),
          );
          close();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tx("When can")} {request.employee.name} {tx("take this exam?")}
          </DialogTitle>
          <DialogDescription>
            {request.exam.title}
            {tx(". Outside these times the exam can't be opened and is left off codes.")}
          </DialogDescription>
        </DialogHeader>
        <ExamWindowFields value={value} onChange={setValue} zone={zone} idPrefix="request-window" />
        {problems.length > 0 && usableZone(timeZone) && (value.from || value.until) ? (
          <p role="alert" className="text-sm text-destructive">
            {problems[0]}
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(save.error, tx("Couldn't save the times."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button disabled={problems.length > 0} loading={save.isPending} onClick={submit}>
            {tx("Save times")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
