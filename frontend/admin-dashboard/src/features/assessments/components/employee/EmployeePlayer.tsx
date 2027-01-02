// E5 (open track): questionnaires, conduct papers and check-ins, including the
// private wellbeing check-in. Built on the existing `/hci/me/assignments`
// attempt engine (start, autosave, submit, withdraw, figures) with the shared
// question renderer for passages, tables, worded scales, N/A and Arabic.
//
// Language: the whole player follows the employee's choice. Before he starts,
// the choice on "Before you begin" switches the page at once; after he starts,
// the attempt's language does. Every string comes from i18n/en.ts or ar.ts.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Assignment, DimensionResult } from "@/features/hci/model/delivery";
import { closesFor, pick, spokenFor, stringsFor, type Strings } from "../../i18n";
import type { AssessmentKind, Language } from "../../model/contracts";
import {
  capMinutes,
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
  remainingMs,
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
import { ReportProblem } from "../station/ReportProblem";
import { portalProblemSender } from "../../queries/problem-reports";
import { CapturePauseNotice } from "./CapturePauseNotice";
import { Localized, PlayerFrame } from "./PlayerFrame";
import { sectionLabel } from "../../model/choice-display";

type Props = {
  token: string;
  id: string;
  assessment: AssessmentKind | null;
  /** From the open list: check-ins and wellbeing pause tracker screenshots. */
  pause: CapturePauseReason | null;
  onClose: () => void;
};

type FrameProps = Omit<Parameters<typeof PlayerFrame>[0], "children">;

/** Server error text is English; an Arabic page shows a plain Arabic sentence. */
const failureText = (t: Strings, error: unknown) =>
  t.lang === "ar" ? t.actionFailed : errorText(error, t.actionFailed);

export default function EmployeePlayer({ token, id, assessment, pause, onClose }: Props) {
  const capture = useCapturePause(token, pause ?? pausesCapture(assessment), id);
  const query = useOwnAssessment(token, id);
  const [reset, setReset] = useState(0);
  // The language picked on "Before you begin" switches the page before start.
  const [chosen, setChosen] = useState<Language | null>(null);
  const available = query.data?.available_languages as Language[] | undefined;
  const language: Language | null =
    (query.data?.language as Language | null | undefined) ??
    chosen ??
    initialLanguage(available, null);
  const t = stringsFor(language);

  if (query.isPending)
    return (
      <PlayerFrame t={t} title={t.opening} onBack={onClose} labelledBy="ea-player-title">
        <p role="status" className="ea-quiet">
          {t.loading}
        </p>
      </PlayerFrame>
    );
  if (!query.data || participantAccessDenied(query.error))
    return (
      <PlayerFrame t={t} title={t.didNotOpen} onBack={onClose} labelledBy="ea-player-title">
        <div role="alert" className="ea-failed">
          <span>{failureText(t, query.error)}</span>
          <button type="button" className="ea-button-ghost" onClick={() => void query.refetch()}>
            {t.tryAgain}
          </button>
        </div>
      </PlayerFrame>
    );

  const title = pick(query.data.title, query.data.title_ar, language);
  // Check-in questions show only once his desktop confirms the pause.
  if (capture.gate === "waiting" || capture.gate === "limit")
    return (
      <PlayerFrame
        t={t}
        title={title.text}
        titleLang={title.lang}
        onBack={onClose}
        labelledBy="ea-player-title"
      >
        <CapturePauseNotice
          t={t}
          gate={capture.gate}
          minutes={capture.capSeconds ? capMinutes(capture.capSeconds) : null}
          saved={t.pauseSavedPlayer}
        />
      </PlayerFrame>
    );

  return (
    <Player
      key={`${id}:${query.data.status}:${reset}`}
      token={token}
      initial={query.data}
      assessment={assessment}
      language={language}
      onLanguage={setChosen}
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
  language,
  onLanguage,
  pausing,
  refreshFailed,
  onClose,
  onChanged,
  onReload,
}: {
  token: string;
  initial: Assignment;
  assessment: AssessmentKind | null;
  language: Language | null;
  onLanguage: (language: Language) => void;
  pausing: boolean;
  refreshFailed: boolean;
  onClose: () => void;
  onChanged: () => void;
  onReload: () => void;
}) {
  const t = stringsFor(language);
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
      setError(failureText(t, failure));
    } finally {
      setBusy(false);
    }
  };

  const title = pick(initial.title, initial.title_ar, language);
  const purpose =
    (assessment && t.purpose[assessment]) ||
    pick(initial.purpose, initial.purpose_ar, language).text;
  const notice = pick(initial.privacy_notice, initial.privacy_notice_ar, language);
  const frame: FrameProps = {
    t,
    title: title.text,
    titleLang: title.lang,
    kind: assessment ? t.kind[assessment] : null,
    purpose,
    onBack: onClose,
    backDisabled: busy,
    labelledBy: "ea-player-title",
  };
  const notes = (
    <>
      {refreshFailed && (
        <p role="alert" className="ea-line ea-warn">
          {t.refreshFailed}
        </p>
      )}
      {error && (
        <p role="alert" className="ea-line ea-bad">
          {error}
        </p>
      )}
    </>
  );

  if (initial.status === "in_progress")
    return (
      <Answering
        token={token}
        initial={initial}
        language={(initial.language as Language | null | undefined) ?? language}
        frame={frame}
        notes={notes}
        busy={busy}
        setBusy={setBusy}
        onChanged={onChanged}
        onReload={onReload}
        // Saves raise the revision, so withdraw with the editor's latest one.
        onWithdraw={(revision) => void act("withdraw", { expected_revision: revision })}
      />
    );

  return (
    <PlayerFrame {...frame} meta={<span>{closesFor(t, initial.closes_at, Date.now())}</span>}>
      {notes}
      {initial.status === "assigned" && (
        <StartPanel
          t={t}
          initial={initial}
          language={language}
          onLanguage={onLanguage}
          notice={notice}
          pausing={pausing}
          busy={busy}
          onStart={(body) => void act("start", body)}
          onDecline={() => void act("withdraw")}
        />
      )}
      {initial.status === "submitted" && (
        <div className="ea-done" role="status">
          <h3>{t.submittedTitle}</h3>
          <p>{t.submittedBody}</p>
          {initial.result ? (
            <Results t={t} result={initial.result} items={initial.items} language={language} />
          ) : (
            <p className="ea-quiet">{t.resultsHidden}</p>
          )}
        </div>
      )}
      {initial.status === "withdrawn" && <p className="ea-quiet">{t.withdrawnBody}</p>}
    </PlayerFrame>
  );
}

function StartPanel({
  t,
  initial,
  language,
  onLanguage,
  notice,
  pausing,
  busy,
  onStart,
  onDecline,
}: {
  t: Strings;
  initial: Assignment;
  language: Language | null;
  onLanguage: (language: Language) => void;
  notice: { text: string; fallback: boolean };
  pausing: boolean;
  busy: boolean;
  onStart: (body: Record<string, unknown>) => void;
  onDecline: () => void;
}) {
  const languages = (
    initial.available_languages?.length ? initial.available_languages : ["en"]
  ) as Language[];
  const [consent, setConsent] = useState(false);
  const [capture, setCapture] = useState(initial.capture_notice_accepted ?? false);
  const [declining, setDeclining] = useState(false);
  const restricted = initial.classification === "restricted";
  const paused = initial.collection_enabled === false;
  const instructions = pick(initial.instructions, initial.instructions_ar, language);
  const consentText = pick(initial.consent_text, initial.consent_text_ar, language);

  return (
    <div className="ea-start">
      {languages.length > 1 && (
        <fieldset className="ea-language">
          <legend>{t.languageLabel}</legend>
          <div className="ea-toggle" role="radiogroup" aria-label={t.languageLabel}>
            {languages.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={language === option}
                lang={option}
                dir={option === "ar" ? "rtl" : "ltr"}
                onClick={() => onLanguage(option)}
              >
                {languageName(option)}
              </button>
            ))}
          </div>
          <p className="ea-hint">{t.languageHint}</p>
        </fieldset>
      )}

      <section className="ea-block" aria-labelledby="ea-begin">
        <h3 id="ea-begin">{t.beforeBegin}</h3>
        <Localized
          t={t}
          text={instructions.text}
          fallback={instructions.fallback}
          className="ea-instructions"
        />
        <p className="ea-fact">
          {initial.duration_minutes ? t.timeLimit(initial.duration_minutes) : t.noTimeLimit}
        </p>
      </section>

      {(notice.text || pausing || initial.care_support_contact) && (
        <section className="ea-block" aria-labelledby="ea-privacy">
          <h3 id="ea-privacy">{t.privacy}</h3>
          {notice.text && (
            <Localized t={t} text={notice.text} fallback={notice.fallback} className="ea-notice" />
          )}
          {pausing && <p className="ea-fact">{t.screenshotsPaused}</p>}
          {initial.care_support_contact && (
            <p className="ea-notice ea-notice-calm" dir="auto">
              {initial.care_support_contact}
            </p>
          )}
        </section>
      )}

      <section className="ea-block ea-consent">
        {consentText.text && (
          <Localized t={t} text={consentText.text} fallback={consentText.fallback} />
        )}
        <label className="ea-check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />
          <span>{t.agree}</span>
        </label>
        {restricted && (
          <label className="ea-check">
            <input
              type="checkbox"
              checked={capture}
              onChange={(event) => setCapture(event.target.checked)}
            />
            <span>{t.agreeLinked}</span>
          </label>
        )}
        {paused && (
          <p role="status" className="ea-line ea-warn">
            {t.collectionPaused}
          </p>
        )}
        <div className="ea-actions">
          <button
            type="button"
            className="ea-button"
            disabled={busy || paused || !consent || !language || (restricted && !capture)}
            onClick={() => onStart({ consent, language, capture_notice_accepted: capture })}
          >
            {busy ? t.starting : t.start}
          </button>
          {declining ? (
            <span className="ea-confirm">
              <span>{t.declineConfirm}</span>
              <button
                type="button"
                className="ea-button-danger"
                disabled={busy}
                onClick={onDecline}
              >
                {t.yesDecline}
              </button>
              <button type="button" className="ea-button-ghost" onClick={() => setDeclining(false)}>
                {t.keepIt}
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="ea-button-ghost"
              disabled={busy}
              onClick={() => setDeclining(true)}
            >
              {t.decline}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

/** Dimension results in the chosen language (section names from the paper). */
function Results({
  t,
  result,
  items,
  language,
}: {
  t: Strings;
  result: DimensionResult;
  items: Assignment["items"];
  language: Language | null;
}) {
  // Results are keyed by the English section; Arabic items carry both names.
  const names = new Map<string, string>();
  for (const item of (items ?? []) as unknown as PlayerItem[]) {
    if (language === "ar" && item.section_en && item.section)
      names.set(item.section_en, item.section);
  }
  return (
    <div className="ea-results">
      <p className="ea-quiet">{t.resultsIntro}</p>
      <ul>
        {Object.entries(result.dimensions).map(([name, dimension]) => (
          <li key={name}>
            <strong>{names.get(name) ?? name}</strong>
            <span dir="ltr">
              {dimension.score === null
                ? t.resultNoScore
                : t.resultOutOf(dimension.score.toFixed(1), dimension.scale_max ?? 10)}
            </span>
            <span className="ea-quiet">
              {t.resultCounted(dimension.valid_count, dimension.item_count)}
              {t.resultState[dimension.state] ? ` · ${t.resultState[dimension.state]}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlayerFigure({
  t,
  token,
  id,
  asset,
  alt,
}: {
  t: Strings;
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
      <span role="alert" className="ea-line ea-bad">
        {t.imageFailed}{" "}
        <button type="button" className="ea-inline-link" onClick={() => void query.refetch()}>
          {t.tryAgain}
        </button>
      </span>
    );
  if (!url)
    return (
      <span role="status" className="ea-quiet">
        {t.imageLoading}
      </span>
    );
  return <img src={url} alt={alt} />;
}

function Answering({
  token,
  initial,
  language,
  frame,
  notes,
  busy,
  setBusy,
  onChanged,
  onReload,
  onWithdraw,
}: {
  token: string;
  initial: Assignment;
  language: Language | null;
  frame: FrameProps;
  notes: ReactNode;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onChanged: () => void;
  onReload: () => void;
  onWithdraw: (revision: number) => void;
}) {
  const t = stringsFor(language);
  const editor = useAssessmentEditor(token, initial);
  useUnsavedChanges(editor.dirty);
  const remaining = useCountdown(initial.deadline, initial.server_time);
  const expired = remaining === 0;
  const items = useMemo(() => (initial.items ?? []) as unknown as PlayerItem[], [initial.items]);
  const passages = useMemo(() => {
    const list = (initial as Assignment & { passages?: PlayerPassage[] }).passages ?? [];
    return new Map(list.map((passage) => [passage.id, passage]));
  }, [initial]);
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
  const top = useRef<HTMLDivElement>(null);

  const go = (next: number) => {
    if (editor.dirty) void editor.persist().catch(() => undefined);
    setReviewing(false);
    setIndex(Math.max(0, Math.min(items.length - 1, next)));
    top.current?.scrollIntoView({ block: "nearest" });
  };

  const submit = () => {
    setBusy(true);
    void editor
      .persist(true)
      .then(onChanged)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  const failed = editor.status === "error" || editor.status === "conflict";
  const saveText =
    editor.status === "saving"
      ? t.saving
      : editor.status === "conflict"
        ? t.conflict
        : editor.status === "error"
          ? t.lang === "ar"
            ? t.notSaved
            : t.notSavedBecause(editor.message)
          : editor.dirty
            ? t.notSaved
            : t.saved;

  const status = (
    <p className="ea-save" role={failed ? "alert" : "status"} data-state={editor.status}>
      <span data-tone={failed ? "bad" : editor.dirty ? "warn" : "ok"}>{saveText}</span>
      {editor.status === "conflict" && (
        <button type="button" className="ea-inline-link" onClick={onReload}>
          {t.loadSaved}
        </button>
      )}
      {editor.status === "error" && (
        <button
          type="button"
          className="ea-inline-link"
          onClick={() => void editor.persist().catch(() => undefined)}
        >
          {t.tryAgain}
        </button>
      )}
    </p>
  );

  const footer =
    !reviewing && item ? (
      <>
        <button
          type="button"
          className="ea-button-ghost"
          disabled={index === 0}
          onClick={() => go(index - 1)}
        >
          {t.previous}
        </button>
        <span className="ea-foot-count" dir={t.dir}>
          {t.answeredOf(summary.answered, summary.total)}
        </span>
        {index < items.length - 1 ? (
          <button type="button" className="ea-button" onClick={() => go(index + 1)}>
            {t.next}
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
            {t.checkAndSubmit}
          </button>
        )}
      </>
    ) : null;

  return (
    <PlayerFrame
      {...frame}
      t={t}
      status={status}
      progress={{
        value: reviewing ? items.length : index + 1,
        max: Math.max(1, items.length),
        label: reviewing ? t.checkAnswers : t.questionOf(index + 1, items.length),
      }}
      footer={footer}
    >
      <div ref={top} />
      {notes}
      {/* Spec 021: "Report a problem"; the timer and the answers are untouched. */}
      <div className="ea-report">
        <ReportProblem
          where="player"
          language={language}
          attemptId={initial.id}
          questionNumber={reviewing ? null : index + 1}
          send={portalProblemSender(token)}
        />
      </div>
      {/* Only a timed paper shows a countdown; an untimed one just closes on
          its date, and answering still locks then. */}
      {Boolean(initial.duration_minutes) && initial.deadline && remaining !== null && (
        <OpenTimer t={t} remaining={remaining} deadline={initial.deadline} />
      )}
      {reviewing ? (
        <div className="ea-review">
          <h3>{t.checkAnswers}</h3>
          <p>{summary.unanswered === 0 ? t.allAnswered : t.someUnanswered(summary.unanswered)}</p>
          {summary.unanswered > 0 && (
            <ul className="ea-chip-list" aria-label={t.notAnswered}>
              {summary.unansweredIds.map((questionId) => {
                const position = ids.indexOf(questionId);
                return (
                  <li key={questionId}>
                    <button type="button" className="ea-chip-button" onClick={() => go(position)}>
                      {t.questionN(position + 1)}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {confirming ? (
            <div className="ea-confirm-box" role="alertdialog" aria-label={t.submitConfirm}>
              <span>{t.submitConfirm}</span>
              <div className="ea-actions">
                <button
                  type="button"
                  className="ea-button"
                  disabled={locked || editor.status === "conflict"}
                  onClick={submit}
                >
                  {busy ? t.submitting : t.yesSubmit}
                </button>
                <button
                  type="button"
                  className="ea-button-ghost"
                  onClick={() => setConfirming(false)}
                >
                  {t.notYet}
                </button>
              </div>
            </div>
          ) : (
            <div className="ea-actions">
              <button
                type="button"
                className="ea-button"
                disabled={locked}
                onClick={() => setConfirming(true)}
              >
                {t.submit}
              </button>
              <button type="button" className="ea-button-ghost" onClick={() => setReviewing(false)}>
                {t.backToQuestions}
              </button>
            </div>
          )}
        </div>
      ) : item ? (
        <div className="ea-player">
          {passage && (
            <div className="ea-passage">
              <PassagePanel text={passageText} language={language} title={t.readingPassage} />
            </div>
          )}
          <QuestionBody
            key={item.original_id}
            t={t}
            item={item}
            value={editor.answers[item.original_id]}
            onChange={(value) => editor.answer(item.original_id, value)}
            language={language}
            disabled={locked}
            renderFigure={(asset, alt) => (
              <PlayerFigure t={t} token={token} id={initial.id} asset={asset} alt={alt} />
            )}
            heading={
              sectionLabel(item.section) ? (
                <p className="ea-q-section">{sectionLabel(item.section)}</p>
              ) : undefined
            }
          />
        </div>
      ) : (
        <p className="ea-quiet">{t.noQuestions}</p>
      )}
      <div className="ea-withdraw">
        {withdrawing ? (
          <span className="ea-confirm">
            <span>{t.withdrawAsk}</span>
            <button
              type="button"
              className="ea-button-danger"
              disabled={busy}
              onClick={() => onWithdraw(editor.revision.current)}
            >
              {t.yesWithdraw}
            </button>
            <button type="button" className="ea-button-ghost" onClick={() => setWithdrawing(false)}>
              {t.keepGoing}
            </button>
          </span>
        ) : (
          <button type="button" className="ea-inline-link" onClick={() => setWithdrawing(true)}>
            {t.withdraw}
          </button>
        )}
      </div>
    </PlayerFrame>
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
function OpenTimer({
  t,
  remaining,
  deadline,
}: {
  t: Strings;
  remaining: number;
  deadline: string;
}) {
  const tone = timerTone(remaining);
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<number | null>(remaining);
  useEffect(() => {
    const crossed = crossedMilestone(previous.current, remaining);
    previous.current = remaining;
    if (crossed) setAnnouncement(t.milestone[crossed] ?? "");
  }, [remaining, t]);
  const ends = clockText(deadline);
  return (
    <div className="ea-timer" data-tone={tone}>
      <div role="timer" aria-label={spokenFor(t, remaining)} className="ea-timer-clock">
        <span className="ea-timer-label">{t.timeLeft}</span>
        <span className="ea-timer-value" dir="ltr">
          {formatCountdown(remaining)}
        </span>
      </div>
      <p className="ea-timer-note">{tone === "over" ? t.timeUp : t.timerNote(ends || null)}</p>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
