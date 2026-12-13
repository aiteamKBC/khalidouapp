import { useEffect, useMemo, useState } from "react";
import {
  candidateListView,
  codeValidity,
  type CandidateExamCard,
} from "../../model/stationCandidate";
import { CANDIDATE_VOIDED_MESSAGE } from "../../model/stationMachine";
import { clockText, type StationExamHeader, type StationIntroView } from "../../model/stationView";
import { findOpenAttempt, stationOutcome } from "../../queries/station";
import { useCandidateExams, useCandidateOpen } from "../../queries/stationCandidate";

const TICK_MS = 30_000;

/**
 * Spec 014: the candidate's exams on one ruled sheet. Each exam is one line
 * with what it is and one button (Start or Resume); a taken exam carries a
 * "Taken" stamp and can't be chosen. The list is read again every time this
 * screen opens, so an exam just submitted shows as taken.
 */
export function StationCandidateList({
  candidateName,
  notice,
  onOpened,
  onResumed,
  onCodeRequired,
  onSignOut,
  onSessionEnded,
  onDevice,
  onTimeUp,
}: {
  candidateName: string;
  notice: string | null;
  /** X3 for the chosen exam; `resumed` when it was opened earlier and not started. */
  onOpened: (intro: StationIntroView, resumed: boolean) => void;
  /** A running exam: straight back to it. */
  onResumed: (exam: StationExamHeader) => void;
  onCodeRequired: (notice?: string) => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
  onTimeUp: () => void;
}) {
  const list = useCandidateExams();
  const open = useCandidateOpen();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);
  const [now, setNow] = useState(() => Date.now());

  const view = useMemo(() => (list.data ? candidateListView(list.data) : null), [list.data]);
  const validity = codeValidity(view?.codeExpiresAt, now, clockText(view?.codeExpiresAt));

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  // When the code runs out on the device clock, ask the server once; it
  // answers CANDIDATE_CODE_REQUIRED and this screen goes back to the code.
  const { refetch } = list;
  const expired = validity.expired;
  useEffect(() => {
    if (expired) void refetch();
  }, [expired, refetch]);

  const failure = list.error;
  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "code");
    if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
  }, [failure, onCodeRequired, onSessionEnded, onDevice]);

  /** Whatever error came back, do what it says; true when this screen stays. */
  const handled = (failure: unknown) => {
    const outcome = stationOutcome(failure, "code");
    if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
    else if (outcome.action === "timeUp") onTimeUp();
    else return outcome;
    return null;
  };

  /** An exam of his is already open: go back to it rather than opening another. */
  const resume = async () => {
    const found = await findOpenAttempt();
    if (found.kind === "exam") onResumed(found.attempt.exam);
    else if (found.kind === "ready") onOpened(found.intro, true);
    else {
      if (found.kind === "voided") setMessage(CANDIDATE_VOIDED_MESSAGE);
      else if (found.kind === "expired")
        setMessage(
          "Time ran out on that exam while you were away. Your saved answers were submitted.",
        );
      void list.refetch();
    }
    return found.kind;
  };

  const choose = async (card: CandidateExamCard) => {
    if (!card.action || busyId) return;
    setBusyId(card.requestId);
    setError(null);
    setMessage(null);
    try {
      if (card.action === "Resume" && (await resume()) !== "none") return;
      const intro = await open.mutateAsync(card.requestId);
      onOpened(intro, false);
    } catch (failure) {
      const outcome = handled(failure);
      if (outcome?.action === "resume") {
        try {
          await resume();
        } catch (again) {
          const next = handled(again);
          if (next) setError(next.message);
        }
      } else if (outcome) {
        setError(outcome.message);
        void list.refetch();
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!view) {
    if (list.isError && stationOutcome(list.error, "code").action === "stay")
      return (
        <section className="xs-paper xs-narrow" aria-labelledby="xs-clist-error">
          <h1 id="xs-clist-error" className="xs-title">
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

  const refreshing = list.isFetching;
  const done = view.left === 0;

  return (
    <section className="xs-paper xs-wide xs-clist" aria-labelledby="xs-clist-title">
      <p className="xs-hello">Signed in as {view.candidateName || candidateName}</p>
      <h1 id="xs-clist-title" className="xs-title">
        {done
          ? view.total
            ? "You have taken all your exams"
            : "No exams are waiting for you"
          : "Choose an exam"}
      </h1>
      <p className="xs-lead">
        {done
          ? view.total
            ? "Thank you. There is nothing left to take, so you can sign out now."
            : "HR hasn't given you an exam to take yet. Ask HR, then sign in again."
          : view.left === 1
            ? "One exam is left to take. Each exam can be taken once."
            : `${view.left} exams are left to take, in any order you like. Each exam can be taken once.`}
      </p>
      {!done && validity.text && (
        <p className="xs-clist-validity" data-expired={validity.expired || undefined}>
          {validity.text}
        </p>
      )}
      {message && (
        <p className="xs-notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="xs-error xs-clist-error" role="alert">
          {error}
        </p>
      )}

      {view.total > 0 && (
        <ul className="xs-docket" aria-busy={refreshing || undefined}>
          {view.cards.map((card) => (
            <li key={card.requestId} className="xs-docket-line" data-state={card.state}>
              <div className="xs-docket-text">
                <h2 className="xs-docket-title" dir="auto">
                  {card.title}
                </h2>
                {card.facts.length > 0 && (
                  <ul className="xs-docket-facts" aria-label="About this exam">
                    {card.facts.map((fact) => (
                      <li key={fact} dir="auto">
                        {fact}
                      </li>
                    ))}
                  </ul>
                )}
                {card.state === "in_progress" && (
                  <p className="xs-docket-open">Opened and not finished yet</p>
                )}
              </div>
              {card.action ? (
                <button
                  type="button"
                  className={card.action === "Resume" ? "xs-primary" : "xs-secondary"}
                  disabled={Boolean(busyId) || refreshing || validity.expired}
                  onClick={() => void choose(card)}
                  aria-label={`${card.action} ${card.title}`}
                >
                  {busyId === card.requestId ? "Opening…" : card.action}
                </button>
              ) : (
                <span className="xs-stamp" role="img" aria-label={card.stateLabel}>
                  Taken
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="xs-row xs-clist-foot">
        {done ? (
          <button type="button" className="xs-primary" onClick={onSignOut}>
            Sign out
          </button>
        ) : (
          <button type="button" className="xs-link" onClick={onSignOut}>
            Sign out
          </button>
        )}
        {refreshing && (
          <span className="xs-help" role="status">
            Updating your list…
          </span>
        )}
      </div>
    </section>
  );
}
