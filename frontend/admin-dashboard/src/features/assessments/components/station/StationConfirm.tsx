import { useEffect, useRef, useState } from "react";
import type { Language } from "../../model/contracts";
import { initialLanguage, languageName } from "../../model/employeeLanguage";
import { IDLE_SIGN_OUT_MS } from "../../model/stationMachine";
import { askFullscreen } from "../../model/stationStart";
import { clockText, type StationIntroView } from "../../model/stationView";
import {
  loadStationIntro,
  stationErrorCode,
  stationOutcome,
  useAcknowledgeExits,
  useStartAttempt,
} from "../../queries/station";
import { pick } from "../../i18n";
import { en } from "../../i18n/en";
import { ar } from "../../i18n/ar";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/** Attributes for server text: English shown on an Arabic screen is marked as such. */
const textAttrs = (shown: ReturnType<typeof pick>) =>
  shown.lang === "en" ? { lang: "en", dir: "ltr" as const } : { lang: "ar", dir: "rtl" as const };

/** Check details: identity, exam, level, time, rules and language, then Start. */
export function StationConfirm({
  intro: firstIntro,
  resumed,
  onStarted,
  onSignOut,
  onSessionEnded,
  onTimeUp,
  onVoided,
  onResume,
  onCodeRequired,
  onBackToList,
}: {
  intro: StationIntroView;
  /** Reached by signing in again, not by opening the exam just now. */
  resumed: boolean;
  onStarted: () => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  /** Time ran out before the start went through: back to the list, saying so. */
  onTimeUp: (notice: string) => void;
  onVoided: (notice?: string) => void;
  /** Another exam is open: find it and go back to it. */
  onResume: () => void;
  onCodeRequired: (notice?: string) => void;
  /** Back to the list without starting (with a notice when the server sent one). */
  onBackToList: (notice?: string) => void;
}) {
  const { t, language: screen, setLanguage: setScreen } = useStationLanguage();
  const start = useStartAttempt();
  const [intro, setIntro] = useState(firstIntro);
  const languages: Language[] = intro.languages.length ? intro.languages : ["en"];
  // The exam language follows the screen language when the exam offers it;
  // choosing an exam language switches the screen to it as well.
  const language = initialLanguage(languages, screen);
  const [error, setError] = useState<string | null>(null);
  // Spec 021: with an exit limit, "I understand" must be ticked before Start.
  const exitLimit = intro.exit_rule?.limit ?? null;
  const acknowledge = useAcknowledgeExits();
  // Ticked before (a reload of this screen): the server already has it.
  const [understood, setUnderstood] = useState(intro.exit_rule?.acknowledged === true);
  const [tickMissing, setTickMissing] = useState(false);
  const acknowledged = useRef(intro.exit_rule?.acknowledged === true);
  const tickRef = useRef<HTMLInputElement | null>(null);
  // From the press until the exam opens or a message shows, full screen included.
  const [working, setWorking] = useState(false);
  const busy = working || start.isPending || acknowledge.isPending;
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const needTick = () => {
    setTickMissing(true);
    tickRef.current?.focus();
  };

  const begin = async () => {
    if (!language || busy) return;
    if (exitLimit !== null && !understood) return needTick();
    setError(null);
    setWorking(true);
    // Must run inside the click: browsers only allow full screen from a gesture.
    // Never waits long: some windows refuse full screen without answering.
    if (!document.fullscreenElement)
      await askFullscreen(() => document.documentElement.requestFullscreen?.());
    // Back or sign out pressed meanwhile: the exam must not start behind the list.
    if (!shown.current) return;
    if (exitLimit !== null && !acknowledged.current) {
      try {
        await acknowledge.mutateAsync();
        acknowledged.current = true;
      } catch (failure) {
        if (!shown.current) return;
        setWorking(false);
        failed(failure);
        return;
      }
      if (!shown.current) return;
    }
    start.mutate(
      { language, revision: intro.revision, exitRuleAcknowledged: exitLimit !== null },
      { onSuccess: onStarted, onError: failed, onSettled: () => setWorking(false) },
    );
  };

  const failed = (failure: unknown) => {
    if (stationErrorCode(failure) === "EXAM_EXIT_RULE_NOT_ACKNOWLEDGED") {
      // The server has no tick on record: ask for it again.
      acknowledged.current = false;
      setUnderstood(false);
      void loadStationIntro()
        .then(setIntro)
        .catch(() => undefined);
      needTick();
      return;
    }
    const outcome = stationOutcome(failure, "start");
    if (outcome.action === "signIn") onSessionEnded(outcome.message);
    else if (outcome.action === "timeUp") onTimeUp(en.station.expiredAwayList);
    else if (outcome.action === "voided") onVoided(outcome.message);
    else if (outcome.action === "resume") onResume();
    else if (outcome.action === "codeRequired") onCodeRequired(outcome.message);
    else if (outcome.action === "list") onBackToList(outcome.message);
    else {
      setError(outcome.message);
      if (outcome.action === "refresh")
        void loadStationIntro()
          .then(setIntro)
          .catch(() => undefined);
    }
  };

  const level = intro.exam.level ? t.station.level(intro.exam.level) : null;
  const startBy = clockText(intro.start_by);
  const idleMinutes = Math.round(IDLE_SIGN_OUT_MS / 60_000);
  const title = pick(intro.exam.title, intro.exam.title_ar, screen);
  const instructions = pick(intro.instructions, intro.instructions_ar, screen);
  // The exit rule is shown next to its tick box, not twice.
  const exitRuleTexts =
    exitLimit === null ? [] : [en.exits.rule(exitLimit), ar.exits.rule(exitLimit)];
  const rules = intro.rules
    .map((rule, index) => pick(rule, intro.rules_ar?.[index], screen))
    .filter((rule) => !exitRuleTexts.includes(rule.text.trim()));

  return (
    <section className="xs-paper xs-wide" aria-labelledby="xs-confirm-title">
      <p className="xs-hello">
        {resumed ? t.station.welcomeBackNotStarted : t.station.checkDetails}
      </p>
      <h1 id="xs-confirm-title" className="xs-title" {...textAttrs(title)}>
        {title.text}
      </h1>
      <dl className="xs-facts">
        <div>
          <dt>{t.station.candidate}</dt>
          <dd dir="auto">{intro.employee_name}</dd>
        </div>
        {intro.exam.subject && (
          <div>
            <dt>{t.station.subject}</dt>
            <dd dir="auto">{intro.exam.subject}</dd>
          </div>
        )}
        {level && (
          <div>
            <dt>{t.station.levelLabel}</dt>
            <dd>{level}</dd>
          </div>
        )}
        <div>
          <dt>{t.station.time}</dt>
          <dd>{t.station.minutes(intro.time_limit_minutes)}</dd>
        </div>
        <div>
          <dt>{t.station.questions}</dt>
          <dd>{intro.item_count}</dd>
        </div>
      </dl>

      {startBy && (
        <p className="xs-notice xs-start-by" role="note">
          {t.station.startBy(startBy, idleMinutes)}
        </p>
      )}

      {instructions.text && (
        <p className="xs-instructions" {...textAttrs(instructions)}>
          {instructions.text}
        </p>
      )}

      <div className="xs-rules">
        <h2>{t.station.rulesTitle}</h2>
        <ul>
          {rules.map((rule, index) => (
            <li key={index} {...textAttrs(rule)}>
              {rule.text}
            </li>
          ))}
        </ul>
      </div>

      {exitLimit !== null && (
        <div className="xs-exit-rule" data-missing={tickMissing || undefined}>
          <p id="xs-exit-rule-text" className="xs-exit-rule-text">
            {t.exits.rule(exitLimit)}
          </p>
          <label className="xs-exit-tick">
            <input
              ref={tickRef}
              type="checkbox"
              checked={understood}
              required
              aria-describedby={
                tickMissing ? "xs-exit-rule-text xs-exit-tick-error" : "xs-exit-rule-text"
              }
              aria-invalid={tickMissing || undefined}
              onChange={(event) => {
                setUnderstood(event.target.checked);
                if (event.target.checked) setTickMissing(false);
              }}
            />
            <span>{t.exits.understand}</span>
          </label>
          {tickMissing && (
            <p id="xs-exit-tick-error" className="xs-exit-tick-error" role="alert">
              {t.exits.tickToStart}
            </p>
          )}
        </div>
      )}

      {languages.length > 1 && (
        <fieldset className="xs-language" aria-describedby="xs-language-hint">
          <legend>{t.station.examLanguage}</legend>
          <div className="xs-language-options">
            {languages.map((option) => (
              <label
                key={option}
                className="xs-language-option"
                data-checked={language === option || undefined}
              >
                <input
                  type="radio"
                  name="xs-language"
                  value={option}
                  checked={language === option}
                  onChange={() => setScreen(option)}
                />
                <span lang={option} dir={option === "ar" ? "rtl" : "ltr"}>
                  {languageName(option)}
                </span>
              </label>
            ))}
          </div>
          <p id="xs-language-hint" className="xs-help">
            {t.station.examLanguageHint}
          </p>
        </fieldset>
      )}

      {error && (
        <p className="xs-error" role="alert">
          {stationMessage(t, error)}
        </p>
      )}
      <div className="xs-row">
        <button
          type="button"
          className="xs-primary xs-start"
          disabled={!language || busy}
          aria-busy={busy || undefined}
          onClick={() => void begin()}
        >
          {busy ? t.station.starting : t.station.startExam}
        </button>
        <button type="button" className="xs-secondary" onClick={() => onBackToList()}>
          {t.station.backToExams}
        </button>
        <button type="button" className="xs-link" onClick={onSignOut}>
          {t.station.notMe}
        </button>
      </div>
      {!language && <p className="xs-help">{t.station.chooseLanguage}</p>}
    </section>
  );
}
