// E5 (open track): questionnaires, conduct papers and check-ins, including the
// private wellbeing check-in. Built on the existing `/hci/me/assignments`
// attempt engine (start, autosave, submit, withdraw, figures) with the shared
// question renderer for passages, tables, worded scales, N/A and Arabic.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Assignment } from "@/features/hci/model/delivery";
import { DimensionResults } from "@/features/hci/components/EmployeeDevelopment";
import type { AssessmentKind, Language } from "../../model/contracts";
import {
  closesText,
  kindName,
  pausesCapture,
  type CapturePauseReason,
  type PlayerItem,
  type PlayerPassage,
} from "../../model/employeeAssessments";
import { initialLanguage, languageName } from "../../model/employeeLanguage";
import { sheetSummary } from "../../model/stationAnswers";
import {
  anchorFromServer,
  crossedMilestone,
  formatCountdown,
  milestoneMessage,
  remainingMs,
  spokenRemaining,
  timerTone,
} from "../../model/stationClock";
import { clockText } from "../../model/stationView";
import {
  errorText,
  participantAccessDenied,
  useAssessmentEditor,
  useCapturePause,
  useOwnAssessment,
  useOwnFigure,
  useParticipantActions,
  useUnsavedChanges,
} from "../../queries/employee";
import { PassagePanel, QuestionBody } from "../station/QuestionBody";
import { CapturePauseNotice } from "./CapturePauseNotice";
import { Card, Chip, Failed, Pending } from "./EmployeeParts";

type Props = {
  token: string;
  id: string;
  assessment: AssessmentKind | null;
  /** From the open list: check-ins and wellbeing pause tracker screenshots. */
  pause: CapturePauseReason | null;
  onClose: () => void;
};

export default function EmployeePlayer({ token, id, assessment, pause, onClose }: Props) {
  const capture = useCapturePause(token, pause ?? pausesCapture(assessment));
  const query = useOwnAssessment(token, id);
  const [reset, setReset] = useState(0);

  const back = (
    <button type="button" className="ea-button-ghost" onClick={onClose}>
      Back to my assessments
    </button>
  );

  if (query.isPending)
    return (
      <Card title="Opening…" action={back}>
        <Pending label="Loading the assessment…" />
      </Card>
    );
  if (!query.data || participantAccessDenied(query.error))
    return (
      <Card title="This assessment didn't open" action={back}>
        <Failed message={errorText(query.error)} onRetry={() => void query.refetch()} />
      </Card>
    );

  // Check-in questions show only once his desktop confirms the pause.
  if (capture.gate === "waiting" || capture.gate === "limit")
    return (
      <Card title={query.data.title} action={back}>
        <CapturePauseNotice
          gate={capture.gate}
          capSeconds={capture.capSeconds}
          saved="Answers already saved are kept."
        />
      </Card>
    );

  return (
    <Player
      key={`${id}:${query.data.status}:${reset}`}
      token={token}
      initial={query.data}
      assessment={assessment}
      pausing={Boolean(pause ?? pausesCapture(assessment))}
      refreshFailed={query.isError}
      onClose={onClose}
      onChanged={() => void query.refetch()}
      onReload={() =>
        void query.refetch().then((result) => {
          if (!result.isError) setReset((value) => value + 1);
        })
      }
    />
  );
}

function Player({
  token,
  initial,
  assessment,
  pausing,
  refreshFailed,
  onClose,
  onChanged,
  onReload,
}: {
  token: string;
  initial: Assignment;
  assessment: AssessmentKind | null;
  pausing: boolean;
  refreshFailed: boolean;
  onClose: () => void;
  onChanged: () => void;
  onReload: () => void;
}) {
  const write = useParticipantActions(token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: "start" | "withdraw", body: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await write(initial.id, action, { expected_revision: initial.revision, ...body });
      onChanged();
    } catch (failure) {
      setError(errorText(failure, "That didn't work. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const heading = (
    <div className="flex flex-wrap items-center gap-2">
      <span>{initial.title}</span>
      {assessment && <Chip>{kindName(assessment)}</Chip>}
    </div>
  );
  const back = (
    <button type="button" className="ea-button-ghost" onClick={onClose} disabled={busy}>
      Back to my assessments
    </button>
  );

  return (
    <div className="space-y-3">
      <Card
        title={heading}
        labelledBy="ea-player-title"
        description={closesText(initial.closes_at, Date.now())}
        action={back}
      >
        {refreshFailed && (
          <p role="alert" className="px-3.5 pt-2 text-[12px] text-ew-warn">
            Couldn't refresh this assessment. Your answers on this page are kept.
          </p>
        )}
        {initial.purpose && (
          <p className="max-w-[72ch] px-3.5 pt-3 text-[12.5px] text-ew-ink-2">{initial.purpose}</p>
        )}
        {initial.privacy_notice && <p className="ea-notice">{initial.privacy_notice}</p>}
        {initial.care_support_contact && (
          <p className="ea-notice ea-notice-calm">{initial.care_support_contact}</p>
        )}
        {pausing && (
          <p className="px-3.5 pb-3 text-[11.5px] text-ew-muted">
            Tracker screenshots are paused while this is open.
          </p>
        )}
        {error && (
          <p role="alert" className="px-3.5 pb-3 text-[12px] text-ew-bad">
            {error}
          </p>
        )}
      </Card>

      {initial.status === "assigned" && (
        <StartPanel
          initial={initial}
          busy={busy}
          onStart={(body) => void act("start", body)}
          onDecline={() => void act("withdraw")}
        />
      )}
      {initial.status === "in_progress" && (
        <Answering
          token={token}
          initial={initial}
          busy={busy}
          setBusy={setBusy}
          onChanged={onChanged}
          onReload={onReload}
          // Saves raise the revision, so withdraw with the editor's latest one.
          onWithdraw={(revision) => void act("withdraw", { expected_revision: revision })}
        />
      )}
      {initial.status === "submitted" && (
        <Card title="Submitted">
          <div className="px-3.5 py-3 text-[12.5px] text-ew-ink-2">
            <p>Your answers are submitted and can no longer be changed.</p>
            {initial.result ? (
              <div className="mt-3">
                <DimensionResults result={initial.result} />
              </div>
            ) : (
              <p className="mt-1 text-ew-muted">
                Results for this one are not shared with you, or are still being reviewed.
              </p>
            )}
          </div>
        </Card>
      )}
      {initial.status === "withdrawn" && (
        <Card>
          <p className="px-3.5 py-4 text-[12.5px] text-ew-ink-2">
            You withdrew. Your saved answers were removed.
          </p>
        </Card>
      )}
    </div>
  );
}

function StartPanel({
  initial,
  busy,
  onStart,
  onDecline,
}: {
  initial: Assignment;
  busy: boolean;
  onStart: (body: Record<string, unknown>) => void;
  onDecline: () => void;
}) {
  const languages = (
    initial.available_languages?.length ? initial.available_languages : ["en"]
  ) as Language[];
  const [language, setLanguage] = useState<Language | null>(() => initialLanguage(languages, null));
  const [consent, setConsent] = useState(false);
  const [capture, setCapture] = useState(initial.capture_notice_accepted ?? false);
  const [declining, setDeclining] = useState(false);
  const restricted = initial.classification === "restricted";
  const paused = initial.collection_enabled === false;

  return (
    <Card title="Before you begin" labelledBy="ea-start-title">
      <div className="space-y-3 px-3.5 py-3 text-[12.5px] text-ew-ink-2">
        {initial.instructions && (
          <p className="max-w-[72ch] whitespace-pre-wrap">{initial.instructions}</p>
        )}
        <p>
          {initial.duration_minutes
            ? `Time limit: ${initial.duration_minutes} minutes once you start.`
            : "No time limit. Your answers save as you go, so you can come back later."}
        </p>
        {languages.length > 1 && (
          <fieldset>
            <legend className="font-semibold">Language (chosen once for this assessment)</legend>
            <div className="ea-toggle mt-1.5" role="radiogroup" aria-label="Language">
              {languages.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={language === option}
                  lang={option}
                  onClick={() => setLanguage(option)}
                >
                  {languageName(option)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {initial.consent_text && (
          <p className="max-w-[72ch] whitespace-pre-wrap">{initial.consent_text}</p>
        )}
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />
          <span>I understand the purpose and agree to take part.</span>
        </label>
        {restricted && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={capture}
              onChange={(event) => setCapture(event.target.checked)}
            />
            <span>I understand my answers are linked to my profile.</span>
          </label>
        )}
        {paused && (
          <p role="status" className="text-ew-warn">
            Collection is paused for now. You can come back later.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            className="ea-button"
            disabled={busy || paused || !consent || !language || (restricted && !capture)}
            onClick={() => onStart({ consent, language, capture_notice_accepted: capture })}
          >
            {busy ? "Starting…" : "Start"}
          </button>
          {declining ? (
            <>
              <span>Decline this one?</span>
              <button
                type="button"
                className="ea-button-danger"
                disabled={busy}
                onClick={onDecline}
              >
                Yes, decline
              </button>
              <button type="button" className="ea-button-ghost" onClick={() => setDeclining(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button
              type="button"
              className="ea-button-ghost"
              disabled={busy}
              onClick={() => setDeclining(true)}
            >
              Decline
            </button>
          )}
        </div>
      </div>
    </Card>
  );
}

function PlayerFigure({
  token,
  id,
  asset,
  alt,
}: {
  token: string;
  id: string;
  asset: string;
  alt: string;
}) {
  const query = useOwnFigure(token, id, asset);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  if (query.isError)
    return (
      <span role="alert" className="text-[12px] text-ew-bad">
        The image didn't load.{" "}
        <button type="button" className="ea-inline-link" onClick={() => void query.refetch()}>
          Try again
        </button>
      </span>
    );
  if (!url)
    return (
      <span role="status" className="text-[12px] text-ew-muted">
        Loading image…
      </span>
    );
  return <img src={url} alt={alt} />;
}

function Answering({
  token,
  initial,
  busy,
  setBusy,
  onChanged,
  onReload,
  onWithdraw,
}: {
  token: string;
  initial: Assignment;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onChanged: () => void;
  onReload: () => void;
  onWithdraw: (revision: number) => void;
}) {
  const editor = useAssessmentEditor(token, initial);
  useUnsavedChanges(editor.dirty);
  const remaining = useCountdown(initial.deadline, initial.server_time);
  const expired = remaining === 0;
  const items = useMemo(() => (initial.items ?? []) as unknown as PlayerItem[], [initial.items]);
  const passages = useMemo(() => {
    const list = (initial as Assignment & { passages?: PlayerPassage[] }).passages ?? [];
    return new Map(list.map((passage) => [passage.id, passage]));
  }, [initial]);
  const language: Language | null = initial.language ?? null;
  const ids = useMemo(() => items.map((item) => item.original_id), [items]);
  const [index, setIndex] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const summary = sheetSummary(ids, editor.answers, []);
  const item = items[index];
  const passage = item?.passage_id ? passages.get(item.passage_id) : undefined;
  const passageText = passage ? (language === "ar" && passage.text_ar) || passage.text : "";
  const locked = busy || initial.collection_enabled === false || expired;

  const go = (next: number) => {
    if (editor.dirty) void editor.persist().catch(() => undefined);
    setReviewing(false);
    setIndex(Math.max(0, Math.min(items.length - 1, next)));
  };

  const submit = () => {
    setBusy(true);
    void editor
      .persist(true)
      .then(onChanged)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  const saveText =
    editor.status === "saving"
      ? "Saving…"
      : editor.status === "conflict"
        ? "These answers changed somewhere else."
        : editor.status === "error"
          ? `Not saved yet. ${editor.message}`
          : editor.dirty
            ? "Not saved yet"
            : "Saved";

  return (
    <Card
      title={reviewing ? "Check your answers" : `Question ${index + 1} of ${items.length}`}
      labelledBy="ea-answer-title"
      description={`${summary.answered} of ${summary.total} answered`}
      action={
        <p
          className="text-[11.5px] font-semibold"
          role={editor.status === "error" || editor.status === "conflict" ? "alert" : "status"}
          data-state={editor.status}
        >
          <span
            className={
              editor.status === "error" || editor.status === "conflict"
                ? "text-ew-bad"
                : editor.dirty
                  ? "text-ew-warn"
                  : "text-ew-ok"
            }
          >
            {saveText}
          </span>
          {editor.status === "conflict" && (
            <button type="button" className="ea-inline-link ms-2" onClick={onReload}>
              Load the saved version
            </button>
          )}
          {editor.status === "error" && (
            <button
              type="button"
              className="ea-inline-link ms-2"
              onClick={() => void editor.persist().catch(() => undefined)}
            >
              Try again
            </button>
          )}
        </p>
      }
    >
      {/* Only a timed paper shows a countdown; an untimed one just closes on
          its date (shown in the header), and answering still locks then. */}
      {Boolean(initial.duration_minutes) && initial.deadline && remaining !== null && (
        <OpenTimer remaining={remaining} deadline={initial.deadline} />
      )}
      <progress
        className="ea-progress"
        value={reviewing ? items.length : index + 1}
        max={Math.max(1, items.length)}
        aria-label="Progress"
      />
      {reviewing ? (
        <div className="space-y-3 px-3.5 py-3 text-[12.5px] text-ew-ink-2">
          <p>
            {summary.unanswered === 0
              ? "You have answered every question."
              : `${summary.unanswered} not answered yet. You can still submit; unanswered questions are left out.`}
          </p>
          {summary.unanswered > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Not answered">
              {summary.unansweredIds.map((questionId) => {
                const position = ids.indexOf(questionId);
                return (
                  <li key={questionId}>
                    <button type="button" className="ea-chip-button" onClick={() => go(position)}>
                      Question {position + 1}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {confirming ? (
            <div
              className="flex flex-wrap items-center gap-2 rounded-md border border-ew-line bg-ew-bg-2 px-3 py-2"
              role="alertdialog"
              aria-label="Confirm submission"
            >
              <span className="font-semibold text-ew-ink">
                Submit now? You can't change your answers after this.
              </span>
              <button
                type="button"
                className="ea-button"
                disabled={locked || editor.status === "conflict"}
                onClick={submit}
              >
                {busy ? "Submitting…" : "Yes, submit"}
              </button>
              <button
                type="button"
                className="ea-button-ghost"
                onClick={() => setConfirming(false)}
              >
                Not yet
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="ea-button"
                disabled={locked}
                onClick={() => setConfirming(true)}
              >
                Submit
              </button>
              <button type="button" className="ea-button-ghost" onClick={() => setReviewing(false)}>
                Back to the questions
              </button>
            </div>
          )}
        </div>
      ) : item ? (
        <div className="ea-player px-3.5 py-3.5">
          {passage && (
            <div className="ea-passage">
              <PassagePanel text={passageText} language={language} />
            </div>
          )}
          <QuestionBody
            key={item.original_id}
            item={item}
            value={editor.answers[item.original_id]}
            onChange={(value) => editor.answer(item.original_id, value)}
            language={language}
            disabled={locked}
            renderFigure={(asset, alt) => (
              <PlayerFigure token={token} id={initial.id} asset={asset} alt={alt} />
            )}
            heading={item.section ? <p className="ea-q-section">{item.section}</p> : undefined}
          />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ew-line pt-3">
            <button
              type="button"
              className="ea-button-ghost"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              Previous
            </button>
            {index < items.length - 1 ? (
              <button type="button" className="ea-button" onClick={() => go(index + 1)}>
                Next
              </button>
            ) : (
              <button
                type="button"
                className="ea-button"
                onClick={() => {
                  if (editor.dirty) void editor.persist().catch(() => undefined);
                  setReviewing(true);
                }}
              >
                Check and submit
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="px-3.5 py-4 text-[12.5px] text-ew-muted">
          This assessment has no questions yet.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-ew-line px-3.5 py-2 text-[11.5px]">
        {withdrawing ? (
          <>
            <span className="text-ew-ink-2">Withdraw and remove your saved answers?</span>
            <button
              type="button"
              className="ea-button-danger"
              disabled={busy}
              onClick={() => onWithdraw(editor.revision.current)}
            >
              Yes, withdraw
            </button>
            <button type="button" className="ea-button-ghost" onClick={() => setWithdrawing(false)}>
              Keep going
            </button>
          </>
        ) : (
          <button type="button" className="ea-inline-link" onClick={() => setWithdrawing(true)}>
            Withdraw from this assessment
          </button>
        )}
      </div>
    </Card>
  );
}

/** Milliseconds left before the server deadline, measured with a monotonic clock. */
function useCountdown(deadline: string | null, serverTime: string) {
  const anchor = useMemo(() => anchorFromServer(serverTime, performance.now()), [serverTime]);
  const [mono, setMono] = useState(() => performance.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setInterval(() => setMono(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  return deadline ? remainingMs(deadline, anchor, mono) : null;
}

/** The timed questionnaire's countdown: calm until 5 minutes, then louder. */
function OpenTimer({ remaining, deadline }: { remaining: number; deadline: string }) {
  const tone = timerTone(remaining);
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<number | null>(remaining);
  useEffect(() => {
    const crossed = crossedMilestone(previous.current, remaining);
    previous.current = remaining;
    if (crossed) setAnnouncement(milestoneMessage(crossed));
  }, [remaining]);
  const ends = clockText(deadline);
  return (
    <div className="ea-timer" data-tone={tone}>
      <div role="timer" aria-label={spokenRemaining(remaining)} className="ea-timer-clock">
        <span className="ea-timer-label">Time left</span>
        <span className="ea-timer-value">{formatCountdown(remaining)}</span>
      </div>
      <p className="ea-timer-note">
        {tone === "over"
          ? "Time is up. Your saved answers are kept, and answering is closed."
          : `The timer doesn't pause${ends ? `. It ends at ${ends}` : ""}. Your answers save as you go.`}
      </p>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
