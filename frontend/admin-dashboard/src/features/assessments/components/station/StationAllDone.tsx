import { useEffect } from "react";
import { useStationLanguage } from "./useStationLanguage";

/**
 * Every exam on the list is taken. The exam session is already signed out
 * (the root does it when this screen opens); a Khaliduo portal session in the
 * same browser is left alone. No score, ever.
 */
export function StationAllDone({
  name,
  candidate,
  onDone,
}: {
  name: string | null;
  candidate: boolean;
  onDone: () => void;
}) {
  const { t } = useStationLanguage();

  useEffect(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);

  return (
    <section className="xs-paper xs-narrow xs-finished xs-alldone" aria-labelledby="xs-all-title">
      <span className="xs-seal" aria-hidden="true" />
      <h1 id="xs-all-title" className="xs-title">
        {t.station.allDoneTitle}
      </h1>
      <p className="xs-lead">
        {name ? `${t.station.thanks(name)} ` : ""}
        {candidate ? t.station.allDoneLeadCandidate : t.station.allDoneLeadEmployee}
      </p>
      <p className="xs-help">{t.station.allDoneSignedOut}</p>
      <button type="button" className="xs-secondary" autoFocus onClick={onDone}>
        {t.station.done}
      </button>
    </section>
  );
}
