import { useEffect, useMemo, useState } from "react";
import {
  candidateNoticeView,
  examListView,
  windowLine,
  type ExamCard,
} from "../../model/stationList";
import type { StationIntroView, StationListExam } from "../../model/stationView";
import { looksArabic } from "../../model/employeeLanguage";
import { stationOutcome } from "../../queries/station";
import { useExamList, useOpenExam } from "../../queries/stationList";
import type { Strings } from "../../i18n";
import { en } from "../../i18n/en";
import { stationMessage, useStationLanguage } from "./useStationLanguage";
import { ReportProblem } from "./ReportProblem";
import { sendStationClientError, sendStationProblem } from "../../queries/problem-reports";

/** Short facts about an exam in the screen language (the card's facts are English). */
function factsFor(t: Strings, exam: StationListExam | undefined, fallback: string[]) {
  if (!exam) return fallback;
  const facts: string[] = [];
  if (exam.subject) facts.push(exam.subject);
  if (exam.level) facts.push(t.station.level(exam.level));
  if (exam.time_limit_minutes) facts.push(t.station.minutes(exam.time_limit_minutes));
  if (exam.item_count) facts.push(t.station.questionCount(exam.item_count));
  return facts;
}

const stateLabel = (t: Strings, state: ExamCard["state"]) =>
  ({
    available: t.station.stateAvailable,
    in_progress: t.station.stateInProgress,
    taken: t.station.stateTaken,
    scheduled: t.station.stateScheduled,
    closed: t.station.stateClosed,
  })[state];

const stampText = (t: Strings, state: ExamCard["state"]) =>
  state === "scheduled"
    ? t.station.scheduled
    : state === "closed"
      ? t.station.closed
      : t.station.taken;

/** Spec 022: when the exam opens or closed, in the company's time zone. */
function windowText(t: Strings, card: ExamCard, timeZone: string | null | undefined) {
  const line = windowLine(card, t.lang === "ar" ? "ar" : "en", timeZone);
  if (!line) return null;
  if (line.kind === "opens") return t.station.opensAt(line.time);
  if (line.kind === "closed") return t.station.closedAt(line.time);
  return t.station.openUntil(line.time);
}

/**
 * The person's exams on one ruled sheet, for employees (after the code) and
 * candidates. Each exam is one line with what it is and one button (Start or
 * Resume); a taken exam carries a "Taken" stamp and can't be chosen. The list
 * is read again every time this screen opens, so an exam just submitted shows
 * as taken. When every exam is taken the page moves to the finish screen.
 */
export function StationList({
  name,
  candidate,
  notice,
  afterSubmit,
  onOpened,
  onResume,
  onCodeRequired,
  onAllDone,
  onSignOut,
  onSessionEnded,
}: {
  name: string;
  candidate: boolean;
  notice: string | null;
  /** Reached from a finished exam (a candidate's last submit ends his session). */
  afterSubmit: boolean;
  onOpened: (intro: StationIntroView) => void;
  /** An exam of his is already open: find it and go back to it. */
  onResume: () => void;
  onCodeRequired: (notice?: string) => void;
  onAllDone: () => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
}) {
  const { t } = useStationLanguage();
  const list = useExamList();
  const open = useOpenExam();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(notice);

  const view = useMemo(() => (list.data ? examListView(list.data) : null), [list.data]);
  const exams = useMemo(
    () => new Map((list.data?.exams ?? []).map((exam) => [exam.request_id, exam])),
    [list.data],
  );

  const allDone = view?.allDone === true;
  useEffect(() => {
    if (allDone) onAllDone();
  }, [allDone, onAllDone]);

  /** Whatever error came back, do what it says; returns the outcome when this screen stays. */
  const handled = (failure: unknown) => {
    const outcome = stationOutcome(failure, "list");
    if (outcome.action === "signIn") {
      // A candidate's session ends with his last submit: that is the finish, not an error.
      if (candidate && afterSubmit) onAllDone();
      else onSessionEnded(outcome.message);
    } else if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "resume") onResume();
    else return outcome;
    return null;
  };

  const failure = list.error;
  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "list");
    if (outcome.action === "signIn") {
      if (candidate && afterSubmit) onAllDone();
      else onSessionEnded(outcome.message);
    } else if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
  }, [failure, candidate, afterSubmit, onAllDone, onSessionEnded, onCodeRequired]);

  const choose = async (card: ExamCard) => {
    if (!card.action || busyId) return;
    if (card.action === "Resume") {
      onResume();
      return;
    }
    setBusyId(card.requestId);
    setError(null);
    setMessage(null);
    try {
      onOpened(await open.mutateAsync(card.requestId));
    } catch (refused) {
      const outcome = handled(refused);
      if (outcome?.action === "timeUp") {
        setMessage(en.station.expiredAwayList);
        void list.refetch();
      } else if (outcome) {
        setError(outcome.message);
        void list.refetch();
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!view || allDone) {
    if (list.isError && stationOutcome(list.error, "list").action !== "signIn")
      return (
        <section className="xs-paper xs-narrow" aria-labelledby="xs-list-error">
          <h1 id="xs-list-error" className="xs-title">
            {t.station.examsDidntLoad}
          </h1>
          <p className="xs-lead">{stationMessage(t, stationOutcome(list.error, "list").message)}</p>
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
  const empty = view.total === 0;
  const candidateNotice = candidate ? candidateNoticeView(list.data?.notice) : null;

  return (
    <section className="xs-paper xs-wide xs-clist" aria-labelledby="xs-list-title">
      <p className="xs-hello">{t.station.signedInAs(view.name || name)}</p>
      <h1 id="xs-list-title" className="xs-title">
        {empty ? t.station.noneWaiting : t.station.chooseExam}
      </h1>
      <p className="xs-lead">
        {empty
          ? candidate
            ? t.station.noneWaitingLead
            : t.station.noneWaitingLeadEmployee
          : t.station.examsLeft(view.left)}
      </p>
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

      {candidateNotice && <CandidateNotice notice={candidateNotice} />}

      {!empty && (
        <ul className="xs-docket" aria-busy={refreshing || undefined}>
          {view.cards.map((card) => {
            const facts = factsFor(t, exams.get(card.requestId), card.facts);
            const title = (t.lang === "ar" && card.titleAr) || card.title;
            const opening = windowText(t, card, list.data?.time_zone);
            return (
              <li key={card.requestId} className="xs-docket-line" data-state={card.state}>
                <div className="xs-docket-text">
                  <h2 className="xs-docket-title" dir="auto">
                    {title}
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
                  {opening && <p className="xs-docket-open">{opening}</p>}
                </div>
                {card.action ? (
                  <button
                    type="button"
                    className={card.action === "Resume" ? "xs-primary" : "xs-secondary"}
                    disabled={Boolean(busyId) || refreshing}
                    onClick={() => void choose(card)}
                    aria-label={
                      card.action === "Resume"
                        ? t.station.resumeNamed(title)
                        : t.station.startNamed(title)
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
                    {stampText(t, card.state)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="xs-row xs-clist-foot">
        <button type="button" className={empty ? "xs-primary" : "xs-link"} onClick={onSignOut}>
          {t.station.signOut}
        </button>
        {refreshing && (
          <span className="xs-help" role="status">
            {t.station.updatingList}
          </span>
        )}
        {/* Spec 021: "Report a problem" from the exam list. */}
        <ReportProblem
          where="exam_list"
          language={t.lang}
          send={sendStationProblem}
          sendErrors={sendStationClientError(null)}
        />
      </div>
    </section>
  );
}

/**
 * Spec 014: what happens to a candidate's answers, above his list. The words
 * come from the server in English and Arabic; a missing Arabic sentence is
 * shown in English, marked left to right.
 */
function CandidateNotice({
  notice,
}: {
  notice: NonNullable<ReturnType<typeof candidateNoticeView>>;
}) {
  const { t } = useStationLanguage();
  const arabic = t.lang === "ar";
  const line = (english: string, translated: string) =>
    arabic && translated
      ? { text: translated, dir: "rtl" as const, lang: "ar" }
      : arabic && !looksArabic(english)
        ? { text: english, dir: "ltr" as const, lang: "en" }
        : { text: english, dir: "auto" as const, lang: undefined };
  const rows = [
    [t.station.noticeKeep, line(notice.collected, notice.ar.collected)],
    [t.station.noticeWho, line(notice.whoSees, notice.ar.whoSees)],
    [t.station.noticeDeleted, line(notice.deletion, notice.ar.deletion)],
  ] as const;
  const heading = line(notice.heading, notice.ar.heading);
  return (
    <section className="xs-cnotice" aria-labelledby="xs-cnotice-title">
      <h2 id="xs-cnotice-title" className="xs-cnotice-title" dir={heading.dir} lang={heading.lang}>
        {heading.text || t.station.noticeHeading}
      </h2>
      <dl className="xs-cnotice-list">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd dir={value.dir} lang={value.lang}>
              {value.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
