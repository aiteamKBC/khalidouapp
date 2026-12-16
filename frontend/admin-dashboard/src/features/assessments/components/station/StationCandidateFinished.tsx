import { useEffect } from "react";
import type { FinishReason } from "../../model/stationMachine";
import { useForgetExamList } from "../../queries/stationList";
import { useStationLanguage } from "./useStationLanguage";

/**
 * A candidate's thank-you screen. One sentence and the way back to
 * his exam list; never a score, pass mark or feedback.
 * The session stays open for the next exam on his list.
 */
export function StationCandidateFinished({
  reason,
  forcedExits,
  onBack,
  onSignOut,
}: {
  reason: FinishReason;
  /** Spec 021: the exit limit when the server force-submitted the exam. */
  forcedExits?: number | null;
  onBack: () => void;
  onSignOut: () => void;
}) {
  // Same content as candidateFinishedView, in the screen language.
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
    <section className="xs-paper xs-narrow xs-finished" aria-labelledby="xs-cdone-title">
      <h1 id="xs-cdone-title" className="xs-title">
        {t.station.candidateThanks}
      </h1>
      {reason === "forced" && forcedExits ? (
        <p className="xs-notice xs-forced" role="note">
          {t.exits.forced(forcedExits)}
        </p>
      ) : null}
      {reason === "time_up" && <p className="xs-lead">{t.station.candidateTimeUp}</p>}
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
