import { useState, type FormEvent } from "react";
import { stationOutcome, usePairDevice } from "../../queries/station";

/** First run: the only thing an unregistered device ever shows. */
export function StationPairing({
  notice,
  onPaired,
}: {
  notice: string | null;
  onPaired: (deviceName: string) => void;
}) {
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
        This device is not registered
      </h1>
      <p className="xs-lead">Exams open only on devices HR has registered. {notice ?? ""}</p>
      <form className="xs-form" onSubmit={submit} noValidate>
        <label className="xs-field">
          <span>Pairing code (for HR)</span>
          <input
            className="xs-code-input"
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
          Create the code in Khaliduo under Assessments, Exam devices. It works once, for 10
          minutes.
        </p>
        {error && (
          <p className="xs-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="xs-primary" disabled={!code.trim() || pair.isPending}>
          {pair.isPending ? "Registering…" : "Register this device"}
        </button>
      </form>
    </section>
  );
}

export function StationDisabled({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-off-title">
      <h1 id="xs-off-title" className="xs-title">
        This exam device is switched off
      </h1>
      <p className="xs-lead">HR has switched this device off. Ask HR to switch it back on.</p>
      <button type="button" className="xs-secondary" onClick={onRetry}>
        Check again
      </button>
    </section>
  );
}
