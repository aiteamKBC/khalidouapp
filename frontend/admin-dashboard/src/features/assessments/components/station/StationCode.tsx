import { useEffect, useState, type FormEvent } from "react";
import { VOIDED_MESSAGE } from "../../model/stationErrors";
import type { StationExamHeader, StationIntroView } from "../../model/stationView";
import { stationOutcome, useOpenAttempt, useRedeemCode } from "../../queries/station";

/**
 * X2: the one-use code HR gave the employee. When sign-in said an attempt is
 * already open (or a code is refused because one is), it finds that attempt
 * first and goes back to it instead of asking for a code.
 */
export function StationCode({
  employeeName,
  notice,
  resumeAttempt,
  onAccepted,
  onReady,
  onResumed,
  onSignOut,
  onSessionEnded,
  onDevice,
}: {
  employeeName: string;
  notice: string | null;
  resumeAttempt: boolean;
  onAccepted: (intro: StationIntroView) => void;
  /** An attempt opened earlier with a code, not started yet. */
  onReady: (intro: StationIntroView) => void;
  /** A running exam: straight back to it. */
  onResumed: (exam: StationExamHeader) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  const [checking, setChecking] = useState(resumeAttempt);
  const open = useOpenAttempt(checking);
  const redeem = useRedeemCode();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);

  const result = open.data;
  useEffect(() => {
    if (!result) return;
    if (result.kind === "exam") onResumed(result.attempt.exam);
    else if (result.kind === "ready") onReady(result.intro);
    else if (result.kind === "voided") setMessage(VOIDED_MESSAGE);
    else if (result.kind === "expired")
      setMessage(
        "Time ran out on your exam while you were away. Your saved answers were submitted.",
      );
  }, [result, onResumed, onReady]);

  const failure = open.error;
  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "code");
    if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
  }, [failure, onSessionEnded, onDevice]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim() || redeem.isPending) return;
    setError(null);
    setMessage(null);
    redeem.mutate(code, {
      onSuccess: onAccepted,
      onError: (refused) => {
        const outcome = stationOutcome(refused, "code");
        if (outcome.action === "signIn") onSessionEnded(outcome.message);
        else if (outcome.action === "pairing" || outcome.action === "disabled")
          onDevice(outcome.action);
        else if (outcome.action === "resume") {
          setCode("");
          if (checking) void open.refetch();
          else setChecking(true);
        } else {
          setError(outcome.message);
          setCode("");
        }
      },
    });
  };

  const busy = checking && (open.isFetching || result?.kind === "exam" || result?.kind === "ready");
  if (busy)
    return (
      <p className="xs-quiet" role="status">
        Finding your exam…
      </p>
    );

  if (checking && open.isError && stationOutcome(open.error, "code").action === "stay")
    return (
      <section className="xs-paper xs-narrow" aria-labelledby="xs-resume-title">
        <p className="xs-hello">Signed in as {employeeName}</p>
        <h1 id="xs-resume-title" className="xs-title">
          Your exam is still open
        </h1>
        <p className="xs-lead">
          {stationOutcome(open.error, "code").message} Your saved answers are safe on the server,
          and the timer keeps running.
        </p>
        <div className="xs-row">
          <button type="button" className="xs-primary" onClick={() => void open.refetch()}>
            Try again
          </button>
          <button type="button" className="xs-link" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </section>
    );

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-code-title">
      <p className="xs-hello">Signed in as {employeeName}</p>
      <h1 id="xs-code-title" className="xs-title">
        Enter your exam code
      </h1>
      <p className="xs-lead">HR gives you this code when you sit down. It works once.</p>
      {message && (
        <p className="xs-notice" role="status">
          {message}
        </p>
      )}
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>Exam code</span>
          <input
            className="xs-code-input"
            value={code}
            onChange={(event) =>
              setCode(
                event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9-]/g, "")
                  .slice(0, 16),
              )
            }
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "xs-code-error" : undefined}
          />
        </label>
        {error && (
          <p id="xs-code-error" className="xs-error" role="alert">
            {error}
          </p>
        )}
        <div className="xs-row">
          <button type="submit" className="xs-primary" disabled={!code.trim() || redeem.isPending}>
            {redeem.isPending ? "Checking…" : "Continue"}
          </button>
          <button type="button" className="xs-link" onClick={onSignOut}>
            Not {employeeName || "you"}? Sign out
          </button>
        </div>
      </form>
    </section>
  );
}
