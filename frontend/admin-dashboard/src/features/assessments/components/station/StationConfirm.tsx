import { useState } from "react";
import type { Language } from "../../model/contracts";
import { initialLanguage, languageName } from "../../model/employeeLanguage";
import { IDLE_SIGN_OUT_MS } from "../../model/stationMachine";
import { clockText, type StationIntroView } from "../../model/stationView";
import { loadStationIntro, stationOutcome, useStartAttempt } from "../../queries/station";

async function enterFullscreen() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.();
    return true;
  } catch {
    return false;
  }
}

/** X3: confirm identity, exam, level, time, rules and language, then Start. */
export function StationConfirm({
  intro: firstIntro,
  resumed,
  onStarted,
  onSignOut,
  onSessionEnded,
  onDevice,
  onTimeUp,
  onVoided,
  candidate = false,
  onBackToList,
}: {
  intro: StationIntroView;
  /** Reached by signing in again, not by entering the code just now. */
  resumed: boolean;
  onStarted: () => void;
  onSignOut: () => void;
  onSessionEnded: (notice?: string) => void;
  onDevice: (action: "pairing" | "disabled") => void;
  onTimeUp: () => void;
  onVoided: () => void;
  /** Spec 014: a candidate chose this exam from his list (one code for all exams). */
  candidate?: boolean;
  /** Spec 014: back to the candidate's exam list without starting. */
  onBackToList?: () => void;
}) {
  const start = useStartAttempt();
  const [intro, setIntro] = useState(firstIntro);
  const languages: Language[] = intro.languages.length ? intro.languages : ["en"];
  const [language, setLanguage] = useState<Language | null>(() => initialLanguage(languages, null));
  const [error, setError] = useState<string | null>(null);

  const begin = async () => {
    if (!language || start.isPending) return;
    setError(null);
    // Must run inside the click: browsers only allow full screen from a gesture.
    await enterFullscreen();
    start.mutate(
      { language, revision: intro.revision },
      {
        onSuccess: onStarted,
        onError: (failure) => {
          const outcome = stationOutcome(failure, "start");
          if (outcome.action === "signIn") onSessionEnded(outcome.message);
          else if (outcome.action === "pairing" || outcome.action === "disabled")
            onDevice(outcome.action);
          else if (outcome.action === "timeUp") onTimeUp();
          else if (outcome.action === "voided") onVoided();
          else if (outcome.action === "resume") onStarted();
          else {
            setError(outcome.message);
            if (outcome.action === "refresh")
              void loadStationIntro()
                .then(setIntro)
                .catch(() => undefined);
          }
        },
      },
    );
  };

  const level = intro.exam.level ? `Level ${intro.exam.level}` : null;
  const startBy = clockText(intro.start_by);
  const idleMinutes = Math.round(IDLE_SIGN_OUT_MS / 60_000);

  return (
    <section className="xs-paper xs-wide" aria-labelledby="xs-confirm-title">
      <p className="xs-hello">
        {resumed
          ? "Welcome back. Your exam hasn't started yet"
          : "Check these details before you start"}
      </p>
      <h1 id="xs-confirm-title" className="xs-title">
        {intro.exam.title}
      </h1>
      <dl className="xs-facts">
        <div>
          <dt>Candidate</dt>
          <dd>{intro.employee_name}</dd>
        </div>
        {intro.exam.subject && (
          <div>
            <dt>Subject</dt>
            <dd>{intro.exam.subject}</dd>
          </div>
        )}
        {level && (
          <div>
            <dt>Level</dt>
            <dd>{level}</dd>
          </div>
        )}
        <div>
          <dt>Time</dt>
          <dd>{intro.time_limit_minutes} minutes</dd>
        </div>
        <div>
          <dt>Questions</dt>
          <dd>{intro.item_count}</dd>
        </div>
      </dl>

      {startBy && candidate && (
        <p className="xs-notice xs-start-by" role="note">
          Press Start before {startBy}. After that this exam closes and goes back to your list. This
          screen signs out by itself after {idleMinutes} minutes without a tap; sign in again with
          your candidate code to come back.
        </p>
      )}
      {startBy && !candidate && (
        <p className="xs-notice xs-start-by" role="note">
          Press Start before {startBy}. After that this code closes and HR gives you a new one. This
          screen signs out by itself after {idleMinutes} minutes without a tap; sign in again before{" "}
          {startBy} to come back here.
        </p>
      )}

      {intro.instructions && <p className="xs-instructions">{intro.instructions}</p>}

      <div className="xs-rules">
        <h2>Before you start</h2>
        <ul>
          {intro.rules.map((rule, index) => (
            <li key={index}>{rule}</li>
          ))}
        </ul>
      </div>

      {languages.length > 1 && (
        <fieldset className="xs-language">
          <legend>Exam language (you can't change it after you start)</legend>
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
                  onChange={() => setLanguage(option)}
                />
                <span lang={option} dir={option === "ar" ? "rtl" : "ltr"}>
                  {languageName(option)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {error && (
        <p className="xs-error" role="alert">
          {error}
        </p>
      )}
      <div className="xs-row">
        <button
          type="button"
          className="xs-primary xs-start"
          disabled={!language || start.isPending}
          onClick={() => void begin()}
        >
          {start.isPending ? "Starting…" : "Start exam"}
        </button>
        {candidate && onBackToList && (
          <button type="button" className="xs-secondary" onClick={onBackToList}>
            Back to my exams
          </button>
        )}
        <button type="button" className="xs-link" onClick={onSignOut}>
          This isn't me, sign out
        </button>
      </div>
      {!language && <p className="xs-help">Choose a language to start.</p>}
    </section>
  );
}
