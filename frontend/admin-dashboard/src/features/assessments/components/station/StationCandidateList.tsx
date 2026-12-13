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
import type { CandidateStationExam } from "../../model/candidates";
import type { Strings } from "../../i18n";
import { en } from "../../i18n/en";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

const TICK_MS = 30_000;

/** The code's remaining time in the screen language (codeValidity's words are English). */
function validityText(t: Strings, expiresAt: string | null | undefined, now: number) {
  const end = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  if (Number.isNaN(end)) return "";
  const left = end - now;
  if (left <= 0) return t.station.codeExpired;
  const until = clockText(expiresAt);
  if (left < 60_000) return t.station.codeUnderMinute(until);
  const minutes = Math.floor(left / 60_000);
  return t.station.codeWorksFor(Math.floor(minutes / 60), minutes % 60, until);
}

/** Short facts about an exam in the screen language (the card's facts are English). */
function factsFor(t: Strings, exam: CandidateStationExam | undefined, fallback: string[]) {
  if (!exam) return fallback;
  const facts: string[] = [];
  if (exam.subject) facts.push(exam.subject);
  if (exam.level) facts.push(t.station.level(exam.level));
  if (exam.time_limit_minutes) facts.push(t.station.minutes(exam.time_limit_minutes));
  if (exam.item_count) facts.push(t.station.questionCount(exam.item_count));
  return facts;
}

const stateLabel = (t: Strings, state: CandidateExamCard["state"]) =>
  state === "available"
    ? t.station.stateAvailable
    : state === "in_progress"
      ? t.station.stateInProgress
      : t.station.stateTaken;

/**
 * The candidate's exams on one ruled sheet. Each exam is one line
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
  const { t } = useStationLanguage();
  const list = useCandidateExams();
  const open = useCandidateOpen();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);
  const [now, setNow] = useState(() => Date.now());

  const view = useMemo(() => (list.data ? candidateListView(list.data) : null), [list.data]);
  const validity = codeValidity(view?.codeExpiresAt, now, clockText(view?.codeExpiresAt));
  const validityLine = validityText(t, view?.codeExpiresAt, now);
  const exams = useMemo(
    () => new Map((list.data?.exams ?? []).map((exam) => [exam.request_id, exam])),
    [list.data],
  );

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
      else if (found.kind === "expired") setMessage(en.station.expiredAwayList);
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
            {t.station.examsDidntLoad}
          </h1>
          <p className="xs-lead">{stationMessage(t, stationOutcome(list.error, "code").message)}</p>
          <div className="xs-row">
            <button type="button" className="xs-primary" onClick={() => void list.refetch()}>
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
        {t.station.loadingExams}
      </p>
    );
  }

  const refreshing = list.isFetching;
  const done = view.left === 0;

  return (
    <section className="xs-paper xs-wide xs-clist" aria-labelledby="xs-clist-title">
      <p className="xs-hello">{t.station.signedInAs(view.candidateName || candidateName)}</p>
      <h1 id="xs-clist-title" className="xs-title">
        {done ? (view.total ? t.station.allTaken : t.station.noneWaiting) : t.station.chooseExam}
      </h1>
      <p className="xs-lead">
        {done
          ? view.total
            ? t.station.allTakenLead
            : t.station.noneWaitingLead
          : t.station.examsLeft(view.left)}
      </p>
      {!done && validityLine && (
        <p className="xs-clist-validity" data-expired={validity.expired || undefined}>
          {validityLine}
        </p>
      )}
      {message && (
        <p className="xs-notice" role="status">
          {stationMessage(t, message)}
        </p>
      )}
      {error && (
        <p className="xs-error xs-clist-error" role="alert">
          {stationMessage(t, error)}
        </p>
      )}

      {view.total > 0 && (
        <ul className="xs-docket" aria-busy={refreshing || undefined}>
          {view.cards.map((card) => {
            const facts = factsFor(t, exams.get(card.requestId), card.facts);
            return (
              <li key={card.requestId} className="xs-docket-line" data-state={card.state}>
                <div className="xs-docket-text">
                  <h2 className="xs-docket-title" dir="auto">
                    {(t.lang === "ar" && card.titleAr) || card.title}
                  </h2>
                  {facts.length > 0 && (
                    <ul className="xs-docket-facts" aria-label={t.station.aboutExam}>
                      {facts.map((fact) => (
                        <li key={fact} dir="auto">
                          {fact}
                        </li>
                      ))}
                    </ul>
                  )}
                  {card.state === "in_progress" && (
                    <p className="xs-docket-open">{t.station.openNotFinished}</p>
                  )}
                </div>
                {card.action ? (
                  <button
                    type="button"
                    className={card.action === "Resume" ? "xs-primary" : "xs-secondary"}
                    disabled={Boolean(busyId) || refreshing || validity.expired}
                    onClick={() => void choose(card)}
                    aria-label={
                      card.action === "Resume"
                        ? t.station.resumeNamed((t.lang === "ar" && card.titleAr) || card.title)
                        : t.station.startNamed((t.lang === "ar" && card.titleAr) || card.title)
                    }
                  >
                    {busyId === card.requestId
                      ? t.station.openingExam
                      : card.action === "Resume"
                        ? t.station.resume
                        : t.station.start}
                  </button>
                ) : (
                  <span className="xs-stamp" role="img" aria-label={stateLabel(t, card.state)}>
                    {t.station.taken}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="xs-row xs-clist-foot">
        {done ? (
          <button type="button" className="xs-primary" onClick={onSignOut}>
            {t.station.signOut}
          </button>
        ) : (
          <button type="button" className="xs-link" onClick={onSignOut}>
            {t.station.signOut}
          </button>
        )}
        {refreshing && (
          <span className="xs-help" role="status">
            {t.station.updatingList}
          </span>
        )}
      </div>
    </section>
  );
}
