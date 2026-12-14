import { useState, type FormEvent } from "react";
import { stationOutcome } from "../../queries/station";
import { useRedeemCode } from "../../queries/stationList";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * Employee only: the one code HR revealed. It opens the list of every exam
 * that was ready for him at that moment; he needs it once per list.
 */
export function StationCode({
  name,
  notice,
  onAccepted,
  onSignOut,
  onSessionEnded,
}: {
  name: string;
  notice: string | null;
  /** The code opened the list (already cached for the list screen). */
  onAccepted: () => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
}) {
  const { t } = useStationLanguage();
  const redeem = useRedeemCode();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);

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
        else {
          setError(outcome.message);
          setCode("");
        }
      },
    });
  };

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-code-title">
      <p className="xs-hello">{t.station.signedInAs(name)}</p>
      <h1 id="xs-code-title" className="xs-title">
        {t.station.codeTitle}
      </h1>
      <p className="xs-lead">{t.station.codeLead}</p>
      {message && (
        <p className="xs-notice" role="status">
          {stationMessage(t, message)}
        </p>
      )}
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>{t.station.codeLabel}</span>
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
            aria-describedby={error ? "xs-code-error" : undefined}
          />
        </label>
        {error && (
          <p id="xs-code-error" className="xs-error" role="alert">
            {stationMessage(t, error)}
          </p>
        )}
        <div className="xs-row">
          <button type="submit" className="xs-primary" disabled={!code.trim() || redeem.isPending}>
            {redeem.isPending ? t.station.checking : t.station.showExams}
          </button>
          <button type="button" className="xs-link" onClick={onSignOut}>
            {t.station.notYou(name)}
          </button>
        </div>
      </form>
    </section>
  );
}
