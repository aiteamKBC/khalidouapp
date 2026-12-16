// X4 exam and X5 review. One question at a time, an answer-sheet grid, a big
// server-driven countdown, a pinned passage and an honest save state.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  clockText,
  type StationAttemptView,
  type StationExamHeader,
} from "../../model/stationView";
import {
  crossedMilestone,
  formatCountdown,
  remainingMs,
  timerTone,
} from "../../model/stationClock";
import { cellStates, gridColumnCount, gridMove, sheetSummary } from "../../model/stationAnswers";
import { saveLabel, type AutosaveState } from "../../model/stationAutosave";
import type { Language } from "../../model/contracts";
import { pick, spokenFor, stringsFor, type Strings } from "../../i18n";
import { stationMessage, useStationLanguage } from "./useStationLanguage";
import {
  stationOutcome,
  useExamSession,
  useExitReporter,
  useStationAttempt,
  useStationFigure,
} from "../../queries/station";
import {
  exitDialogText,
  exitNeedsDialog,
  thresholdMsOf,
  type ExitResult,
} from "../../model/stationExits";
import { PassagePanel, QuestionBody } from "./QuestionBody";
import { ReportProblem } from "./ReportProblem";
import { sendStationClientError, sendStationProblem } from "../../queries/problem-reports";
import { sectionLabel } from "../../model/choice-display";

type Handlers = {
  reviewing: boolean;
  onReview: () => void;
  onBack: () => void;
  onSubmitted: () => void;
  /** Spec 021: the server submitted the exam after `exits` exits of the page. */
  onForced: (exits: number) => void;
  onTimeUp: () => void;
  onSessionEnded: (notice?: string) => void;
  /** The screen follows the attempt's language during the exam. */
  onLanguage?: (language: Language) => void;
};

/** The exam header; newer servers also send the Arabic title. */
type ExamHeader = StationExamHeader & { title_ar?: string };

/** What the save line says, in the attempt language (saveMessage's words are English). */
function saveText(t: Strings, state: AutosaveState) {
  switch (saveLabel(state)) {
    case "saved":
      return state.lastSavedAt === null
        ? t.station.saveAuto
        : t.station.savedAt(clockTime(state.lastSavedAt));
    case "saving":
      return t.station.saving;
    case "unsaved":
      return t.station.notSaved;
    case "retrying":
      return t.station.retrying;
    case "offline":
      return t.station.offlineSave;
    case "stopped":
      return state.stopped === "conflict" ? t.station.stoppedConflict : t.station.stoppedEnded;
  }
}

type Context = {
  /** The exam as named before the attempt loaded (code or resume). */
  exam: StationExamHeader | null;
  /** Reached by signing in again while the exam was running. */
  resumed: boolean;
};

export function StationExam(props: Handlers & Context) {
  const attempt = useStationAttempt();
  const { t } = useStationLanguage();
  const { onSessionEnded, onTimeUp, onSubmitted, onLanguage } = props;
  const failure = attempt.error;

  // During the exam the whole screen is in the attempt's language.
  const attemptLanguage = attempt.data?.language;
  useEffect(() => {
    if (attemptLanguage) onLanguage?.(attemptLanguage);
  }, [attemptLanguage, onLanguage]);

  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "exam");
    if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "timeUp") onTimeUp();
  }, [failure, onSessionEnded, onTimeUp]);

  useEffect(() => {
    if (attempt.data?.status === "submitted") onSubmitted();
  }, [attempt.data?.status, onSubmitted]);

  if (attempt.isPending)
    return (
      <p className="xs-quiet" role="status">
        {t.station.loadingExam}
      </p>
    );
  if (attempt.isError || !attempt.data)
    return (
      <section className="xs-paper xs-narrow" aria-labelledby="xs-load-title">
        <h1 id="xs-load-title" className="xs-title">
          {t.station.examDidntLoad}
        </h1>
        <p className="xs-lead">
          {stationMessage(t, stationOutcome(failure, "exam").message)} {t.station.examDidntLoadSafe}
        </p>
        <button type="button" className="xs-primary" onClick={() => void attempt.refetch()}>
          {t.station.tryAgain}
        </button>
      </section>
    );
  if (attempt.data.status !== "in_progress")
    return (
      <p className="xs-quiet" role="status">
        {t.station.oneMoment}
      </p>
    );
  return <ExamScreen key={attempt.data.attempt_id} attempt={attempt.data} {...props} />;
}

function StationFigure({ assetId, alt }: { assetId: string; alt: string }) {
  const { t } = useStationLanguage();
  const figure = useStationFigure(assetId);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!figure.data) return;
    const next = URL.createObjectURL(figure.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [figure.data]);
  if (figure.isError)
    return (
      <span className="xs-figure-error" role="alert">
        {t.imageFailed}{" "}
        <button type="button" className="xs-link" onClick={() => void figure.refetch()}>
          {t.station.tryAgain}
        </button>
      </span>
    );
  if (!url)
    return (
      <span className="xs-figure-wait" role="status">
        {t.imageLoading}
      </span>
    );
  return <img src={url} alt={alt} draggable={false} />;
}

const renderFigure = (assetId: string, alt: string) => (
  <StationFigure assetId={assetId} alt={alt} />
);

/** Columns of the question grid when it can't be measured (desktop layout). */
const GRID_COLUMNS = 5;

/** Blocks copy, cut, paste, context menu, drag and text selection in the exam. */
function useExamGuards() {
  useEffect(() => {
    const block = (event: Event) => event.preventDefault();
    const selectGuard = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea")) return;
      event.preventDefault();
    };
    const names = ["copy", "cut", "paste", "contextmenu", "dragstart", "drop"] as const;
    names.forEach((name) => document.addEventListener(name, block, true));
    document.addEventListener("selectstart", selectGuard, true);
    return () => {
      names.forEach((name) => document.removeEventListener(name, block, true));
      document.removeEventListener("selectstart", selectGuard, true);
    };
  }, []);
}

function useFullscreen() {
  const [on, setOn] = useState(
    () => typeof document !== "undefined" && Boolean(document.fullscreenElement),
  );
  const [supported] = useState(
    () => typeof document !== "undefined" && Boolean(document.fullscreenEnabled),
  );
  useEffect(() => {
    const update = () => setOn(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const enter = useCallback(() => {
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);
  return { on, supported, enter };
}

function ExamScreen({
  attempt,
  reviewing,
  onReview,
  onBack,
  onSubmitted,
  onForced,
  onTimeUp,
  onSessionEnded,
  exam,
  resumed,
}: Handlers & Context & { attempt: StationAttemptView }) {
  const t = stringsFor(attempt.language);
  const header: ExamHeader | null = attempt.exam ?? exam;
  const title = header ? pick(header.title, header.title_ar, attempt.language) : null;
  const ended = useCallback(
    (error: unknown) => onSessionEnded(stationOutcome(error, "exam").message),
    [onSessionEnded],
  );
  const session = useExamSession(attempt, { onEnded: ended, onExpired: onTimeUp });
  useExamGuards();
  const fullscreen = useFullscreen();

  // Spec 021: every exit of the page goes to the server; a counted exit with a
  // limit brings up the blocking dialog, and reaching the limit ends the exam.
  const [exitShown, setExitShown] = useState<ExitResult | null>(null);
  useExitReporter(
    attempt.attempt_id,
    {
      onResult: (result) => {
        if (result.forced) onForced(result.limit ?? result.used);
        else if (exitNeedsDialog(result)) setExitShown(result);
      },
      onSubmitted,
      onEnded: ended,
      beforeSend: session.saveBeforeExit,
    },
    thresholdMsOf(attempt.exit_rule),
  );

  const items = attempt.items;
  const ids = useMemo(() => items.map((item) => item.original_id), [items]);
  const passages = useMemo(
    () => new Map(attempt.passages.map((passage) => [passage.id, passage])),
    [attempt.passages],
  );
  const [index, setIndex] = useState(() => {
    const first = ids.findIndex(
      (id) => session.answers[id] === undefined || session.answers[id] === null,
    );
    return first < 0 ? 0 : first;
  });
  const item = items[Math.min(index, items.length - 1)];
  const passage = item?.passage_id ? passages.get(item.passage_id) : undefined;
  const cells = cellStates(ids, session.answers, session.flags);
  const summary = sheetSummary(ids, session.answers, session.flags);

  // ---- countdown: server deadline + monotonic clock -------------------------
  const [mono, setMono] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setMono(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = remainingMs(session.deadline, session.anchor, mono);
  const tone = timerTone(remaining);

  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<number | null>(remaining);
  useEffect(() => {
    const crossed = crossedMilestone(previous.current, remaining);
    previous.current = remaining;
    if (crossed && crossed !== "over") setAnnouncement(t.milestone[crossed] ?? "");
  }, [remaining, t]);

  const timeUpStarted = useRef(false);
  useEffect(() => {
    if (remaining !== 0 || timeUpStarted.current) return;
    timeUpStarted.current = true;
    void session.finishAtDeadline().finally(onTimeUp);
  }, [remaining, session, onTimeUp]);

  // Announce save trouble and recovery, not every save.
  const label = saveLabel(session.autosave);
  const lastLabel = useRef(label);
  useEffect(() => {
    const before = lastLabel.current;
    lastLabel.current = label;
    if (label === before) return;
    if (label === "offline" || label === "retrying" || label === "stopped")
      setAnnouncement(saveText(t, session.autosave));
    else if (label === "saved" && (before === "offline" || before === "retrying"))
      setAnnouncement(t.station.savedAgain);
  }, [label, session.autosave, t]);

  const go = (next: number) => {
    session.flush();
    setIndex(Math.max(0, Math.min(items.length - 1, next)));
    if (reviewing) onBack();
  };

  // ---- question grid keyboard --------------------------------------------------
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [focusIndex, setFocusIndex] = useState(index);
  useEffect(() => setFocusIndex(index), [index]);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // Follow the columns really on screen: the grid wraps narrower on a phone.
    const template = gridRef.current
      ? window.getComputedStyle(gridRef.current).gridTemplateColumns
      : null;
    const columns = gridColumnCount(template, GRID_COLUMNS);
    // Right to left: the next question is to the left.
    const key =
      t.dir === "rtl" && event.key === "ArrowLeft"
        ? "ArrowRight"
        : t.dir === "rtl" && event.key === "ArrowRight"
          ? "ArrowLeft"
          : event.key;
    const next = gridMove(focusIndex, key, items.length, columns);
    if (next === null) return;
    event.preventDefault();
    setFocusIndex(next);
    cellRefs.current[next]?.focus();
  };

  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await session.submit();
      onSubmitted();
    } catch (error) {
      const outcome = stationOutcome(error, "exam");
      if (outcome.action === "timeUp") onTimeUp();
      else if (outcome.action === "signIn") onSessionEnded(outcome.message);
      else setSubmitError(t.station.submitFailed(stationMessage(t, outcome.message)));
      setSubmitting(false);
    }
  };

  const flagged = item ? session.flags.includes(item.original_id) : false;
  const ends = clockText(session.deadline);
  const offline = label === "offline" || label === "retrying";
  const [welcome, setWelcome] = useState(resumed);
  // What the server had when the exam was resumed, not what was answered since.
  const [savedOnResume] = useState(() => summary.answered);

  return (
    <div className="xs-exam" data-tone={tone}>
      {exitShown && <ExitDialog t={t} result={exitShown} onContinue={() => setExitShown(null)} />}
      <header className="xs-exam-bar">
        <div className="xs-exam-name">
          <strong
            title={title?.text || undefined}
            lang={title?.lang}
            dir={title ? (title.lang === "ar" ? "rtl" : "ltr") : undefined}
          >
            {title?.text || t.station.yourExam}
          </strong>
          <span>
            {header?.level ? `${t.station.level(header.level)}${t.station.listSeparator}` : ""}
            {reviewing ? t.station.reviewingAnswers : t.station.questionOf(index + 1, items.length)}
          </span>
        </div>
        <p className="xs-save" data-state={label}>
          <span className="xs-save-dot" aria-hidden="true" />
          {saveText(t, session.autosave)}
        </p>
        {/* Spec 021: never pauses the timer; the dialog stays inside the page. */}
        <div className="xs-report">
          <ReportProblem
            where="exam"
            language={attempt.language}
            attemptId={attempt.attempt_id}
            questionNumber={reviewing ? null : index + 1}
            send={sendStationProblem}
            sendErrors={sendStationClientError(attempt.attempt_id)}
          />
        </div>
        <div
          className="xs-timer"
          role="timer"
          aria-label={spokenFor(t, remaining)}
          data-tone={tone}
        >
          <span className="xs-timer-label">{t.station.timeLeft}</span>
          <span className="xs-timer-value" dir="ltr">
            {formatCountdown(remaining)}
          </span>
          {ends && <span className="xs-timer-ends">{t.station.endsAt(ends)}</span>}
        </div>
      </header>

      {offline && (
        <div className="xs-offline" role="alert">
          <strong>{t.station.offlineStrong}</strong> {t.station.offlineBody}
        </div>
      )}
      {welcome && !offline && (
        <div className="xs-welcome" role="status">
          <span>{t.station.welcomeBack(savedOnResume, summary.total)}</span>
          <button type="button" className="xs-link" onClick={() => setWelcome(false)}>
            {t.station.continue}
          </button>
        </div>
      )}

      {fullscreen.supported && !fullscreen.on && (
        <div className="xs-fs-banner">
          <span>{t.station.fullscreenBest}</span>
          <button type="button" className="xs-secondary" onClick={fullscreen.enter}>
            {t.station.fullscreenReturn}
          </button>
        </div>
      )}

      <div className="xs-sr" aria-live="polite" role="status">
        {announcement}
      </div>

      <div className="xs-exam-body" data-passage={passage ? "yes" : undefined}>
        <nav className="xs-sheet" aria-label={t.station.questionsNav}>
          <h2 className="xs-sheet-title">{t.station.answerSheet}</h2>
          <p className="xs-sheet-count">
            {t.station.sheetCount(summary.answered, summary.total, summary.flagged)}
          </p>
          <div
            ref={gridRef}
            className="xs-grid"
            role="group"
            aria-label={t.station.questionGrid}
            onKeyDown={onGridKey}
          >
            {cells.map((cell, position) => (
              <button
                key={cell.id}
                ref={(node) => {
                  cellRefs.current[position] = node;
                }}
                type="button"
                className="xs-bubble"
                data-answered={cell.answered || undefined}
                data-flagged={cell.flagged || undefined}
                aria-current={position === index && !reviewing ? "step" : undefined}
                aria-label={t.station.cell(position + 1, cell.answered, cell.flagged)}
                tabIndex={position === focusIndex ? 0 : -1}
                onClick={() => go(position)}
              >
                {position + 1}
              </button>
            ))}
          </div>
          <ul className="xs-legend" aria-hidden="true">
            <li>
              <span className="xs-bubble xs-mini" data-answered /> {t.station.legendAnswered}
            </li>
            <li>
              <span className="xs-bubble xs-mini" /> {t.station.legendNotAnswered}
            </li>
            <li>
              <span className="xs-bubble xs-mini" data-flagged /> {t.station.legendFlagged}
            </li>
          </ul>
          {!reviewing && (
            <button
              type="button"
              className="xs-secondary xs-review-btn"
              onClick={() => {
                session.flush();
                onReview();
              }}
            >
              {t.station.reviewAndSubmit}
            </button>
          )}
        </nav>

        {reviewing ? (
          <section className="xs-question-paper" aria-labelledby="xs-review-title">
            <h1 id="xs-review-title" className="xs-title">
              {t.station.reviewAndSubmit}
            </h1>
            <p className="xs-lead">
              {summary.unanswered === 0
                ? t.station.allAnswered
                : t.station.unanswered(summary.unanswered)}
            </p>
            {summary.unanswered > 0 && (
              <ReviewList
                t={t}
                title={t.station.notAnswered}
                ids={summary.unansweredIds}
                order={ids}
                onOpen={go}
              />
            )}
            {summary.flagged > 0 && (
              <ReviewList
                t={t}
                title={t.station.flaggedForReview}
                ids={summary.flaggedIds}
                order={ids}
                onOpen={go}
              />
            )}
            {submitError && (
              <p className="xs-error" role="alert">
                {submitError}
              </p>
            )}
            {confirming ? (
              <div
                className="xs-confirm"
                role="alertdialog"
                aria-labelledby="xs-confirm-q"
                aria-describedby="xs-confirm-d"
              >
                <p id="xs-confirm-q" className="xs-confirm-q">
                  {t.station.submitNow}
                </p>
                <p id="xs-confirm-d">{t.station.cantChange}</p>
                <div className="xs-row">
                  <button
                    type="button"
                    className="xs-primary"
                    disabled={submitting}
                    onClick={() => void submit()}
                    autoFocus
                  >
                    {submitting ? t.station.submitting : t.station.yesSubmit}
                  </button>
                  <button
                    type="button"
                    className="xs-secondary"
                    disabled={submitting}
                    onClick={() => setConfirming(false)}
                  >
                    {t.station.notYet}
                  </button>
                </div>
              </div>
            ) : (
              <div className="xs-row">
                <button type="button" className="xs-primary" onClick={() => setConfirming(true)}>
                  {t.station.submitExam}
                </button>
                <button type="button" className="xs-secondary" onClick={onBack}>
                  {t.station.backToQuestions}
                </button>
              </div>
            )}
          </section>
        ) : item ? (
          <section className="xs-question-paper" aria-labelledby="xs-q-heading">
            {passage && (
              <div className="xs-passage-inline">
                <PassagePanel
                  text={passage.text}
                  language={attempt.language}
                  title={t.readingPassage}
                />
              </div>
            )}
            <QuestionBody
              key={item.original_id}
              item={item}
              value={session.answers[item.original_id] as string | number | null | undefined}
              onChange={(value) => session.answer(item.original_id, value)}
              language={attempt.language}
              t={t}
              renderFigure={renderFigure}
              heading={
                <h1 id="xs-q-heading" className="xs-q-heading">
                  {t.station.questionOf(index + 1, items.length)}
                  {sectionLabel(item.section) ? (
                    <span className="xs-q-section" dir="auto">
                      {sectionLabel(item.section)}
                    </span>
                  ) : null}
                </h1>
              }
            />
            <div className="xs-q-actions">
              <button
                type="button"
                className="xs-flag"
                aria-pressed={flagged}
                onClick={() => session.flag(item.original_id)}
              >
                {flagged ? t.station.flaggedForReview : t.station.flagForReview}
              </button>
              <div className="xs-row">
                <button
                  type="button"
                  className="xs-secondary"
                  disabled={index === 0}
                  onClick={() => go(index - 1)}
                >
                  {t.station.previous}
                </button>
                {index < items.length - 1 ? (
                  <button type="button" className="xs-primary" onClick={() => go(index + 1)}>
                    {t.station.next}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="xs-primary"
                    onClick={() => {
                      session.flush();
                      onReview();
                    }}
                  >
                    {t.station.reviewAndSubmit}
                  </button>
                )}
              </div>
            </div>
          </section>
        ) : (
          <p className="xs-quiet">{t.station.noQuestions}</p>
        )}

        {passage && !reviewing && (
          <aside className="xs-passage-pin">
            <PassagePanel
              text={passage.text}
              language={attempt.language}
              title={t.readingPassage}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

/**
 * Blocking dialog after a counted exit (spec 021). Modal: the exam behind it is
 * inert and focus stays inside; the timer keeps running. One button, Continue;
 * Escape does the same.
 */
function ExitDialog({
  t,
  result,
  onContinue,
}: {
  t: Strings;
  result: ExitResult;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const continueRef = useRef<HTMLButtonElement | null>(null);
  const text = exitDialogText(t, result);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="xs-exit-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="xs-exit-title"
      aria-describedby="xs-exit-body"
      dir={t.dir}
      lang={t.lang}
      onCancel={(event) => {
        event.preventDefault();
        onContinue();
      }}
      onKeyDown={(event) => {
        // One control: Tab never leaves the dialog (not even to the browser bar).
        if (event.key !== "Tab") return;
        event.preventDefault();
        continueRef.current?.focus();
      }}
    >
      <h2 id="xs-exit-title" className="xs-exit-title">
        {text.title}
      </h2>
      <div id="xs-exit-body">
        <p>{text.body}</p>
        {text.finalWarning && <p className="xs-exit-final">{text.finalWarning}</p>}
      </div>
      <div className="xs-row">
        <button
          ref={continueRef}
          type="button"
          className="xs-primary"
          autoFocus
          onClick={onContinue}
        >
          {t.exits.continue}
        </button>
      </div>
    </dialog>
  );
}

function ReviewList({
  t,
  title,
  ids,
  order,
  onOpen,
}: {
  t: Strings;
  title: string;
  ids: string[];
  order: string[];
  onOpen: (index: number) => void;
}) {
  return (
    <div className="xs-review-group">
      <h2>{title}</h2>
      <ul>
        {ids.map((id) => {
          const position = order.indexOf(id);
          return (
            <li key={id}>
              <button type="button" className="xs-chip" onClick={() => onOpen(position)}>
                {t.station.questionN(position + 1)}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function clockTime(ms: number) {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
