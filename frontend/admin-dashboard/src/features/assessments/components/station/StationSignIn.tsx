import { useState, type FormEvent } from "react";
import type { StationPerson } from "../../model/candidates";
import { stationOutcome, useStationSignIn } from "../../queries/station";

/** X1: the employee signs in with his own Khaliduo email and password. */
export function StationSignIn({
  notice,
  onSignedIn,
  onDevice,
}: {
  notice: string | null;
  /**
   * `attemptId` names an exam this person already has open (resume). `person`
   * is "candidate" for a spec 014 candidate, otherwise "employee".
   */
  onSignedIn: (employeeName: string, attemptId: string | null, person: StationPerson) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  const signIn = useStationSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password || signIn.isPending) return;
    setError(null);
    signIn.mutate(
      { email, password },
      {
        onSuccess: (result) => {
          setPassword("");
          onSignedIn(result.employee_name, result.attempt_id, result.person);
        },
        onError: (failure) => {
          setPassword("");
          const outcome = stationOutcome(failure, "signIn");
          if (outcome.action === "pairing" || outcome.action === "disabled")
            onDevice(outcome.action);
          else setError(outcome.message);
        },
      },
    );
  };

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-signin-title">
      <h1 id="xs-signin-title" className="xs-title">
        Sign in to your exam
      </h1>
      <p className="xs-lead">Use your own Khaliduo email and password.</p>
      {notice && (
        <p className="xs-notice" role="status">
          {notice}
        </p>
      )}
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>Email</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            required
          />
        </label>
        <label className="xs-field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            // Shared device: never offer to remember the password.
            autoComplete="new-password"
            required
          />
        </label>
        {error && (
          <p className="xs-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="xs-primary"
          disabled={!email.trim() || !password || signIn.isPending}
        >
          {signIn.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </section>
  );
}
