import { EXAM_LINK_PATH } from "../../model/stationTicket";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * Spec 022: the tracker's ticket was refused (or could not be checked). One
 * message for every reason, and the plain exam link for a code from HR.
 */
export function StationTrackerRefused({ message }: { message: string | null }) {
  const { t } = useStationLanguage();
  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-tracker-refused">
      <h1 id="xs-tracker-refused" className="xs-title">
        {t.station.trackerRefusedTitle}
      </h1>
      <p className="xs-lead" role="alert">
        {message ? stationMessage(t, message) : t.station.trackerRefused}
      </p>
      <div className="xs-row">
        <a className="xs-primary" href={EXAM_LINK_PATH}>
          {t.station.examLink}
        </a>
      </div>
    </section>
  );
}
