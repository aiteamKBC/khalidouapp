// Exam page root (/exam, spec 015): a calm, full-screen flow in any browser.
// State lives in one reducer; every screen is keyed by the session key, so
// each sign-in mounts a new component tree inside a new query cache (see
// StationQueryScope).
import { useCallback, useEffect, useReducer, useRef } from "react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { dropStationSession, endStationSession } from "../../queries/station";
import {
  IDLE_SIGN_OUT_MS,
  hasSession,
  idleSignOutApplies,
  initialStation,
  stationReducer,
  stepsFor,
} from "../../model/stationMachine";
import { StationSignIn } from "./StationSignIn";
import { StationResume } from "./StationResume";
import { StationCode } from "./StationCode";
import { StationList } from "./StationList";
import { StationConfirm } from "./StationConfirm";
import { StationExam } from "./StationExam";
import { StationFinished } from "./StationFinished";
import { StationCandidateFinished } from "./StationCandidateFinished";
import { StationAllDone } from "./StationAllDone";
import { StationQueryScope } from "../../queries/stationScope";
import type { StationExamHeader, StationIntroView } from "../../model/stationView";
import type { Language } from "../../model/contracts";
import { languageName } from "../../model/employeeLanguage";
import { StationLanguageContext, useStationLanguageState } from "./useStationLanguage";
import "./station.css";

const UI_LANGUAGES: Language[] = ["en", "ar"];

export default function StationApp() {
  const [state, dispatch] = useReducer(stationReducer, undefined, initialStation);
  const { phase, sessionKey, person } = state;
  const isCandidate = person === "candidate";
  const screenLanguage = useStationLanguageState();
  const { t, language, setLanguage } = screenLanguage;

  // Whenever no exam session should be open, make sure the server agrees
  // (sign-out, all exams done). Idle and ended sessions forget the token
  // first, so this does nothing for them.
  useEffect(() => {
    if (!hasSession(phase)) void endStationSession();
  }, [phase, sessionKey]);

  // Leaving or reloading the page keeps the server session: the token lives
  // only in this tab's memory, and signing in again takes the session over
  // with its running exam and (for an employee) the list from his code.
  useEffect(() => () => dropStationSession(), []);

  // Idle sign-out everywhere but a running exam: the screen clears and the
  // token is forgotten in this tab. The server session stays, so signing in
  // again continues where the person was.
  const idleRef = useRef(phase);
  idleRef.current = phase;
  const idleApplies = idleSignOutApplies(phase);
  useEffect(() => {
    if (!idleApplies) return;
    let timer = window.setTimeout(fire, IDLE_SIGN_OUT_MS);
    function fire() {
      if (!idleSignOutApplies(idleRef.current)) return;
      dropStationSession();
      dispatch({ type: "IDLE_TIMEOUT" });
    }
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fire, IDLE_SIGN_OUT_MS);
    };
    const events = ["pointerdown", "keydown", "input", "wheel", "touchstart"] as const;
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, reset));
    };
  }, [phase, sessionKey, idleApplies]);

  // Warn before leaving the page while an exam is open.
  useEffect(() => {
    if (phase !== "exam" && phase !== "review") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  const signOut = useCallback(async () => {
    await endStationSession();
    dispatch({ type: "SIGN_OUT" });
  }, []);

  const sessionEnded = useCallback((notice?: string) => {
    // The server already ended it (closed by HR, or a sign-in elsewhere took over).
    dropStationSession();
    dispatch({ type: "SESSION_ENDED", notice });
  }, []);

  const onResumed = useCallback(
    (exam: StationExamHeader) => dispatch({ type: "RESUMED", exam }),
    [],
  );
  const onReady = useCallback((intro: StationIntroView) => dispatch({ type: "READY", intro }), []);
  const onNothing = useCallback(
    (notice?: string | null) => dispatch({ type: "RESUME_NONE", notice }),
    [],
  );
  const resumeCheck = useCallback(() => dispatch({ type: "RESUME_CHECK" }), []);
  const codeRequired = useCallback(
    (notice?: string) => dispatch({ type: "CODE_REQUIRED", notice }),
    [],
  );
  const voided = useCallback((notice?: string) => dispatch({ type: "VOIDED", notice }), []);
  const allDone = useCallback(() => dispatch({ type: "ALL_DONE" }), []);
  const timeUp = useCallback(() => dispatch({ type: "TIME_UP" }), []);
  const backToList = useCallback(
    (notice?: string | null) => dispatch({ type: "BACK_TO_LIST", notice }),
    [],
  );

  const inExam = phase === "exam" || phase === "review";
  const { labels, step } = stepsFor({ phase, person });
  const stepLabels = labels.map(
    (label, index) => (isCandidate ? t.station.candidateSteps : t.station.steps)[index] ?? label,
  );

  return (
    <StationLanguageContext.Provider value={screenLanguage}>
      <div
        className={`exam-station${inExam ? " is-exam" : ""}`}
        data-phase={phase}
        dir={t.dir}
        lang={t.lang}
      >
        {!inExam && (
          <header className="xs-top">
            <BrandLogo className="xs-logo" alt="" />
            <span className="xs-brand">{t.station.brand}</span>
            {step !== null && (
              <ol className="xs-steps" aria-label={t.station.stepsLabel}>
                {stepLabels.map((label, index) => (
                  <li
                    key={index}
                    aria-current={index + 1 === step ? "step" : undefined}
                    data-done={index + 1 < step || undefined}
                  >
                    <span className="xs-step-n" aria-hidden="true">
                      {index + 1}
                    </span>
                    {label}
                  </li>
                ))}
              </ol>
            )}
            <div className="xs-ui-lang" role="group" aria-label={t.station.screenLanguage}>
              {UI_LANGUAGES.map((option) => (
                <button
                  key={option}
                  type="button"
                  lang={option}
                  dir={option === "ar" ? "rtl" : "ltr"}
                  aria-pressed={language === option}
                  onClick={() => setLanguage(option)}
                >
                  {languageName(option)}
                </button>
              ))}
            </div>
          </header>
        )}
        <StationQueryScope sessionKey={sessionKey}>
          <main className="xs-main" key={sessionKey}>
            {phase === "signIn" && (
              <StationSignIn
                notice={state.notice}
                onSignedIn={(result) =>
                  dispatch({
                    type: "SIGNED_IN",
                    name: result.name,
                    person: result.person,
                    attemptId: result.attempt_id,
                    listOpen: result.list_open,
                  })
                }
              />
            )}
            {phase === "resume" && (
              <StationResume
                name={state.name ?? ""}
                onResumed={onResumed}
                onReady={onReady}
                onNothing={onNothing}
                onCodeRequired={codeRequired}
                onSignOut={() => void signOut()}
                onSessionEnded={sessionEnded}
              />
            )}
            {phase === "code" && (
              <StationCode
                name={state.name ?? ""}
                notice={state.notice}
                onAccepted={() => dispatch({ type: "LIST_OPENED" })}
                onSignOut={() => void signOut()}
                onSessionEnded={sessionEnded}
              />
            )}
            {phase === "list" && (
              <StationList
                name={state.name ?? ""}
                candidate={isCandidate}
                notice={state.notice}
                afterSubmit={state.afterSubmit}
                onOpened={(intro) => dispatch({ type: "OPENED", intro })}
                onResume={resumeCheck}
                onCodeRequired={codeRequired}
                onAllDone={allDone}
                onSignOut={() => void signOut()}
                onSessionEnded={sessionEnded}
              />
            )}
            {phase === "confirm" && state.intro && (
              <StationConfirm
                intro={state.intro}
                resumed={state.resumed}
                onBackToList={backToList}
                onVoided={voided}
                onStarted={() => dispatch({ type: "STARTED" })}
                onResume={resumeCheck}
                onCodeRequired={codeRequired}
                onSignOut={() => void signOut()}
                onSessionEnded={sessionEnded}
                onTimeUp={backToList}
              />
            )}
            {inExam && (
              <StationExam
                exam={state.exam}
                resumed={state.resumed}
                reviewing={phase === "review"}
                onReview={() => dispatch({ type: "REVIEW" })}
                onBack={() => dispatch({ type: "BACK_TO_EXAM" })}
                onSubmitted={() => dispatch({ type: "SUBMITTED" })}
                onTimeUp={timeUp}
                onSessionEnded={sessionEnded}
                onLanguage={setLanguage}
              />
            )}
            {phase === "finished" && isCandidate && (
              <StationCandidateFinished
                reason={state.finish ?? "submitted"}
                onBack={() => backToList()}
                onSignOut={() => void signOut()}
              />
            )}
            {phase === "finished" && !isCandidate && (
              <StationFinished
                reason={state.finish ?? "submitted"}
                name={state.name}
                onBack={() => backToList()}
                onSignOut={() => void signOut()}
              />
            )}
            {phase === "allDone" && (
              <StationAllDone
                name={state.name}
                candidate={isCandidate}
                onDone={() => dispatch({ type: "FINISH_DONE" })}
              />
            )}
          </main>
        </StationQueryScope>
      </div>
    </StationLanguageContext.Provider>
  );
}
