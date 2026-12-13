import { useEffect } from "react";
import { candidateNoticeView } from "../../model/stationCandidate";
import { stationOutcome } from "../../queries/station";
import { useCandidateExams } from "../../queries/stationCandidate";

/**
 * Spec 014: what happens to a candidate's answers, shown once per sign-in
 * before his first exam. The words come from the server (the list response);
 * one "I understand" moves on to the exam list.
 */
export function StationCandidateNotice({
  candidateName,
  onAccepted,
  onCodeRequired,
  onSignOut,
  onSessionEnded,
  onDevice,
}: {
  candidateName: string;
  onAccepted: () => void;
  onCodeRequired: (notice?: string) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
}) {
  // Filled by the unlock call; read again only if it is somehow missing.
  const list = useCandidateExams();
  const notice = candidateNoticeView(list.data?.notice);

  const failure = list.error;
  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "code");
    if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
  }, [failure, onCodeRequired, onSessionEnded, onDevice]);

  if (!notice) {
    if (list.isError)
      return (
        <section className="xs-paper xs-narrow" aria-labelledby="xs-cnotice-error">
          <h1 id="xs-cnotice-error" className="xs-title">
            Your exams didn't load
          </h1>
          <p className="xs-lead">{stationOutcome(list.error, "code").message}</p>
          <div className="xs-row">
            <button type="button" className="xs-primary" onClick={() => void list.refetch()}>
              Try again
            </button>
            <button type="button" className="xs-link" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </section>
      );
    return (
      <p className="xs-quiet" role="status">
        Loading your exams…
      </p>
    );
  }

  return (
    <section className="xs-paper xs-narrow xs-cnotice" aria-labelledby="xs-cnotice-title">
      <p className="xs-hello">Signed in as {candidateName}</p>
      <h1 id="xs-cnotice-title" className="xs-title" dir="auto">
        {notice.heading}
      </h1>
      <dl className="xs-cnotice-list">
        <div>
          <dt>What we keep</dt>
          <dd dir="auto">{notice.collected}</dd>
        </div>
        <div>
          <dt>Who sees it</dt>
          <dd dir="auto">{notice.whoSees}</dd>
        </div>
        <div>
          <dt>When it is deleted</dt>
          <dd dir="auto">{notice.deletion}</dd>
        </div>
      </dl>
      <div className="xs-row">
        <button type="button" className="xs-primary" autoFocus onClick={onAccepted}>
          I understand
        </button>
        <button type="button" className="xs-link" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </section>
  );
}
