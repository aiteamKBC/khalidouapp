import { useEffect, useState, type FormEvent } from "react";
import type { StationIntro } from "../../model/contracts";
import { stationOutcome, useRedeemCode, useRunningAttempt } from "../../queries/station";

/** X2: the one-use code HR gave the employee. */
export function StationCode({
  employeeName,
  onAccepted,
  onResumed,
  onSignOut,
  onSessionEnded,
  onDevice,
}: {
  employeeName: string;
  onAccepted: (intro: StationIntro) => void;
  onResumed: () => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  const running = useRunningAttempt();
  const redeem = useRedeemCode();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (running.data) onResumed();
  }, [running.data, onResumed]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim() || redeem.isPending) return;
    setError(null);
    redeem.mutate(code, {
      onSuccess: onAccepted,
      onError: (failure) => {
        const outcome = stationOutcome(failure, "code");
        if (outcome.action === "signIn") onSessionEnded(outcome.message);
        else if (outcome.action === "pairing" || outcome.action === "disabled")
          onDevice(outcome.action);
        else {
          setError(outcome.message);
          setCode("");
        }
      },
    });
  };

  if (running.isPending || running.data)
    return (
      <p className="xs-quiet" role="status">
        One moment…
      </p>
    );

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-code-title">
      <p className="xs-hello">Signed in as {employeeName}</p>
      <h1 id="xs-code-title" className="xs-title">
        Enter your exam code
      </h1>
      <p className="xs-lead">HR gives you this code when you sit down. It works once.</p>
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
