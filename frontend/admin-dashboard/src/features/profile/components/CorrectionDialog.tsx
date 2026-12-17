// "Request a correction": which detail is wrong, what it should be, an optional comment.
import { useId, useRef, useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ProfileStrings } from "../i18n";
import {
  CORRECTION_FIELDS,
  checkCorrection,
  type CorrectionCreate,
  type CorrectionField,
} from "../model/profile";

export function CorrectionDialog({
  t,
  open,
  busy,
  failed,
  onClose,
  onSend,
}: {
  t: ProfileStrings;
  open: boolean;
  busy: boolean;
  failed: boolean;
  onClose: () => void;
  onSend: (body: CorrectionCreate) => void;
}) {
  const id = useId();
  const [field, setField] = useState<CorrectionField | "">("");
  const [value, setValue] = useState("");
  const [comment, setComment] = useState("");
  const [tried, setTried] = useState(false);
  const fieldRef = useRef<HTMLSelectElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const check = checkCorrection(value, comment);
  const fieldMissing = field === "";
  const valueError = tried
    ? check.valueMissing
      ? t.dialog.valueMissing
      : check.valueTooLong
        ? t.dialog.valueTooLong
        : null
    : check.valueTooLong
      ? t.dialog.valueTooLong
      : null;
  const commentError = check.commentTooLong ? t.dialog.commentTooLong : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    // Focus the first thing to fix; its error is read with it (aria-describedby).
    if (fieldMissing) return fieldRef.current?.focus();
    if (check.valueMissing || check.valueTooLong) return valueRef.current?.focus();
    if (check.commentTooLong) return commentRef.current?.focus();
    if (busy) return;
    onSend({ field, requested_value: value.trim(), comment: comment.trim() || null });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="pf sm:max-w-lg" dir={t.dir} lang={t.lang}>
        <DialogHeader>
          <DialogTitle>{t.dialog.title}</DialogTitle>
          <DialogDescription>{t.dialog.description}</DialogDescription>
        </DialogHeader>
        <form className="pf-form" onSubmit={submit} noValidate>
          <div className="pf-field">
            <label htmlFor={`${id}-field`}>{t.dialog.field}</label>
            <select
              ref={fieldRef}
              id={`${id}-field`}
              className="pf-input"
              value={field}
              required
              aria-invalid={tried && fieldMissing}
              aria-describedby={tried && fieldMissing ? `${id}-field-error` : undefined}
              onChange={(event) => setField(event.target.value as CorrectionField | "")}
            >
              <option value="">{t.dialog.choose}</option>
              {CORRECTION_FIELDS.map((key) => (
                <option key={key} value={key}>
                  {t.fields[key]}
                </option>
              ))}
            </select>
            {tried && fieldMissing ? (
              <p id={`${id}-field-error`} className="pf-error">
                {t.dialog.choose}
              </p>
            ) : null}
          </div>
          <div className="pf-field">
            <label htmlFor={`${id}-value`}>{t.dialog.value}</label>
            <input
              ref={valueRef}
              id={`${id}-value`}
              className="pf-input"
              dir="auto"
              value={value}
              maxLength={600}
              required
              aria-invalid={Boolean(valueError)}
              aria-describedby={`${id}-value-hint${valueError ? ` ${id}-value-error` : ""}`}
              onChange={(event) => setValue(event.target.value)}
            />
            <p id={`${id}-value-hint`} className="pf-hint m-0">
              {t.dialog.valueHint}
            </p>
            {valueError ? (
              <p id={`${id}-value-error`} className="pf-error">
                {valueError}
              </p>
            ) : null}
          </div>
          <div className="pf-field">
            <label htmlFor={`${id}-comment`}>{t.dialog.comment}</label>
            <textarea
              ref={commentRef}
              id={`${id}-comment`}
              className="pf-textarea"
              style={{ minHeight: 88 }}
              dir="auto"
              value={comment}
              aria-invalid={Boolean(commentError)}
              aria-describedby={commentError ? `${id}-comment-error` : undefined}
              onChange={(event) => setComment(event.target.value)}
            />
            {commentError ? (
              <p id={`${id}-comment-error`} className="pf-error">
                {commentError}
              </p>
            ) : null}
          </div>
          {failed ? (
            <p role="alert" className="pf-error">
              {t.errors.save}
            </p>
          ) : null}
          <div className="pf-form-actions">
            <button type="button" className="pf-btn" onClick={onClose}>
              {t.dialog.cancel}
            </button>
            <button type="submit" className="pf-btn" data-primary="true" disabled={busy}>
              {busy ? t.dialog.sending : t.dialog.send}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
