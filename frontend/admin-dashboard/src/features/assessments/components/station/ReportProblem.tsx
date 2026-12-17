// Spec 021 part 3: "Report a problem" on the exam page, the exam list and the
// questionnaire player. A native <dialog> inside the page: opening it never
// blurs the window, so the exit tracker does not count it, and nothing here
// touches the timer or the answers. The report carries the question number,
// language, browser, screen size, online state and the page's last 20 errors.
//
// On the exam page and list (`sendErrors`), each window error, unhandled
// rejection or failed request also goes to the server as a `client_error`
// (at most 20 a minute, as the server allows).
import { useEffect, useId, useRef, useState } from "react";
import { problemAr } from "../../i18n/problem-ar";
import { problemEn } from "../../i18n/problem-en";
import type { ClientError } from "../../model/clientErrors";
import { captureWindowErrors, clientErrors, sendLimiter } from "../../model/clientErrors";
import { PROBLEM_TYPES, type ProblemType, type ProblemWhere } from "../../model/logs";
import { PROBLEM_MESSAGE_MAX, problemBody, type ProblemBody } from "../../model/problemReport";
import "./report-problem.css";

type Props = {
  where: ProblemWhere;
  language: string | null | undefined;
  attemptId?: string | null;
  questionNumber?: number | null;
  send: (body: ProblemBody) => Promise<unknown>;
  /** Exam page and list: forward page errors to the server as they happen. */
  sendErrors?: (entry: ClientError) => Promise<unknown>;
  className?: string;
};

/** Announce the character count only this close to the limit. */
const COUNT_ANNOUNCE_WITHIN = 100;

const errorCode = (error: unknown) =>
  error && typeof error === "object" && "status" in error
    ? (error as { status?: number }).status
    : undefined;

/** Window errors into the shared log, and (optionally) on to the server. */
function useErrorCapture(sendErrors?: (entry: ClientError) => Promise<unknown>) {
  const forward = useRef(sendErrors);
  forward.current = sendErrors;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const stop = captureWindowErrors(window);
    const allow = sendLimiter(20, 60_000);
    const unsubscribe = clientErrors.subscribe((entry) => {
      const send = forward.current;
      if (send && allow()) void send(entry).catch(() => undefined);
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, []);
}

export function ReportProblem({
  where,
  language,
  attemptId,
  questionNumber,
  send,
  sendErrors,
  className,
}: Props) {
  const t = language === "ar" ? problemAr : problemEn;
  useErrorCapture(sendErrors);
  const [open, setOpen] = useState(false);
  const [sentNote, setSentNote] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        ref={openerRef}
        type="button"
        className={className ?? "rp-open"}
        onClick={() => {
          setSentNote(false);
          setOpen(true);
        }}
      >
        {t.open}
      </button>
      {sentNote ? (
        <span className="rp-sent" role="status" dir={t.dir} lang={t.lang}>
          {t.sent}
        </span>
      ) : null}
      {open ? (
        <ReportDialog
          t={t}
          where={where}
          language={language ?? "en"}
          attemptId={attemptId ?? null}
          questionNumber={questionNumber ?? null}
          send={send}
          onClose={(sent) => {
            setOpen(false);
            setSentNote(sent);
            openerRef.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

function ReportDialog({
  t,
  where,
  language,
  attemptId,
  questionNumber,
  send,
  onClose,
}: {
  t: typeof problemEn;
  where: ProblemWhere;
  language: string;
  attemptId: string | null;
  questionNumber: number | null;
  send: (body: ProblemBody) => Promise<unknown>;
  onClose: (sent: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [type, setType] = useState<ProblemType | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeMissing, setTypeMissing] = useState(false);
  const ids = { title: useId(), intro: useId(), type: useId(), message: useId(), count: useId() };
  const typeErrorId = useId();
  const firstType = useRef<HTMLInputElement | null>(null);
  // The counter is announced only near the limit, not on every key press.
  const nearLimit = PROBLEM_MESSAGE_MAX - message.length <= COUNT_ANNOUNCE_WITHIN;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  const submit = async () => {
    if (!type) {
      setTypeMissing(true);
      firstType.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await send(
        problemBody({
          where,
          type,
          message,
          attemptId,
          questionNumber,
          language,
          errors: clientErrors.list(),
          env: {
            userAgent: globalThis.navigator?.userAgent,
            screen: globalThis.screen
              ? { width: globalThis.screen.width, height: globalThis.screen.height }
              : null,
            online: globalThis.navigator?.onLine,
          },
        }),
      );
      onClose(true);
    } catch (failure) {
      setError(errorCode(failure) === 429 ? t.tooMany : t.failed);
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="rp-dialog"
      aria-labelledby={ids.title}
      aria-describedby={ids.intro}
      dir={t.dir}
      lang={t.lang}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose(false);
      }}
    >
      <form
        method="dialog"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id={ids.title} className="rp-title">
          {t.title}
        </h2>
        <p id={ids.intro} className="rp-intro">
          {t.intro}
        </p>
        <fieldset
          className="rp-types"
          aria-describedby={typeMissing && !type ? typeErrorId : undefined}
        >
          <legend id={ids.type}>{t.type}</legend>
          {PROBLEM_TYPES.map((option, index) => (
            <label key={option} className="rp-type">
              <input
                ref={index === 0 ? firstType : undefined}
                type="radio"
                name="rp-type"
                value={option}
                checked={type === option}
                onChange={() => {
                  setType(option);
                  setTypeMissing(false);
                }}
              />
              <span>{t.types[option]}</span>
            </label>
          ))}
          {typeMissing && !type ? (
            <p id={typeErrorId} className="rp-error" role="alert">
              {t.chooseType}
            </p>
          ) : null}
        </fieldset>
        <label htmlFor={ids.message} className="rp-label">
          {t.message}
        </label>
        <textarea
          id={ids.message}
          className="rp-text"
          rows={4}
          maxLength={PROBLEM_MESSAGE_MAX}
          value={message}
          dir="auto"
          aria-describedby={`${ids.count}`}
          placeholder={t.messageHint}
          onChange={(event) => setMessage(event.target.value)}
        />
        <p id={ids.count} className="rp-count">
          <bdi dir="ltr">{t.count(message.length, PROBLEM_MESSAGE_MAX)}</bdi>
        </p>
        <p className="sr-only" aria-live="polite">
          {nearLimit ? t.count(message.length, PROBLEM_MESSAGE_MAX) : ""}
        </p>
        <p className="rp-attached">{t.attached}</p>
        {error ? (
          <p className="rp-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="rp-actions">
          <button type="submit" className="rp-primary" disabled={busy}>
            {busy ? t.sending : t.send}
          </button>
          <button
            type="button"
            className="rp-secondary"
            disabled={busy}
            onClick={() => onClose(false)}
          >
            {t.cancel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
