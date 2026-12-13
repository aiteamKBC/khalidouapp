// Exam station root (/exam-station): a calm, full-screen flow on a shared,
// registered device. State lives in one reducer; every screen below the
// device check is keyed by the session key, so each sign-in mounts a new
// component tree inside a new query cache (see StationQueryScope).
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { BrandLogo } from "@/components/ui/brand-logo";
import {
  checkStationDevice,
  endStationSession,
  forgetDeviceCredential,
  readDeviceCredential,
  stationOutcome,
} from "../../queries/station";
import {
  IDLE_SIGN_OUT_MS,
  hasSession,
  idleSignOutAppliesTo,
  initialStation,
  stationReducer,
  stepsFor,
} from "../../model/stationMachine";
import { VOIDED_MESSAGE } from "../../model/stationErrors";
import { StationPairing, StationDisabled } from "./StationDevice";
import { StationSignIn } from "./StationSignIn";
import { StationCode } from "./StationCode";
import { StationConfirm } from "./StationConfirm";
import { StationExam } from "./StationExam";
import { StationFinished } from "./StationFinished";
import { StationCandidateCode } from "./StationCandidateCode";
import { StationCandidateNotice } from "./StationCandidateNotice";
import { StationCandidateList } from "./StationCandidateList";
import { StationCandidateFinished } from "./StationCandidateFinished";
import { StationQueryScope } from "../../queries/stationScope";
import type { StationExamHeader, StationIntroView } from "../../model/stationView";
import "./station.css";

export default function StationApp() {
  const [state, dispatch] = useReducer(stationReducer, undefined, initialStation);
  const [bootError, setBootError] = useState<string | null>(null);
  const [checkRun, setCheckRun] = useState(0);
  const { phase, sessionKey, person } = state;
  const isCandidate = person === "candidate";

  // Device check: the credential is the only thing this page keeps on disk.
  useEffect(() => {
    if (phase !== "checking" && phase !== "disabled") return;
    if (!readDeviceCredential()) {
      dispatch({ type: "DEVICE_UNKNOWN" });
      return;
    }
    const controller = new AbortController();
    setBootError(null);
    checkStationDevice(controller.signal)
      .then((device) => dispatch({ type: "DEVICE_OK", deviceName: device.device_name }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const outcome = stationOutcome(error, "device");
        if (outcome.action === "pairing") {
          forgetDeviceCredential();
          dispatch({ type: "DEVICE_UNKNOWN" });
        } else if (outcome.action === "disabled") dispatch({ type: "DEVICE_DISABLED" });
        else setBootError(outcome.message);
      });
    return () => controller.abort();
    // checkRun re-runs the check on "Try again".
  }, [phase, checkRun]);

  // Whenever no employee should be signed in, make sure the server agrees.
  useEffect(() => {
    if (!hasSession(phase)) void endStationSession();
  }, [phase, sessionKey]);

  useEffect(() => {
    const end = () => void endStationSession();
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      end();
    };
  }, []);

  // Idle sign-out on X1–X3 (and a candidate's code, notice, list and
  // thank-you screens) after 2 minutes without input.
  const idleRef = useRef({ phase, person });
  idleRef.current = { phase, person };
  const idleApplies = idleSignOutAppliesTo({ phase, person });
  useEffect(() => {
    if (!idleApplies) return;
    let timer = window.setTimeout(fire, IDLE_SIGN_OUT_MS);
    function fire() {
      if (!idleSignOutAppliesTo(idleRef.current)) return;
      void endStationSession();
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

  const signOut = useCallback(async (notice?: string) => {
    await endStationSession();
    dispatch({ type: "SIGN_OUT", notice });
  }, []);

  const sessionEnded = useCallback((notice?: string) => {
    void endStationSession();
    dispatch({ type: "SESSION_ENDED", notice });
  }, []);

  const deviceLost = useCallback((action: "pairing" | "disabled") => {
    void endStationSession();
    if (action === "pairing") {
      forgetDeviceCredential();
      dispatch({ type: "DEVICE_UNKNOWN", notice: "This device is no longer registered." });
    } else dispatch({ type: "DEVICE_DISABLED" });
  }, []);

  const voided = useCallback(() => dispatch({ type: "VOIDED", notice: VOIDED_MESSAGE }), []);
  const onReady = useCallback(
    (intro: StationIntroView) => dispatch({ type: "CODE_ACCEPTED", intro, resumed: true }),
    [],
  );
  const onResumed = useCallback(
    (exam: StationExamHeader) => dispatch({ type: "RESUMED", exam }),
    [],
  );
  // spec 014, candidates
  const codeRequired = useCallback(
    (notice?: string) => dispatch({ type: "CODE_REQUIRED", notice }),
    [],
  );
  const onOpened = useCallback(
    (intro: StationIntroView, resumed: boolean) =>
      dispatch({ type: "CODE_ACCEPTED", intro, resumed }),
    [],
  );
  const timeUp = useCallback(() => dispatch({ type: "TIME_UP" }), []);

  const inExam = phase === "exam" || phase === "review";
  const { labels: stepLabels, step } = stepsFor({ phase, person });

  return (
    <div className={`exam-station${inExam ? " is-exam" : ""}`} data-phase={phase}>
      {!inExam && (
        <header className="xs-top">
          <BrandLogo className="xs-logo" alt="" />
          <span className="xs-brand">Khaliduo exams</span>
          {step !== null && (
            <ol className="xs-steps" aria-label="Exam steps">
              {stepLabels.map((label, index) => (
                <li
                  key={label}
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
          {state.deviceName && phase !== "pairing" && (
            <span className="xs-device">{state.deviceName}</span>
          )}
        </header>
      )}
      <StationQueryScope sessionKey={sessionKey}>
        <main className="xs-main" key={sessionKey}>
          {phase === "checking" &&
            (bootError ? (
              <section className="xs-paper xs-narrow" aria-labelledby="xs-boot">
                <h1 id="xs-boot" className="xs-title">
                  Can't reach Khaliduo
                </h1>
                <p className="xs-lead">{bootError}</p>
                <button
                  type="button"
                  className="xs-primary"
                  onClick={() => setCheckRun((n) => n + 1)}
                >
                  Try again
                </button>
              </section>
            ) : (
              <p className="xs-quiet" role="status">
                Checking this device…
              </p>
            ))}
          {phase === "pairing" && (
            <StationPairing
              notice={state.notice}
              onPaired={(deviceName) => dispatch({ type: "PAIRED", deviceName })}
            />
          )}
          {phase === "disabled" && <StationDisabled onRetry={() => setCheckRun((n) => n + 1)} />}
          {phase === "signIn" && (
            <StationSignIn
              notice={state.notice}
              onSignedIn={(employeeName, attemptId, signedInPerson) =>
                dispatch({ type: "SIGNED_IN", employeeName, attemptId, person: signedInPerson })
              }
              onDevice={deviceLost}
            />
          )}
          {phase === "code" && (
            <StationCode
              employeeName={state.employeeName ?? ""}
              notice={state.notice}
              resumeAttempt={state.resumeAttempt}
              onAccepted={(intro) => dispatch({ type: "CODE_ACCEPTED", intro })}
              onReady={onReady}
              onResumed={onResumed}
              onSignOut={() => void signOut()}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
            />
          )}
          {phase === "candidateCode" && (
            <StationCandidateCode
              candidateName={state.employeeName ?? ""}
              notice={state.notice}
              resumeAttempt={state.resumeAttempt}
              onUnlocked={() => dispatch({ type: "CANDIDATE_UNLOCKED" })}
              onResumed={onResumed}
              onSignOut={() => void signOut()}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
            />
          )}
          {phase === "candidateNotice" && (
            <StationCandidateNotice
              candidateName={state.employeeName ?? ""}
              onAccepted={() => dispatch({ type: "NOTICE_ACCEPTED" })}
              onCodeRequired={codeRequired}
              onSignOut={() => void signOut()}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
            />
          )}
          {phase === "candidateList" && (
            <StationCandidateList
              candidateName={state.employeeName ?? ""}
              notice={state.notice}
              onOpened={onOpened}
              onResumed={onResumed}
              onCodeRequired={codeRequired}
              onSignOut={() => void signOut()}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
              onTimeUp={timeUp}
            />
          )}
          {phase === "confirm" && state.intro && (
            <StationConfirm
              intro={state.intro}
              resumed={state.resumed}
              candidate={isCandidate}
              onBackToList={isCandidate ? () => dispatch({ type: "BACK_TO_LIST" }) : undefined}
              onVoided={voided}
              onStarted={() => dispatch({ type: "STARTED" })}
              onSignOut={() => void signOut()}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
              onTimeUp={() => dispatch({ type: "TIME_UP" })}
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
              onTimeUp={() => dispatch({ type: "TIME_UP" })}
              onSessionEnded={sessionEnded}
              onDevice={deviceLost}
            />
          )}
          {phase === "finished" && isCandidate && (
            <StationCandidateFinished
              reason={state.finish ?? "submitted"}
              onBack={() => dispatch({ type: "BACK_TO_LIST" })}
              onSignOut={() => void signOut()}
            />
          )}
          {phase === "finished" && !isCandidate && (
            <StationFinished
              reason={state.finish ?? "submitted"}
              employeeName={state.employeeName}
              onDone={() => dispatch({ type: "FINISH_DONE" })}
            />
          )}
        </main>
      </StationQueryScope>
    </div>
  );
}
