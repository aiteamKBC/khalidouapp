export type IdleObservationSnapshot = {
  observation_run_id: string;
  observed_idle_seconds: number;
};

// A transport counter, separate from attendance-eligible idle. Outside a shift
// the latter may stay zero while the app is continuously observing real idle.
// A new process/owner/session gets a new run, so restart gaps remain uncertain.
export function createObservedIdleCounter(makeRunId: () => string) {
  let identity: string | null = null;
  let runId = "";
  let idleSeconds = 0;
  function snapshot(key: string | null): IdleObservationSnapshot | undefined {
    if (!key) return undefined;
    if (key !== identity) {
      identity = key;
      runId = makeRunId();
      idleSeconds = 0;
    }
    return { observation_run_id: runId, observed_idle_seconds: idleSeconds };
  }
  return {
    snapshot,
    record(key: string | null, status: string, elapsedSeconds: number, blocked = false) {
      if (!snapshot(key) || blocked || status !== "idle" ||
        !Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0 || elapsedSeconds > 60) return;
      idleSeconds += Math.floor(elapsedSeconds);
    },
  };
}
