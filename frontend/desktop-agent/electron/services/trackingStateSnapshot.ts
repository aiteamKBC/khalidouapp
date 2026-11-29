/** Absolute state is repeated with each heartbeat; transition delivery is not assumed. */
export type TrackingStateSnapshot = {
  schema_version: 1;
  session_id: string;
  manual_pause_active: boolean;
  screen_locked: boolean;
  system_sleeping: boolean;
};

export function trackingStateCheckpoint(options: {
  sessionId: string;
  trackingStatus: string;
  manualPauseActive: boolean;
  screenLocked: boolean;
  systemSleeping: boolean;
}) {
  const status: "active" | "idle" | "locked" | "sleeping" | "offline" =
    options.systemSleeping ? "sleeping" : options.screenLocked ? "locked"
      : options.manualPauseActive ? "idle"
        : options.trackingStatus === "idle" ? "idle"
          : options.trackingStatus === "offline" ? "offline" : "active";
  const stateSnapshot: TrackingStateSnapshot = {
    schema_version: 1,
    session_id: options.sessionId,
    manual_pause_active: options.manualPauseActive,
    screen_locked: options.screenLocked,
    system_sleeping: options.systemSleeping,
  };
  return { status, stateSnapshot };
}
