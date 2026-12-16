import { EXAM_LINK_PATH } from "../../model/stationTicket";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * Spec 022: the tracker's ticket was refused (or could not be checked). One
 * message for every refusal, and the plain exam link for a code from HR.
 * `temporary`: Khaliduo couldn't be reached. With `retry` (the ticket is still
 * in memory, one try) the person can try again; without it, they reopen the
 * exam from the tracker.
 */
export function StationTrackerRefused({
  message,
  temporary = false,
  retry,
}: {
  message: string | null;
  temporary?: boolean;
  retry?: () => void;
}) {
  const { t } = useStationLanguage();
  const text = temporary
    ? retry
      ? t.station.trackerTemporary
      : t.station.trackerReopen
    : message
      ? stationMessage(t, message)
      : t.station.trackerRefused;
  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-tracker-refused">
      <h1 id="xs-tracker-refused" className="xs-title">
        {temporary ? t.station.trackerTemporaryTitle : t.station.trackerRefusedTitle}
      </h1>
      <p className="xs-lead" role="alert">
        {text}
      </p>
      {temporary && !retry ? null : (
        <div className="xs-row">
          {temporary ? (
            <button type="button" className="xs-primary" onClick={retry}>
              {t.station.trackerRetry}
            </button>
          ) : (
            <a className="xs-primary" href={EXAM_LINK_PATH}>
              {t.station.examLink}
            </a>
          )}
        </div>
      )}
    </section>
  );
}
