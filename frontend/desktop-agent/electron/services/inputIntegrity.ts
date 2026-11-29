import { trackingElapsedMs } from "./trackingClock.js";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

export type InputIntegrityObservation = {
  sensor: "windows_low_level_input";
  sensor_available: boolean;
  observed_seconds: number;
  real_mouse_events: number;
  real_keyboard_events: number;
  injected_mouse_events: number;
  injected_keyboard_events: number;
};

type ProbeReport = {
  real_mouse: number;
  real_keyboard: number;
  injected_mouse: number;
  injected_keyboard: number;
};

const SENSOR_STALE_AFTER_MS = 5_000;
const PROBE_REPORT_TIMEOUT_MS = 15_000;
const MAX_EVENT_COUNT = 1_000_000;
// Windows silently removes a low-level hook whose callback runs too long (a busy
// or sleeping machine), and the probe then keeps reporting zero events forever.
// Every second of that looked like idle while the employee was typing, so each
// "Continue working" was followed by another idle popup until the app restarted.
export const PROBE_BLIND_AFTER_MS = 30_000;
const OS_RECENT_INPUT_SECONDS = 2;

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_EVENT_COUNT, Math.max(0, Math.floor(value)))
    : 0;
}

export function parseProbeReport(line: string): ProbeReport | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    return {
      real_mouse: safeCount(parsed.real_mouse),
      real_keyboard: safeCount(parsed.real_keyboard),
      injected_mouse: safeCount(parsed.injected_mouse),
      injected_keyboard: safeCount(parsed.injected_keyboard),
    };
  } catch {
    return null;
  }
}

export function effectiveTrustedIdleSeconds(options: {
  sensorAvailable: boolean;
  lastTrustedInputAt: number;
  systemIdleSeconds: number;
  now: number;
}) {
  if (!options.sensorAvailable) {
    return Math.max(0, Math.floor(options.systemIdleSeconds));
  }
  return Math.max(
    0,
    Math.floor((options.now - options.lastTrustedInputAt) / 1_000),
  );
}

/**
 * The probe sees injected input too, so a stretch where Windows registered input
 * but the probe saw no event of any kind means its hooks stopped delivering
 * (not that the input was fake). The caller restarts the probe, which
 * re-installs the hooks without changing the last trusted input time. Windows
 * reporting recent input is a recovery hint, not evidence of physical presence.
 */
export function probeMissedInput(options: {
  sensorAvailable: boolean;
  lastProbeEventAt: number;
  probeStartedAt: number;
  systemIdleSeconds: number;
  now: number;
}) {
  if (!options.sensorAvailable) return false;
  if (options.systemIdleSeconds > OS_RECENT_INPUT_SECONDS) return false;
  const lastSeen = Math.max(options.lastProbeEventAt, options.probeStartedAt);
  return options.now - lastSeen >= PROBE_BLIND_AFTER_MS;
}

export function hasRealInput(
  report: Pick<ProbeReport, "real_mouse" | "real_keyboard">,
) {
  return report.real_mouse > 0 || report.real_keyboard > 0;
}

export class InputIntegrityMonitor {
  private child: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private stdoutBuffer = "";
  private lastReportAt: number | null = null;
  private lastTrustedInputAt: number | null = null;
  private hasReceivedReport = false;
  private observationStartedAt = trackingElapsedMs();
  private realMouseEvents = 0;
  private realKeyboardEvents = 0;
  private injectedMouseEvents = 0;
  private injectedKeyboardEvents = 0;
  private lastRealInputAt = 0;
  private lastProbeEventAt = 0;
  private probeStartedAt = 0;
  private firstStartedAt: number | null = null;

  get running() {
    return Boolean(this.child && !this.child.killed);
  }

  initializeIdleClock(systemIdleSeconds: number, now = trackingElapsedMs()) {
    this.firstStartedAt ??= now;
    this.lastTrustedInputAt ??=
      now - Math.max(0, Math.floor(systemIdleSeconds)) * 1_000;
  }

  start(executablePath: string, initialSystemIdleSeconds: number) {
    if (this.running) return true;
    const now = trackingElapsedMs();
    // Seed from Windows only once. Repeated blind-hook recovery used to reset
    // inactivity every minute and count an unattended machine as working all
    // night. Only a physical report or explicit confirmation can advance this
    // timestamp after monitoring has begun.
    this.initializeIdleClock(initialSystemIdleSeconds, now);
    this.lastReportAt = null;
    this.stdoutBuffer = "";
    this.lastRealInputAt = 0;
    this.lastProbeEventAt = 0;
    this.probeStartedAt = now;
    try {
      const child = spawn(executablePath, [], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.child = child;
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (this.child === child) this.consumeOutput(chunk);
      });
      child.stderr.resume();
      child.once("error", () => {
        if (this.child === child) this.child = null;
      });
      child.once("exit", () => {
        if (this.child === child) this.child = null;
      });
      return true;
    } catch {
      this.child = null;
      return false;
    }
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.lastRealInputAt = 0;
    if (child && !child.killed) child.kill();
  }

  sensorAvailable(now = trackingElapsedMs()) {
    return this.running && this.lastReportAt !== null &&
      now - this.lastReportAt <= SENSOR_STALE_AFTER_MS;
  }

  idleSeconds(systemIdleSeconds: number, now = trackingElapsedMs()) {
    return effectiveTrustedIdleSeconds({
      // Once the probe has reported, keep its clock through recovery, warmup,
      // or missing reports. Falling back to an OS clock stuck at zero in those
      // windows would erase the inactivity we are trying to preserve.
      // The first-report grace is bounded across restarts too. A probe that
      // never reports must not keep trusting Windows stuck at zero forever.
      sensorAvailable: this.sensorAvailable(now) || this.hasReceivedReport ||
        (this.firstStartedAt !== null && now - this.firstStartedAt >= PROBE_REPORT_TIMEOUT_MS),
      lastTrustedInputAt: this.lastTrustedInputAt ?? now,
      systemIdleSeconds,
      now,
    });
  }

  /** Whether the running probe has gone blind to input Windows still sees. */
  missedInput(systemIdleSeconds: number, now = trackingElapsedMs()) {
    return probeMissedInput({
      sensorAvailable: this.sensorAvailable(now),
      lastProbeEventAt: this.lastProbeEventAt,
      probeStartedAt: this.probeStartedAt,
      systemIdleSeconds,
      now,
    });
  }

  needsRestart(systemIdleSeconds: number, now = trackingElapsedMs()) {
    // A process can stay alive after its message loop/stdout stops. Such a
    // sensor is unavailable, so missedInput alone can never recover it.
    return this.running && (
      now - (this.lastReportAt ?? this.probeStartedAt) >= PROBE_REPORT_TIMEOUT_MS ||
      this.missedInput(systemIdleSeconds, now)
    );
  }

  /**
   * The employee clicked "Continue working" (or Start/Resume) in Khaliduo itself:
   * that is presence, so the idle clock restarts from now instead of waiting for
   * the next probe report.
   */
  confirmPresence(now = trackingElapsedMs()) {
    this.lastTrustedInputAt = Math.max(this.lastTrustedInputAt ?? now, now);
  }

  latestRealInputAt(now = trackingElapsedMs()) {
    return this.sensorAvailable(now) && this.lastRealInputAt > 0
      ? this.lastRealInputAt
      : null;
  }

  takeObservation(now = trackingElapsedMs()): InputIntegrityObservation {
    const observation: InputIntegrityObservation = {
      sensor: "windows_low_level_input",
      sensor_available: this.sensorAvailable(now),
      observed_seconds: Math.min(
        300,
        Math.max(0, Math.floor((now - this.observationStartedAt) / 1_000)),
      ),
      real_mouse_events: this.realMouseEvents,
      real_keyboard_events: this.realKeyboardEvents,
      injected_mouse_events: this.injectedMouseEvents,
      injected_keyboard_events: this.injectedKeyboardEvents,
    };
    this.observationStartedAt = now;
    this.realMouseEvents = 0;
    this.realKeyboardEvents = 0;
    this.injectedMouseEvents = 0;
    this.injectedKeyboardEvents = 0;
    return observation;
  }

  private consumeOutput(chunk: string) {
    this.stdoutBuffer += chunk;
    while (true) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) break;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      const report = parseProbeReport(line);
      if (!report) continue;
      const now = trackingElapsedMs();
      this.lastReportAt = now;
      this.hasReceivedReport = true;
      this.realMouseEvents += report.real_mouse;
      this.realKeyboardEvents += report.real_keyboard;
      this.injectedMouseEvents += report.injected_mouse;
      this.injectedKeyboardEvents += report.injected_keyboard;
      if (
        hasRealInput(report) ||
        report.injected_mouse > 0 ||
        report.injected_keyboard > 0
      ) {
        this.lastProbeEventAt = now;
      }
      if (hasRealInput(report)) {
        this.lastRealInputAt = now;
        // One physical mouse or keyboard event is real presence. Requiring
        // activity across several reports made a quick mouse move look ignored
        // and pushed employees to type unnecessarily. Injected events stay
        // excluded because the native probe reports them in separate counters.
        this.lastTrustedInputAt = now;
      }
    }
  }
}
