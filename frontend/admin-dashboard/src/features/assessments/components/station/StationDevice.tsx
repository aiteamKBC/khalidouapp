import { useState, type FormEvent } from "react";
import { stationOutcome, usePairDevice } from "../../queries/station";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/** First run: the only thing an unregistered device ever shows. */
export function StationPairing({
  notice,
  onPaired,
}: {
  notice: string | null;
  onPaired: (deviceName: string) => void;
}) {
  const { t } = useStationLanguage();
  const pair = usePairDevice();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim() || pair.isPending) return;
    setError(null);
    pair.mutate(code, {
      onSuccess: (device) => onPaired(device.device_name),
      onError: (failure) => setError(stationOutcome(failure, "pair").message),
    });
  };

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-pair-title">
      <h1 id="xs-pair-title" className="xs-title">
        {t.station.pairTitle}
      </h1>
      <p className="xs-lead">
        {t.station.pairLead} {stationMessage(t, notice)}
      </p>
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>{t.station.pairCode}</span>
          <input
            className="xs-code-input"
            dir="ltr"
            value={code}
            onChange={(event) =>
              setCode(event.target.value.toUpperCase().replace(/\s+/g, "").slice(0, 24))
            }
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="xs-pair-help"
            aria-invalid={error ? true : undefined}
          />
        </label>
        <p id="xs-pair-help" className="xs-help">
          {t.station.pairHelp}
        </p>
        {error && (
          <p className="xs-error" role="alert">
            {stationMessage(t, error)}
          </p>
        )}
        <button type="submit" className="xs-primary" disabled={!code.trim() || pair.isPending}>
          {pair.isPending ? t.station.registering : t.station.register}
        </button>
      </form>
    </section>
  );
}

export function StationDisabled({ onRetry }: { onRetry: () => void }) {
  const { t } = useStationLanguage();
  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-off-title">
      <h1 id="xs-off-title" className="xs-title">
        {t.station.offTitle}
      </h1>
      <p className="xs-lead">{t.station.offLead}</p>
      <button type="button" className="xs-secondary" onClick={onRetry}>
        {t.station.checkAgain}
      </button>
    </section>
  );
}
