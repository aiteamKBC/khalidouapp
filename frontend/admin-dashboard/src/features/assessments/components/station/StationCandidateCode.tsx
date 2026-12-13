import { useEffect, useState, type FormEvent } from "react";
import type { StationExamHeader } from "../../model/stationView";
import { stationOutcome, useOpenAttempt } from "../../queries/station";
import { useCandidateUnlock } from "../../queries/stationCandidate";
import { en } from "../../i18n/en";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * After sign-in, for a candidate: the one code HR gave him for all his
 * exams. If sign-in said an exam of his is already running, it goes straight
 * back to that exam (its timer kept going) instead of asking for the code.
 */
export function StationCandidateCode({
  candidateName,
  notice,
  resumeAttempt,
  onUnlocked,
  onResumed,
  onSignOut,
  onSessionEnded,
  onDevice,
}: {
  candidateName: string;
  notice: string | null;
  resumeAttempt: boolean;
  onUnlocked: () => void;
  /** A running exam: straight back to it. */
  onResumed: (exam: StationExamHeader) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  const { t } = useStationLanguage();
  const open = useOpenAttempt(resumeAttempt);
  const unlock = useCandidateUnlock();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);

  const result = open.data;
  useEffect(() => {
    // Only a running exam skips the code; anything else is chosen from the list.
    if (result?.kind === "exam") onResumed(result.attempt.exam);
    else if (result?.kind === "expired") setMessage(en.station.expiredAway);
  }, [result, onResumed]);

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
    if (!code.trim() || unlock.isPending) return;
    setError(null);
    setMessage(null);
    unlock.mutate(code, {
      onSuccess: () => {
        setCode("");
        onUnlocked();
      },
      onError: (refused) => {
        const outcome = stationOutcome(refused, "code");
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

  if (resumeAttempt && (open.isFetching || result?.kind === "exam"))
    return (
      <p className="xs-quiet" role="status">
        {t.station.findingExam}
      </p>
    );

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-ccode-title">
      <p className="xs-hello">{t.station.signedInAs(candidateName)}</p>
      <h1 id="xs-ccode-title" className="xs-title">
        {t.station.candidateCodeTitle}
      </h1>
      <p className="xs-lead">{t.station.candidateCodeLead}</p>
      {message && (
        <p className="xs-notice" role="status">
          {stationMessage(t, message)}
        </p>
      )}
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>{t.station.candidateCodeLabel}</span>
          <input
            className="xs-code-input"
            dir="ltr"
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
            aria-describedby={error ? "xs-ccode-error" : undefined}
          />
        </label>
        {error && (
          <p id="xs-ccode-error" className="xs-error" role="alert">
            {stationMessage(t, error)}
          </p>
        )}
        <div className="xs-row">
          <button type="submit" className="xs-primary" disabled={!code.trim() || unlock.isPending}>
            {unlock.isPending ? t.station.checking : t.station.showExams}
          </button>
          <button type="button" className="xs-link" onClick={onSignOut}>
            {t.station.notYou(candidateName)}
          </button>
        </div>
      </form>
    </section>
  );
}
