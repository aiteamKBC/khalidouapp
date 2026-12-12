import { useEffect, useState } from "react";
import { endStationSession } from "../../queries/station";
import { FINISHED_SIGN_OUT_SECONDS, type FinishReason } from "../../model/stationMachine";

/** X6: finished. No score is ever shown here; signs out by itself. */
export function StationFinished({
  reason,
  employeeName,
  onDone,
}: {
  reason: FinishReason;
  employeeName: string | null;
  onDone: () => void;
}) {
  const [left, setLeft] = useState(FINISHED_SIGN_OUT_SECONDS);

  useEffect(() => {
    // Nothing more is needed from the server; end the session straight away.
    void endStationSession();
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (left <= 0) {
      onDone();
      return;
    }
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left, onDone]);

  return (
    <section className="xs-paper xs-narrow xs-finished" aria-labelledby="xs-done-title">
      <h1 id="xs-done-title" className="xs-title">
        {reason === "time_up"
          ? "Time is up — your saved answers were submitted"
          : "Your exam is submitted"}
      </h1>
      <p className="xs-lead">
        {employeeName ? `Thank you, ${employeeName}. ` : ""}
        Your result will appear in Khaliduo under My assessments when it is ready.
      </p>
      <p className="xs-countdown" role="timer" aria-live="off">
        Signing out in {left} s
      </p>
      <button type="button" className="xs-primary" onClick={onDone}>
        Sign out now
      </button>
    </section>
  );
}
