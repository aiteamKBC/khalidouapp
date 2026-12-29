import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Button, Skeleton } from "../kit/kit";
import { FIELD_NAMES } from "../model/auction-terms";
import { explain } from "../model/messages";
import { refusedField, type ErrorField, type FormErrors, type FormField } from "../model/task-form";
import { HouseError } from "../model/types";
import { focusFirstError } from "./form-parts";

/** A form that takes the task panel's place until it is saved or left. A pop-up that is one form has its title in
 *  its own head, so it gives none here. `keep` names the way out when "Cancel" could be read as the act itself. */
export function PanelForm({
  title,
  look,
  keep,
  submit,
  busyText,
  danger,
  error,
  attempt,
  onSubmit,
  back,
  children,
}: {
  title?: string;
  look?: string;
  keep?: string;
  submit?: string;
  busyText?: string;
  danger?: boolean;
  error?: string;
  attempt: number;
  onSubmit?: () => Promise<void>;
  /** Left out by a form that stays part of the page it is on. */ back?: () => void;
  children: ReactNode;
}) {
  const { t } = useText();
  const root = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (attempt) focusFirstError(root.current);
  }, [attempt]);
  const run = async (event: FormEvent) => {
    event.preventDefault();
    if (guard.current || !onSubmit) return;
    guard.current = true;
    setBusy(true);
    try {
      await onSubmit();
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };
  return (
    <form
      ref={root}
      className={look ? `panel-form ${look}` : "panel-form"}
      noValidate
      onSubmit={(event) => void run(event)}
      aria-busy={busy}
    >
      {title && (
        <h3 ref={heading} tabIndex={-1}>
          {title}
        </h3>
      )}
      {children}
      {error && (
        <p className="form-refused" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        {submit && (
          <Button kind={danger ? "danger" : "solid"} type="submit" aria-disabled={busy}>
            {busy ? busyText : submit}
          </Button>
        )}
        {back && (
          <Button kind="quiet" onClick={back}>
            {keep ?? (submit ? t("Cancel", "إلغاء") : t("Back to the task", "العودة إلى المهمة"))}
          </Button>
        )}
      </div>
    </form>
  );
}
export const PanelWaiting = () => {
  const { t } = useText();
  return (
    <div className="panel-wait">
      <p className="sr" role="status">
        {t("Loading the task", "جارٍ تحميل المهمة")}
      </p>
      {["92%", "70%"].map((width) => (
        <Skeleton key={width} style={{ width }} />
      ))}
      <Skeleton style={{ height: 62 }} />
      <Skeleton style={{ height: 42 }} />
      <Skeleton style={{ height: 120 }} />
    </div>
  );
};

/** Problems found here and refusals from the server, shown beside the field they are about. `asks` says
 *  which fields a form shows, when it shows only some: a refusal about another one is said in full instead. */
export function useRefusals(asks?: (field: ErrorField) => boolean) {
  const { t, l } = useText();
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<{ errors: FormErrors; general?: string; code?: string }>({
    errors: {},
  });
  return {
    attempt,
    refused,
    show: () => setAttempt((n) => n + 1),
    clear: () => setRefused({ errors: {} }),
    refuse: (error: unknown) => {
      const said = explain(error);
      const code = error instanceof HouseError ? error.code : undefined;
      const field = error instanceof HouseError ? refusedField(error.code, error.details) : null;
      const name = field && field in FIELD_NAMES ? l(FIELD_NAMES[field as FormField]) : null;
      if (field && (!asks || asks(field))) setRefused({ errors: { [field]: said }, code });
      else
        setRefused({
          errors: {},
          code,
          general:
            code === "FIELD_REQUIRED" && name
              ? t(
                  `This house requires “${name}” on a task. Cancel, add it to the task, then try again.`,
                  `حقل «${name}» إلزامي في هذه الدار. ألغِ هذه الخطوة وأضفه إلى المهمة ثم حاول مرة أخرى.`,
                )
              : l(said),
        });
      setAttempt((n) => n + 1);
    },
  };
}
