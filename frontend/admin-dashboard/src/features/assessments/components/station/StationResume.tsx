import { useEffect } from "react";
import { VOIDED_MESSAGE } from "../../model/stationErrors";
import type { StationExamHeader, StationIntroView } from "../../model/stationView";
import { stationOutcome, useOpenAttempt } from "../../queries/station";
import { en } from "../../i18n/en";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * Finds the exam this person has open (sign-in said so, or opening another
 * exam was refused because one is open) and goes straight back to it: a
 * running exam keeps its time, an exam opened and not started goes back to
 * its details. Nothing open after all: on to the list (or the code).
 */
export function StationResume({
  name,
  onResumed,
  onReady,
  onNothing,
  onCodeRequired,
  onSignOut,
  onSessionEnded,
}: {
  name: string;
  onResumed: (exam: StationExamHeader) => void;
  onReady: (intro: StationIntroView) => void;
  /** Nothing to resume; `notice` says why when there is something to say. */
  onNothing: (notice?: string | null) => void;
  onCodeRequired: (notice?: string) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
}) {
  const { t } = useStationLanguage();
  const open = useOpenAttempt(true);

  const result = open.data;
  useEffect(() => {
    if (!result) return;
    if (result.kind === "exam") onResumed(result.attempt.exam);
    else if (result.kind === "ready") onReady(result.intro);
    else if (result.kind === "voided") onNothing(VOIDED_MESSAGE);
    else if (result.kind === "expired") onNothing(en.station.expiredAway);
    else onNothing(null);
  }, [result, onResumed, onReady, onNothing]);

  const failure = open.error;
  const outcome = failure ? stationOutcome(failure, "exam") : null;
  const action = outcome?.action;
  const message = outcome?.message;
  useEffect(() => {
    if (action === "signIn") onSessionEnded(message);
    else if (action === "codeRequired") onCodeRequired(message);
    else if (action === "list") onNothing(null);
  }, [action, message, onSessionEnded, onCodeRequired, onNothing]);

  if (outcome?.action === "stay")
    return (
      <section className="xs-paper xs-narrow" aria-labelledby="xs-resume-title">
        <p className="xs-hello">{t.station.signedInAs(name)}</p>
        <h1 id="xs-resume-title" className="xs-title">
          {t.station.stillOpenTitle}
        </h1>
        <p className="xs-lead">
          {stationMessage(t, outcome.message)} {t.station.stillOpenSafe}
        </p>
        <div className="xs-row">
          <button type="button" className="xs-primary" onClick={() => void open.refetch()}>
            {t.station.tryAgain}
          </button>
          <button type="button" className="xs-link" onClick={onSignOut}>
            {t.station.signOut}
          </button>
        </div>
      </section>
    );

  return (
    <p className="xs-quiet" role="status">
      {t.station.findingExam}
    </p>
  );
}
