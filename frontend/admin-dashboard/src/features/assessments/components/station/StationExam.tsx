// X4 exam and X5 review. One question at a time, an answer-sheet grid, a big
// server-driven countdown, a pinned passage and an honest save state.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  clockText,
  examLine,
  type StationAttemptView,
  type StationExamHeader,
} from "../../model/stationView";
import {
  crossedMilestone,
  formatCountdown,
  milestoneMessage,
  remainingMs,
  spokenRemaining,
  timerTone,
} from "../../model/stationClock";
import {
  cellLabel,
  cellStates,
  gridColumnCount,
  gridMove,
  sheetSummary,
} from "../../model/stationAnswers";
import { saveLabel, saveMessage } from "../../model/stationAutosave";
import {
  stationOutcome,
  useExamSession,
  useStationAttempt,
  useStationFigure,
} from "../../queries/station";
import { PassagePanel, QuestionBody } from "./QuestionBody";

type Handlers = {
  reviewing: boolean;
  onReview: () => void;
  onBack: () => void;
  onSubmitted: () => void;
  onTimeUp: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
};

type Context = {
  /** The exam as named before the attempt loaded (code or resume). */
  exam: StationExamHeader | null;
  /** Reached by signing in again while the exam was running. */
  resumed: boolean;
};

export function StationExam(props: Handlers & Context) {
  const attempt = useStationAttempt();
  const { onSessionEnded, onDevice, onTimeUp, onSubmitted } = props;
  const failure = attempt.error;

  useEffect(() => {
    if (!failure) return;
    const outcome = stationOutcome(failure, "exam");
    if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "pairing" || outcome.action === "disabled")
      onDevice(outcome.action);
    else if (outcome.action === "timeUp") onTimeUp();
  }, [failure, onSessionEnded, onDevice, onTimeUp]);

  useEffect(() => {
    if (attempt.data?.status === "submitted") onSubmitted();
  }, [attempt.data?.status, onSubmitted]);

  if (attempt.isPending)
    return (
      <p className="xs-quiet" role="status">
        Loading your exam…
      </p>
    );
  if (attempt.isError || !attempt.data)
    return (
      <section className="xs-paper xs-narrow" aria-labelledby="xs-load-title">
        <h1 id="xs-load-title" className="xs-title">
          Your exam didn't load
        </h1>
        <p className="xs-lead">
          {stationOutcome(failure, "exam").message} Your saved answers are safe on the server and
          the timer keeps running, so try again now.
        </p>
        <button type="button" className="xs-primary" onClick={() => void attempt.refetch()}>
          Try again
        </button>
      </section>
    );
  if (attempt.data.status !== "in_progress")
    return (
      <p className="xs-quiet" role="status">
        One moment…
      </p>
    );
  return <ExamScreen key={attempt.data.attempt_id} attempt={attempt.data} {...props} />;
}

function StationFigure({ assetId, alt }: { assetId: string; alt: string }) {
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
        The image didn't load.{" "}
        <button type="button" className="xs-link" onClick={() => void figure.refetch()}>
          Try again
        </button>
      </span>
    );
  if (!url)
    return (
      <span className="xs-figure-wait" role="status">
        Loading image…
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
  onTimeUp,
  onSessionEnded,
  onDevice,
  exam,
  resumed,
}: Handlers & Context & { attempt: StationAttemptView }) {
  const header = attempt.exam ?? exam;
  const ended = useCallback(
    (error: unknown) => {
      const outcome = stationOutcome(error, "exam");
      if (outcome.action === "pairing" || outcome.action === "disabled") onDevice(outcome.action);
      else onSessionEnded(outcome.message);
    },
    [onDevice, onSessionEnded],
  );
  const session = useExamSession(attempt, { onEnded: ended, onExpired: onTimeUp });
  useExamGuards();
  const fullscreen = useFullscreen();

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
    if (crossed && crossed !== "over") setAnnouncement(milestoneMessage(crossed));
  }, [remaining]);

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
      setAnnouncement(saveMessage(session.autosave, clockTime));
    else if (label === "saved" && (before === "offline" || before === "retrying"))
      setAnnouncement("Your answers are saved again.");
  }, [label, session.autosave]);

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
    const next = gridMove(focusIndex, event.key, items.length, columns);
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
      else if (outcome.action === "pairing" || outcome.action === "disabled")
        onDevice(outcome.action);
      else
        setSubmitError(
          `Your exam isn't submitted yet. ${outcome.message} Your answers are still on this screen.`,
        );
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
      <header className="xs-exam-bar">
        <div className="xs-exam-name">
          <strong title={header ? examLine(header) : undefined}>
            {header?.title || "Your exam"}
          </strong>
          <span>
            {header?.level ? `Level ${header.level}, ` : ""}
            {reviewing ? "reviewing answers" : `question ${index + 1} of ${items.length}`}
          </span>
        </div>
        <p className="xs-save" data-state={label}>
          <span className="xs-save-dot" aria-hidden="true" />
          {saveMessage(session.autosave, clockTime)}
        </p>
        <div
          className="xs-timer"
          role="timer"
          aria-label={spokenRemaining(remaining)}
          data-tone={tone}
        >
          <span className="xs-timer-label">Time left</span>
          <span className="xs-timer-value">{formatCountdown(remaining)}</span>
          {ends && <span className="xs-timer-ends">Ends at {ends}</span>}
        </div>
      </header>

      {offline && (
        <div className="xs-offline" role="alert">
          <strong>Your latest answers aren't saved yet.</strong> Keep going: they stay on this
          screen and save as soon as the connection is back. The timer keeps running either way.
        </div>
      )}
      {welcome && !offline && (
        <div className="xs-welcome" role="status">
          <span>
            Welcome back. Your exam kept running while you were away. {savedOnResume} of{" "}
            {summary.total} answers were saved.
          </span>
          <button type="button" className="xs-link" onClick={() => setWelcome(false)}>
            Continue
          </button>
        </div>
      )}

      {fullscreen.supported && !fullscreen.on && (
        <div className="xs-fs-banner">
          <span>The exam works best in full screen.</span>
          <button type="button" className="xs-secondary" onClick={fullscreen.enter}>
            Return to full screen
          </button>
        </div>
      )}

      <div className="xs-sr" aria-live="polite" role="status">
        {announcement}
      </div>

      <div className="xs-exam-body" data-passage={passage ? "yes" : undefined}>
        <nav className="xs-sheet" aria-label="Questions">
          <h2 className="xs-sheet-title">Answer sheet</h2>
          <p className="xs-sheet-count">
            {summary.answered} of {summary.total} answered
            {summary.flagged ? `, ${summary.flagged} flagged` : ""}
          </p>
          <div
            ref={gridRef}
            className="xs-grid"
            role="group"
            aria-label="Question grid"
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
                aria-label={cellLabel(position, cell)}
                tabIndex={position === focusIndex ? 0 : -1}
                onClick={() => go(position)}
              >
                {position + 1}
              </button>
            ))}
          </div>
          <ul className="xs-legend" aria-hidden="true">
            <li>
              <span className="xs-bubble xs-mini" data-answered /> Answered
            </li>
            <li>
              <span className="xs-bubble xs-mini" /> Not answered
            </li>
            <li>
              <span className="xs-bubble xs-mini" data-flagged /> Flagged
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
              Review and submit
            </button>
          )}
        </nav>

        {reviewing ? (
          <section className="xs-question-paper" aria-labelledby="xs-review-title">
            <h1 id="xs-review-title" className="xs-title">
              Review and submit
            </h1>
            <p className="xs-lead">
              {summary.unanswered === 0
                ? "You have answered every question."
                : `${summary.unanswered} ${summary.unanswered === 1 ? "question is" : "questions are"} not answered. Unanswered questions score nothing.`}
            </p>
            {summary.unanswered > 0 && (
              <ReviewList
                title="Not answered"
                ids={summary.unansweredIds}
                order={ids}
                onOpen={go}
              />
            )}
            {summary.flagged > 0 && (
              <ReviewList
                title="Flagged for review"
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
                  Submit your exam now?
                </p>
                <p id="xs-confirm-d">You can't change your answers after this.</p>
                <div className="xs-row">
                  <button
                    type="button"
                    className="xs-primary"
                    disabled={submitting}
                    onClick={() => void submit()}
                    autoFocus
                  >
                    {submitting ? "Submitting…" : "Yes, submit"}
                  </button>
                  <button
                    type="button"
                    className="xs-secondary"
                    disabled={submitting}
                    onClick={() => setConfirming(false)}
                  >
                    Not yet
                  </button>
                </div>
              </div>
            ) : (
              <div className="xs-row">
                <button type="button" className="xs-primary" onClick={() => setConfirming(true)}>
                  Submit exam
                </button>
                <button type="button" className="xs-secondary" onClick={onBack}>
                  Back to questions
                </button>
              </div>
            )}
          </section>
        ) : item ? (
          <section className="xs-question-paper" aria-labelledby="xs-q-heading">
            {passage && (
              <div className="xs-passage-inline">
                <PassagePanel text={passage.text} language={attempt.language} />
              </div>
            )}
            <QuestionBody
              key={item.original_id}
              item={item}
              value={session.answers[item.original_id] as string | number | null | undefined}
              onChange={(value) => session.answer(item.original_id, value)}
              language={attempt.language}
              renderFigure={renderFigure}
              heading={
                <h1 id="xs-q-heading" className="xs-q-heading">
                  Question {index + 1} of {items.length}
                  {item.section ? <span className="xs-q-section">{item.section}</span> : null}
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
                {flagged ? "Flagged for review" : "Flag for review"}
              </button>
              <div className="xs-row">
                <button
                  type="button"
                  className="xs-secondary"
                  disabled={index === 0}
                  onClick={() => go(index - 1)}
                >
                  Previous
                </button>
                {index < items.length - 1 ? (
                  <button type="button" className="xs-primary" onClick={() => go(index + 1)}>
                    Next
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
                    Review and submit
                  </button>
                )}
              </div>
            </div>
          </section>
        ) : (
          <p className="xs-quiet">This exam has no questions. Ask HR for help.</p>
        )}

        {passage && !reviewing && (
          <aside className="xs-passage-pin">
            <PassagePanel text={passage.text} language={attempt.language} />
          </aside>
        )}
      </div>
    </div>
  );
}

function ReviewList({
  title,
  ids,
  order,
  onOpen,
}: {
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
                Question {position + 1}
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
