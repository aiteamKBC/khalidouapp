function versionAtLeast(source: string, floor: string) {
  const a = source.split(".").slice(0, 3).map(part => Number.parseInt(part, 10));
  const b = floor.split(".").slice(0, 3).map(part => Number.parseInt(part, 10));
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] > b[index];
  }
  return true;
}

export function recoverSessionCounterFloor(
  frames: Array<Record<string, unknown>>,
  options: { sessionId: string; startedAt: string; nowMs: number; minimumVersion?: string },
) {
  const version = /^\d+\.\d+\.\d+(?:[-+].*)?$/;
  if (!options.minimumVersion || !version.test(options.minimumVersion)) return null;
  const start = Date.parse(options.startedAt);
  const lifetime = Math.max(0, Math.floor((options.nowMs - start) / 1000));
  let best: { activeSeconds: number; idleSeconds: number } | null = null;
  for (const frame of frames) {
    if (!frame || typeof frame !== "object") continue;
    const active = frame.active_seconds, idle = frame.idle_seconds;
    const at = typeof frame.timestamp === "string" ? Date.parse(frame.timestamp) : NaN;
    const sourceVersion = typeof frame.agent_version === "string" ? frame.agent_version : "";
    const snapshot = frame.state_snapshot as { session_id?: string } | undefined;
    if (!['active','idle','locked','offline','sleeping'].includes(String(frame.status)) ||
      !version.test(sourceVersion) || !versionAtLeast(sourceVersion, options.minimumVersion) ||
      !Number.isFinite(start) || !Number.isFinite(at) || at < start || at > options.nowMs + 30_000 ||
      !Number.isInteger(active) || !Number.isInteger(idle) || Number(active) < 0 || Number(idle) < 0 ||
      Number(active) > lifetime || Number(active) + Number(idle) > Math.floor((at - start) / 1000) + 2 ||
      (snapshot?.session_id && snapshot.session_id !== options.sessionId)) continue;
    if (!best || Number(active) > best.activeSeconds) {
      best = { activeSeconds: Number(active), idleSeconds: Number(idle) };
    }
  }
  return best;
}
