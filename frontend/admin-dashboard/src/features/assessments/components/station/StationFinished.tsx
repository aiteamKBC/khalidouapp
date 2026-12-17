import { useEffect } from "react";
import type { FinishReason } from "../../model/stationMachine";
import { useForgetExamList } from "../../queries/stationList";
import { useStationLanguage } from "./useStationLanguage";

/**
 * An employee's exam is submitted. No score is ever shown here. The session
 * stays open so he can go back to his list for the next exam; when every exam
 * on it is taken the list moves on to the finish screen and signs out.
 */
export function StationFinished({
  reason,
  forcedExits,
  name,
  onBack,
  onSignOut,
}: {
  reason: FinishReason;
  /** Spec 021: the exit limit when the server force-submitted the exam. */
  forcedExits?: number | null;
  name: string | null;
  onBack: () => void;
  onSignOut: () => void;
}) {
  const { t } = useStationLanguage();
  const forget = useForgetExamList();

  useEffect(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);

  const back = () => {
    // The list on the next screen comes from the server, with this exam taken.
    forget();
    onBack();
  };

  return (
    <section className="xs-paper xs-narrow xs-finished" aria-labelledby="xs-done-title">
      <h1 id="xs-done-title" className="xs-title">
        {reason === "time_up" ? t.station.timeUpTitle : t.station.submittedTitle}
      </h1>
      {reason === "forced" && forcedExits ? (
        <p className="xs-notice xs-forced" role="note">
          {t.exits.forced(forcedExits)}
        </p>
      ) : null}
      <p className="xs-lead">
        {name ? `${t.station.thanks(name)} ` : ""}
        {t.station.resultLater}
      </p>
      <div className="xs-row">
        <button type="button" className="xs-primary" autoFocus onClick={back}>
          {t.station.backToExams}
        </button>
        <button type="button" className="xs-link" onClick={onSignOut}>
          {t.station.signOut}
        </button>
      </div>
    </section>
  );
}
