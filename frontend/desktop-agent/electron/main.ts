import { readStorageSnapshot, freeDiskBytes } from "./services/storageMonitor.js";
import { screenshotStorageHealth, updateDownloadFits, type StorageSnapshot } from "./services/storageBudget.js";
import { activeSyncOwner, captureSyncContext, syncContextIsCurrent, syncOwnerKey, type SyncOwner } from "./services/syncIdentity.js";
import { TaskNotificationMonitor } from "./services/taskNotifications.js";
import { getTaskNoticeFeed, getTaskBoard } from "./services/agentApi.js";
import { askForAuctionTask, callAuctions, downloadAuctionFile, downloadAuctionShot, getAuctionsEnabled, getHouseNotices, getTrackerFocus, handInAuctionWork, sendAuctionBid, uploadAuctionFile } from "./services/agentApi.js";
import { TaskMemory, type LastTask, type TaskMoment } from "./services/taskMemory.js";
import { LiveNotices, OpenWorkRequest, isHouseNotice, noticeText, pickHouseNotices, seenBody, type NoticeLanguage } from "./services/houseNotices.js";
import { auctionFailure, checkAuctionAsk, checkAuctionBid, checkAuctionCall, checkAuctionFile, checkAuctionHandIn, checkAuctionShot, checkAuctionUpload, type AuctionResult } from "./services/auctionBridge.js";
import type { TaskNotice } from "./services/taskDeliveryTypes.js";
import { stageCapturedScreenshot, restoreScreenshotOutbox } from "./services/screenshotOutbox.js";
import { reconcileLegacySyncOwnership } from "./services/legacySyncOwnership.js";
import { createScreenshotRetention, type ScreenshotCleanupEvidence } from "./services/screenshotRetention.js";
import { syncStorageEvidence } from "./services/syncStorageEvidence.js";
import { createObservedIdleCounter } from "./services/observedIdle.js";
import { recoverSessionCounterFloor } from "./services/counterContinuity.js";
import { createServerBackpressure } from "./services/serverBackpressure.js";
import { trackingNowMs, trackingNowDate, trackingElapsedMs, trackingClockSynchronized } from "./services/trackingClock.js";
import electronCommon from "electron/common";
import electronMain from "electron/main";
import log from "electron-log/main";
import electronUpdater from "electron-updater";
import dotenv from "dotenv";
import axios from "axios";
import { execFile, fork, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import {
  enrollDeviceWithCredentials,
  getApiBaseUrl,
  getLocalNetworkInfo,
  getNetworkStats,
  setTransportRecoveryListener,
  recordDiagnosticsOpen,
  endSession,
  getAgentConfig,
  getAgentSummary,
  getCurrentSession,
  completeScreenshot,
  createEmployeePortalHandoff,
  downloadAgentScreenshot,
  createAgentTask,
  createAgentTaskChecklistItem,
  deleteAgentTaskChecklistItem,
  createLeaveRequest,
  createTimeAdjustmentRequest,
  createShiftReschedule,
  cancelShiftReschedule,
  getShiftRescheduleDay,
  listShiftReschedules,
  listAgentProjects,
  listLeaveRequests,
  listAgentRecentScreenshots,
  listAgentTasks,
  listMeetings,
  startMeeting as apiStartMeeting,
  endMeeting as apiEndMeeting,
  initiateScreenshot,
  reportScreenshotSkip,
  getCapturePause,
  getAssessmentNotifications,
  getMyAssessmentsSummary,
  getMyAssessmentCatalogue,
  createMyExamRequest,
  cancelMyExamRequest,
  createExamTicket,
  getExamHold,
  postFocusEvent,
  getMyProfile,
  updateMyProfile,
  createMyProfileCorrection,
  getMyJobDescription,
  approveMyJobDescription,
  requestMyJobDescriptionChanges,
  requestMyJobDescriptionEdit,
  downloadMyJobDescriptionPdf,
  listTimeAdjustmentRequests,
  sendQueuedRequest,
  sendActivityEvent,
  sendHeartbeat,
  replayHeartbeatHistory,
  resumePaidPause,
  recoverClosedSession,
  startSession,
  type ScreenshotMetadata,
  type AgentTask as ApiAgentTask,
  type AgentProject,
  type AgentSummary,
  type PauseState,
  type WorkdayState,
  type LeaveRequestsPayload,
  type TimeAdjustmentRequest,
  uploadScreenshot,
  updateSessionTask,
  updateAgentTaskStage,
  updateAgentTaskChecklistItem,
  type TrackingConfig,
  type RequestPolicy,
  type WorkSession,
} from "./services/agentApi.js";
import {
  clearEnrollmentIdentity,
  discardUndecryptableEnrollment,
  getDeviceToken,
  isEnrolled,
  loadIdentity,
} from "./services/identityStore.js";
import type { StoredIdentity } from "./services/identityStore.js";
import {
  appendLocalTrackingEvent,
  checkpointLocalTrackingSession,
  closeLocalTrackingSession,
  countUnsyncedWork,
  trackingSyncSnapshot,
  createLocalTrackingSession,
  enqueuePendingEvent,
  getDuePendingEvents,
  getOwnedIgnoredHeartbeats,
  getOwnedHeartbeatSnapshots,
  getDuePendingScreenshots,
  getLocalTrackingEvents,
  getOpenLocalTrackingSession,
  getPendingLocalTrackingSession,
  getPendingLocalTrackingSessions,
  getRecoveryBaseline,
  getServerSessionIdForLocalSession,
  hasPendingEventsForSession,
  initializeLocalDatabase,
  screenshotRetentionRows,
  retireExpiredScreenshotRows,
  setPendingSyncListener,
  listTerminalPendingScreenshots,
  markLocalTrackingSessionSynced,
  setRecoveryBaseline,
  markPendingEventFailed,
  markPendingEventIgnored,
  markPendingEventPermanentlyRejected,
  markPendingEventUploaded,
  markPendingScreenshotFailed,
  markPendingScreenshotUploaded,
  listPendingMeetingEvents,
  purgeTerminalPendingEvents,
  purgeTerminalScreenshotRows,
  type LocalTrackingSession,
} from "./services/localDb.js";
import {
  boundedMeetingEnd,
  deriveActiveMeeting,
  mergeMeetingsForDisplay,
  nextSyncStep,
  type LocalMeetingRecord,
  type MeetingSyncState,
} from "./services/meetingStore.js";
import {
  breakWindowAt,
  idleSecondsOutsideBreaks,
  type BreakWindow,
} from "./services/breakWindows.js";
import {
  RUN_KEY,
  STARTUP_APPROVED_KEY,
  STARTUP_VALUE_NAME,
  desiredStartupCommand,
  findLegacyInstall,
  legacyCleanupScript,
  legacyInstallDirectories,
  parseRunValue,
  startupApprovalDisabled,
  startupEntryNeedsRepair,
} from "./services/legacyInstall.js";
import {
  automaticIdleReturnAction,
  hasReachedIdleThreshold,
  IDLE_THRESHOLD_MINUTES,
  idleDurationAfterThreshold,
  idleReturnInputDetected,
  inputResumedAfterIdle,
  withinIdleResumeGrace,
  reclassifyVerifiedReturnCounters,
  shouldWaitForInputBeforeRestart,
} from "./services/idlePolicy.js";
import { sessionGroupForEndpoint } from "./services/pendingEventOrdering.js";
import { createCoalescedRefresh } from "./services/coalescedRefresh.js";
import { createCoalescedOperation } from "./services/coalescedOperation.js";
import { getUserFacingError } from "./services/userFacingError.js";
import { trackingTick } from "./services/trackingTick.js";
import { TrackingHealthMonitor } from "./services/trackingHealth.js";
import { trackingStateCheckpoint } from "./services/trackingStateSnapshot.js";
import {
  ManualPauseReminder,
  manualPauseEventDetails,
  type ManualPauseSource,
} from "./services/manualPausePolicy.js";
import { reconcileTrackingStatusAfterSync } from "./services/trackingStatusReconcile.js";
import {
  physicalResumeShouldResumeWork,
  shouldAccrueTrackedTime,
} from "./services/powerTransitionPolicy.js";
import { captureRemainsEligible } from "./services/screenshotCaptureGuard.js";
import {
  createCapturePauseMonitor,
  heartbeatAsksForPausePoll,
} from "./services/capturePause.js";
import { createAssessmentNoticeMonitor, createJsonFileStore } from "./services/assessmentNotifications.js";
import {
  attentionDecision,
  createExamHoldMonitor,
  createFocusEventTracker,
  heartbeatAsksForExamHoldPoll,
  type FocusEventKind,
} from "./services/examHold.js";
import {
  buildExamLinkUrl,
  classifyTicketError,
  examOriginFrom,
  originOf,
} from "./services/examWindowPolicy.js";
import {
  checkAboutMe,
  checkCancelRequest,
  checkCorrection,
  checkExamRequest,
  checkJdComment,
  checkLanguage,
  checkUuid,
  jdPdfFileName,
  looksLikePdf,
} from "./services/agentInputValidation.js";
import {
  confirmQuitWithExamWindow,
  destroyExamWindow,
  isExamWindowOpen,
  isExamWindowOpening,
  openExamWindow,
} from "./examWindow.js";
import { allowManagerView, closeManagerView, loadManagerView } from "./managerView.js";
import { checkManagerViewAsk } from "./services/managerViewPolicy.js";
import { sessionSnapshotIsApplicable } from "./services/sessionSnapshotGuard.js";
import {
  mergeRecoveredCounters,
  offsetRecoveredEventPayload,
  recoveryResponseCredited,
  restoreOpenLocalTrackingSnapshot,
} from "./services/offlineTracking.js";
import {
  endOfPreviousLocalDayIso,
  recoveryEndTimestampIso,
} from "./services/localDayBoundary.js";
import {
  InputIntegrityMonitor,
  type InputIntegrityObservation,
} from "./services/inputIntegrity.js";
import {
  connectionStatusAfterApiFailure,
  isPermanentScreenshotSyncFailure,
} from "./services/runtimePolicies.js";
import {
  canAdoptPromotedLocalSession,
  isSessionCounterToday,
  promotableLocalSessionIds,
  reconcileWorkedToday,
  resolveSessionCounterSeconds,
  shouldRolloverRestoredLocalSession,
  shouldResetDailyCountersForSession,
} from "./services/dailyCounters.js";
import {
  newWorkdayStartAction,
  requiresExplicitFreshSessionStart,
} from "./services/trackingStartPolicy.js";
import {
  CRASH_RECOVERY_STABLE_MS,
  crashRecoveryAttempt,
  crashRecoveryShouldContinue,
  isCrashRecoveryLaunch,
} from "./services/crashRecovery.js";
import {
  isWhatsAppScreenshotActivity,
  privacyBlurSampleSize,
} from "./services/screenshotPrivacy.js";
import {
  isAuthPendingEventSyncFailure,
  isPermanentPendingEventSyncFailure,
} from "./services/pendingSyncPolicy.js";
import {
  REQUIRED_UPDATE_CHECK_INTERVAL_MINUTES,
  installAttemptOutcome,
  shouldClearInstallRecoveryOnBeforeQuit,
  silentInstallAllowed,
  updateDownloadStalled,
  UPDATE_INSTALL_RECOVERY_MS,
  type UpdateInstallAttempt,
} from "./services/updateInstallPolicy.js";

const { nativeImage, shell } = electronCommon;
const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  screen,
  session,
  Tray,
} = electronMain;
const { autoUpdater } = electronUpdater;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Dev/prod isolation. A local `electron .` run and the INSTALLED app otherwise
// share %APPDATA%/<productName> — the same meetings.json, offline queue, device
// credentials, AND single-instance lock. That makes local testing consume or
// mutate the packaged app's real meeting queue, and the shared lock can hand the
// dev window to the already-running installed process (so source changes appear
// to "not take"). In development, redirect userData to a separate directory so
// the two never collide. This MUST run before any getPath("userData"), the log
// file transport, dotenv, or requestSingleInstanceLock — the lock file lives
// under userData, so a distinct dev path yields a distinct lock.
if (!app.isPackaged) {
  // The E2E harness gives every run a throwaway profile so tests never adopt
  // (or sign out) the developer's real dev identity.
  const devUserData =
    process.env.KHALIDUO_E2E_USER_DATA_DIR ||
    path.join(app.getPath("appData"), `${app.getName()}-dev`);
  app.setPath("userData", devUserData);
}

// Bound Chromium's disposable HTTP cache without moving userData/DPAPI keys.
app.commandLine.appendSwitch("disk-cache-size", String(64 * 1024 * 1024));
log.transports.file.maxSize = 5 * 1024 * 1024;
let storageSnapshot: StorageSnapshot = { freeBytes: null, outboxBytes: 0, databaseBytes: 0, checked: false };
let storageCheck: Promise<void> | null = null;
let screenshotBatchBytes = 0;
let screenshotCleanupReport: ScreenshotCleanupEvidence | null = null;
let screenshotRetention: ReturnType<typeof createScreenshotRetention> | null = null;
let screenshotRetentionCheck: Promise<void> | null = null;
let lastScreenshotRetentionAt = -Infinity;
function maintainScreenshotRetention(): Promise<void> {
  if (screenshotRetentionCheck) return screenshotRetentionCheck;
  // File mtimes cannot be trusted while the OS clock is far from server UTC.
  if (!trackingClockSynchronized() || Math.abs(Date.now() - trackingNowMs()) > 5 * 60_000 ||
      trackingElapsedMs() - lastScreenshotRetentionAt < 60_000) return Promise.resolve();
  lastScreenshotRetentionAt = trackingElapsedMs();
  screenshotRetention ??= createScreenshotRetention({
    directories: [...new Set([getPendingScreenshotDirectory(),
      path.join(app.getPath("appData"), "khaliduo-desktop-agent", "pending-screenshots")])],
    readRows: screenshotRetentionRows,
    retireRows: retireExpiredScreenshotRows,
    isInFlight: (id) => [...inFlightScreenshotUploads].some((key) => key.endsWith(`:${id}`)),
  });
  screenshotRetentionCheck = screenshotRetention.run(trackingNowMs(), true)
    .then((report) => { if (report) screenshotCleanupReport = report; })
    .then(() => refreshStorageBudget())
    .catch((error) => log.warn("Screenshot privacy cleanup will retry", safeErrorForLog(error)))
    .finally(() => { screenshotRetentionCheck = null; });
  return screenshotRetentionCheck;
}
function currentStorageHealth() {
  return screenshotStorageHealth(storageSnapshot, screenshotBatchBytes);
}
function refreshStorageBudget(): Promise<void> {
  if (storageCheck) return storageCheck;
  storageCheck = readStorageSnapshot(app.getPath("userData"), getPendingScreenshotDirectory())
    .then((value) => { storageSnapshot = value; })
    .finally(() => { storageCheck = null; });
  return storageCheck;
}

type AgentRuntimeStatus = {
  noticeOwner?: string | null;
  enrolled: boolean;
  employeeName: string;
  employeeEmail: string | null;
  employeeAvatarUrl: string | null;
  deviceName: string;
  deviceId: string | null;
  macAddress: string | null;
  localIpAddress: string | null;
  trackingStatus:
    | "starting"
    | "active"
    | "idle"
    | "locked"
    | "sleeping"
    | "paused"
    | "offline"
    | "error";
  trackingPaused: boolean;
  sessionStartedAt: string | null;
  workedTodaySeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  eligibleIdleSeconds: number;
  connectionStatus: "online" | "offline";
  lastScreenshotAt: string | null;
  screenshotMonitoringEnabled: boolean;
  screenshotCaptureActive: boolean;
  powerSource: "ac" | "battery";
  lastSuccessfulSyncAt: string | null;
  agentVersion: string;
  tasks: RuntimeTask[];
  projects: AgentProject[];
  selectedTask: RuntimeTask | null;
  timeAdjustmentRequests: TimeAdjustmentRequest[];
  leaveRequests: LeaveRequestsPayload | null;
  requestPolicy: RequestPolicy | null;
  timeSummary: Pick<AgentSummary, "today" | "week" | "month"> | null;
  dailyTargetSeconds: number;
  dailyTargetProgressPercent: number;
  activityPercent: number;
  normalSeconds: number;
  extraSeconds: number;
  overtimeEnabled: boolean;
  extraTimeStatus: "none" | "pending_overtime" | "recorded_not_counted";
  paidPauseEndsAt: string | null;
  paidPauseRemainingSeconds: number;
  paidPauseBalanceRemainingSeconds: number | null;
  recentTasks: RuntimeTask[];
  todayTimeline: AgentSummary["today_timeline"] | null;
  idleRequestPeriods: NonNullable<AgentSummary["idle_request_periods"]>;
  breakBank: NonNullable<AgentSummary["break_bank"]> | null;
  flexibleDay: AgentSummary["flexible_day"] | null;
  attendanceWeek: NonNullable<AgentSummary["attendance_week"]> | null;
  lastIdleAlert: IdleLossAlert | null;
  locallyEndedIdleAt: string | null;
  updateStatus:
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "ready"
    | "installing"
    | "up-to-date"
    | "error";
  updateVersion: string | null;
  updatePercent: number | null;
  // The server reported this build is below the supported version.
  updateRequired: boolean;
  // Spec 023: this employee has auction houses, so Work is shown.
  auctionHouses: boolean;
  // Spec 023: the running session's own task, also when it is not in `tasks`.
  sessionTaskId: string | null;
  // Spec 023: the last task, offered while nothing is selected.
  continueTask: LastTask | null;
  // The employee started tracking on this other device, which ended this one.
  trackingMovedToDevice: string | null;
  activeMeeting: ActiveMeeting | null;
  meetings: MeetingSummary[];
};

type ActiveMeeting = {
  deviceId: string;
  idempotencyKey: string;
  title: string;
  reason: string;
  startedAt: string;
  expectedEndAt: string;
  workSessionId: string | null;
  projectId: string | null;
  taskId: string | null;
  syncState: MeetingSyncState;
  lastError: string | null;
};

type MeetingSummary = {
  id: string;
  idempotencyKey: string | null;
  title: string;
  reason: string;
  startedAt: string;
  expectedEndAt: string;
  endedAt: string | null;
  lifecycleState: "active" | "ended";
  status: "pending" | "approved" | "rejected";
  recordedSeconds: number;
  approvedSeconds: number | null;
  syncState: MeetingSyncState | null;
  lastError: string | null;
};

type RuntimeTask = {
  id: string;
  name: string;
  description: string | null;
  projectId: string | null;
  projectName: string;
  teamId: string | null;
  teamName: string | null;
  stage:
    | "new_requests"
    | "backlog"
    | "assigned"
    | "in_progress"
    | "ready_for_review"
    | "completed"
    | "blocked"
    | "rejected"
    | "cancelled";
  canUpdateStage: boolean;
  reviewNote: string | null;
  completionNote: string | null;
  priority: "low" | "medium" | "high" | "urgent" | null;
  deadline: string | null;
  checklist: Array<{
    id: string;
    title: string;
    completed: boolean;
    position: number;
    assigneeEmployeeId: string | null;
  }>;
  activeSeconds: number;
  idleSeconds: number;
  trackedSeconds: number;
};

type IdleLossAlert = {
  id: string;
  kind: "idle_return" | "tracking_start" | "idle_started" | "manual_pause_reminder";
  lostSeconds: number;
  eligibleLostSeconds: number;
  outsideScheduledShift: boolean;
  endedAt: string;
};

type IdleReturnVerification = {
  startedAt: number;
  eventTimestamp: string;
  counterDate: string | null;
  idleSecondsAtStart: number;
  eligibleIdleSecondsAtStart: number;
};

type ForegroundActivity = {
  applicationName: string;
  processName: string;
  siteDomain: string | null;
};

type ForegroundActivitySegment = ForegroundActivity & {
  owner?: SyncOwner | null;
  sessionId: string;
  startedAt: number;
  lastObservedAt: number;
};

const execFileAsync = promisify(execFile);
const FOREGROUND_SAMPLE_INTERVAL_MS = 15_000;
const FOREGROUND_SEGMENT_MAX_MS = 60_000;
const LONG_IDLE_SESSION_SPLIT_SECONDS = 4 * 60 * 60;

let mainWindow: Electron.BrowserWindow | null = null;
let tray: Electron.Tray | null = null;
let isQuitting = false;
let crashRecoveryWatchdog: ChildProcess | null = null;
let crashRecoveryStableTimer: ReturnType<typeof setTimeout> | null = null;
let crashRecoveryRestartTimer: ReturnType<typeof setTimeout> | null = null;
let quitNotificationSent = false;
let currentSessionId: string | null = null;
let localTrackingSessionId: string | null = null;
// Bumped whenever the device identity changes (logout / re-enrollment). An
// in-flight session snapshot captured before the change is discarded so it
// cannot contaminate a newly-enrolled identity's state.
let enrollmentGeneration = 0;
let isPromotingLocalTrackingSessions = false;
let lastLocalTrackingCheckpointAt = 0;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let durationTimer: ReturnType<typeof setInterval> | null = null;
let foregroundActivityTimer: ReturnType<typeof setInterval> | null = null;
let foregroundActivityTickRunning = false;
let foregroundActivitySegment: ForegroundActivitySegment | null = null;
// The most recent foreground-activity flush kicked off by clearRuntimeTimers.
// Its upload posts a foreground_activity event to the same /events endpoint as a
// session End, so shutdown/sign-out finalization must be able to order End behind
// it (and behind any durable row it enqueues on failure) rather than closing the
// session first (F1).
let pendingForegroundActivityFlush: Promise<void> | null = null;
const inputIntegrityMonitor = new InputIntegrityMonitor();
let lastInputProbeStartAttemptAt = 0;
let lastInputProbeRestartAt = 0;
let inputProbeMissingWasLogged = false;
let idleTimer: ReturnType<typeof setInterval> | null = null;
let idleAttentionTimer: ReturnType<typeof setTimeout> | null = null;
let idleAlertAttentionActive = false;
let isFinishingAutomaticIdle = false;
let automaticIdleStartPromise: Promise<boolean> | null = null;
let automaticIdleFinishPromise: Promise<boolean> | null = null;
let manualPauseTransitionPromise: Promise<boolean> | null = null;
let updateAttentionActive = false;
let screenshotTimer: ReturnType<typeof setTimeout> | null = null;
let screenshotQueue: number[] = [];
let screenshotWindowEndsAt: number | null = null;
// Bumped whenever screenshot-capture eligibility is lost (pause, lock, sleep,
// battery, logout, re-enrollment). An in-flight capture snapshots this value and
// aborts if it changes across an await, so a Pause that lands mid-capture — even
// a full pause→resume cycle within one await — cannot yield a new image.
let screenshotCaptureGeneration = 0;
// Spec 013 (R09): server-driven screenshot pause during the survey / wellbeing check-in.
const capturePause = createCapturePauseMonitor({
  fetchState: () => (runtimeStatus.enrolled ? getCapturePause() : Promise.resolve(null)),
});
// Spec 013: assessment notices as desktop notifications (polls at most every 5 min).
const assessmentNotices = createAssessmentNoticeMonitor({
  identity: () => (runtimeStatus.enrolled && runtimeStatus.deviceId ? `${runtimeStatus.deviceId}|${runtimeStatus.employeeEmail ?? ""}` : null),
  fetchFeed: getAssessmentNotifications,
  store: createJsonFileStore(() => path.join(app.getPath("userData"), "assessment-notifications.json")),
  show: ({ title, body }) => {
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title, body, icon: getAppIconPath() });
    notice.on("click", () => void openEmployeePortal("assessments"));
    notice.show();
  },
});
// Spec 022 (R03/R09): while an exam is in progress the idle alert, the
// tracking-start and manual-pause prompts and update attention are held (not
// shown, no focus taken). Idle is still measured and recorded exactly as
// before; only the presentation waits. A failed poll means no hold.
let heldIdleAlertId: string | null = null;
let updateAttentionHeld = false;
let updateInstallDeferredForExam = false;
let idleAlertFocusEventId: string | null = null;
let updateFocusEventId: string | null = null;
// Startup: one exam-hold check before the first prompt takes focus (a tracker
// restarted during an exam). Bounded by EXAM_HOLD_STARTUP_CHECK_MS; a failed or
// slow check means no hold. Presentation only: tracking state is unchanged.
const EXAM_HOLD_STARTUP_CHECK_MS = 5_000;
let examHoldStartupCheckPending = false;
let examQuitConfirmed = false;
const examHold = createExamHoldMonitor({
  fetchState: () => (runtimeStatus.enrolled ? getExamHold() : Promise.resolve(null)),
  examWindowOpen: () => isExamWindowOpen(),
  onChange: (held) => {
    log.info(held ? "Exam hold started: focus-taking prompts wait" : "Exam hold ended");
    if (held) lowerAttentionForExam();
    else if (!examHoldStartupCheckPending) {
      releaseHeldAttention();
      installUpdateDeferredForExam();
    }
    notifyRendererStatus();
  },
});

/** Focus-taking prompts wait: exam hold, or the bounded startup check is still running. */
function examAttentionHeld() {
  return examHoldStartupCheckPending || examHold.isHeld();
}

function startExamHoldStartupCheck() {
  if (!runtimeStatus.enrolled) return;
  examHoldStartupCheckPending = true;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    examHoldStartupCheckPending = false;
    if (!examHold.isHeld()) {
      releaseHeldAttention();
      installUpdateDeferredForExam();
    }
  };
  setTimeout(finish, EXAM_HOLD_STARTUP_CHECK_MS).unref();
  void examHold.poll().finally(finish);
}

/** An update that waited for the exam installs once no exam window or server hold remains. */
function installUpdateDeferredForExam() {
  if (!updateInstallDeferredForExam) return;
  if (isExamWindowOpen() || examHold.serverHoldActive()) return;
  updateInstallDeferredForExam = false;
  if (runtimeStatus.updateStatus === "ready" && !isInstallingUpdate) void installDownloadedUpdate();
}
const focusEvents = createFocusEventTracker({
  post: (event) => postFocusEvent(event),
  newId: () => randomUUID(),
  nowIso: () => trackingNowDate().toISOString(),
});
const focusEventFlushTimer = setInterval(() => {
  if (runtimeStatus.enrolled && focusEvents.pendingCount() > 0) void focusEvents.flush();
}, 60_000);
focusEventFlushTimer.unref();

/** A focus-taking prompt during an exam is reported so the exit is not counted. */
function examFocusReportable() {
  return examHold.examMayBeActive();
}

function idleAlertFocusKind(kind: string | undefined): FocusEventKind {
  if (kind === "tracking_start") return "tracking_start";
  if (kind === "manual_pause_reminder") return "pause_reminder";
  return "idle_alert";
}

/**
 * Show the pending idle alert as before, unless an exam hold is active: then
 * keep it pending (runtimeStatus.lastIdleAlert stays set, so every idle rule
 * sees exactly what it saw before) and show it when the hold ends.
 */
function presentIdleAlert() {
  const alert = runtimeStatus.lastIdleAlert;
  if (!alert) return;
  if (attentionDecision(examAttentionHeld()) === "hold") {
    if (heldIdleAlertId !== alert.id) {
      log.info("Idle prompt held during an exam", { kind: alert.kind });
    }
    heldIdleAlertId = alert.id;
    return;
  }
  heldIdleAlertId = null;
  setIdleAlertAttention(true);
  showMainWindow({ forceForeground: true, centerOnPointerDisplay: true });
  mainWindow?.webContents.send("agent:idle-alert", alert);
}

/** Hold started while a prompt already had attention: stop keeping it on top. */
function lowerAttentionForExam() {
  const window = mainWindow;
  if (runtimeStatus.lastIdleAlert && idleAlertAttentionActive) {
    heldIdleAlertId = runtimeStatus.lastIdleAlert.id;
  }
  if (updateAttentionActive) updateAttentionHeld = true;
  if (!window || window.isDestroyed()) return;
  if (idleAlertAttentionActive || updateAttentionActive) {
    window.setAlwaysOnTop(false);
    window.flashFrame(false);
    // The held prompt must not lock the window: minimise and close work again
    // until the hold ends (setIdleAlertAttention/setUpdateAttention lock them
    // again when the prompt is shown).
    window.setMinimizable(true);
    window.setClosable(true);
  }
}

/** Hold ended: show whatever is still pending, exactly as it would have been shown. */
function releaseHeldAttention() {
  const alert = runtimeStatus.lastIdleAlert;
  if (alert && (heldIdleAlertId === alert.id || idleAlertAttentionActive)) {
    heldIdleAlertId = null;
    presentIdleAlert();
  } else {
    heldIdleAlertId = null;
  }
  if (updateAttentionHeld) {
    updateAttentionHeld = false;
    setUpdateAttention(true);
  }
}

/**
 * Sign-out / identity change: forget everything exam-related from the previous
 * employee so nothing is sent with the next enrollment's token (R05).
 */
function resetExamState() {
  // First, so closing the window below does not start a deferred install.
  updateInstallDeferredForExam = false;
  destroyExamWindow();
  examHold.reset();
  examHoldStartupCheckPending = false;
  examQuitConfirmed = false;
  focusEvents.clear();
  idleAlertFocusEventId = null;
  updateFocusEventId = null;
  heldIdleAlertId = null;
  updateAttentionHeld = false;
}
let syncTimer: ReturnType<typeof setInterval> | null = null;
let pendingQueueSyncPromise: Promise<number | undefined> | null = null;
let immediateQueueSyncTimer: ReturnType<typeof setTimeout> | null = null;
let pendingQueueSyncRequested = false;
let pendingQueueForceRequested = false;
const closedSessionRecoveryRetryAt = new Map<string, number>();
const heartbeatHistoryRetryAt = new Map<string, number>();
const inFlightScreenshotUploads = new Set<string>();
const inFlightPendingEventUploads = new Set<string>();
const heartbeatDelivery = createCoalescedOperation();
const queueBackpressure = createServerBackpressure({
  now: trackingElapsedMs,
  wallNow: trackingNowMs,
  scope: () => {
    const owner = activeSyncOwner();
    return owner ? `${enrollmentGeneration}:${syncOwnerKey(owner)}` : null;
  },
  ready: () => requestImmediateQueueSync(),
});
const idleObservationCounter = createObservedIdleCounter(randomUUID);
let automaticTrackingRetryTimer: ReturnType<typeof setTimeout> | null = null;
let trackingWatchdogTimer: ReturnType<typeof setInterval> | null = null;
let isStartingTrackingAutomatically = false;
let idleSecondsBeforeCurrentIdle = 0;
let eligibleIdleSecondsBeforeCurrentIdle = 0;
let idleWallClockStartedAt: number | null = null;
let automaticIdleStartedDuringBreak = false;
// Idle that the employee's saved break minutes pay for: no idle popup, and the
// return resumes quietly. `endsAtMs` is when the saved minutes run out.
let savedBreakCover: { startedAtMs: number; endsAtMs: number } | null = null;
let lastObservedSystemIdleSeconds: number | null = null;
let lastObservedOperatingSystemIdleSeconds: number | null = null;
let lastHandledIdleReturnInputAt = 0;
let idleReturnVerification: IdleReturnVerification | null = null;
let idleResumedAt: number | null = null;
let waitingForInputAfterIdleSessionClose = false;
let freshSessionStartConfirmed = false;
let freshSessionStartPromptActive = false;
// Local date the new-workday watcher last saw, and whether that day still has
// to decide between "already working" and "ask to start on the first input".
let workdayWatchDate: string | null = null;
let newWorkdayStartPending = false;
let lastDurationTickAt: number | null = null;
let workedTodayBaseSeconds = 0;
let activeCounterDate: string | null = null;
let trackingPausedByUser = false;
let unpaidPauseActive = false;
const manualPauseReminder = new ManualPauseReminder();
let isHandlingWindowClose = false;
let hasShownMinimizeBalloon = false;
let updateCheckTimer: ReturnType<typeof setInterval> | null = null;
let initialUpdateCheckTimer: ReturnType<typeof setTimeout> | null = null;
let updateRetryTimer: ReturnType<typeof setTimeout> | null = null;
let updateInstallRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
let manualUpdateCheckRequested = false;
let isUpdateCheckRunning = false;
let isInstallingUpdate = false;
let consecutiveUpdateFailures = 0;
let lastUpdateProgressAt: number | null = null;
let updateDownloadNotifiedVersion: string | null = null;
let lastFullSummaryRefreshAt = 0;
let lastMetadataRefreshAt = 0;
let isRefreshingTrackingConfig = false;
let isRefreshingTasks = false;
let isRefreshingTimeAdjustments = false;
let isRefreshingLeaveRequests = false;
let paidPauseTimer: ReturnType<typeof setTimeout> | null = null;
let displaySleepBlockerId: number | null = null;
let onAcPower = true;
// Physical screen-lock / system-sleep state, tracked independently of the
// employee's work-intent status. A deliberately stopped or paused session leaves
// trackingStatus at "paused" across a lock/unlock cycle, so screenshot
// eligibility and displayed state must consult these physical flags — not the
// work status — to know whether the machine is actually locked or asleep (D5).
let screenLocked = false;
let systemSleeping = false;
// True from the synchronous start of sign-out until the runtime has been reset.
// Sign-out is local-first: accrual and screenshot acquisition stop immediately,
// before any network flush is awaited, and this gate keeps capture blocked while
// the enrolled-but-stopped screenshot policy would otherwise still apply (D6).
let isSigningOut = false;
// Exclusive ownership of the credential-enrollment operation, kept DISTINCT from
// the identity `enrollmentGeneration` (which activation itself increments). A
// unique token is reserved synchronously at the IPC entry and released when the
// operation completes; only the reserving operation may persist, activate and
// report success, so two overlapping enrollments cannot both write credentials
// before either activates (I1).
let enrollmentOperationSeq = 0;
let activeEnrollmentToken: number | null = null;
// A durable finalization End is written to the pending-events outbox BEFORE its
// in-flight predecessors are awaited, so it survives a process kill during that
// wait (O1). Enqueuing it with this sentinel created_at makes it sort LAST within
// its session group (delivery is ordered by created_at asc), so a kill-then-restart
// still replays predecessor evidence first and closes the session with End last —
// preserving causal order without the naive "insert End earlier" inversion.
const FINALIZATION_ORDER_SENTINEL = "9999-12-31T23:59:59.999Z";
// Upper bound on the ENTIRE shutdown finalization (all predecessor + foreground +
// queue-flush waits together), not each request. Because the final End is made
// durable BEFORE those waits (O1), exceeding this deadline is safe: the process
// can exit and next-launch queue replay delivers End in causal order. Without the
// bound, a hung predecessor or stalled sync could keep the app from ever quitting.
const SHUTDOWN_FINALIZATION_DEADLINE_MS = 15_000;
let trackingConfig: TrackingConfig = {
  screenshot_enabled: true,
  screenshot_interval_minutes: 10,
  screenshots_per_interval: 1,
  idle_threshold_minutes: IDLE_THRESHOLD_MINUTES,
  capture_during_idle: false,
  offline_threshold_minutes: 3,
  screenshot_retention_days: 30,
};

const runtimeStatus: AgentRuntimeStatus = {
  enrolled: false,
  employeeName: "Not enrolled",
  employeeEmail: null,
  employeeAvatarUrl: null,
  deviceName: process.env.COMPUTERNAME ?? "Windows device",
  deviceId: null,
  macAddress: null,
  localIpAddress: null,
  trackingStatus: "starting",
  trackingPaused: false,
  sessionStartedAt: null,
  workedTodaySeconds: 0,
  activeSeconds: 0,
  idleSeconds: 0,
  eligibleIdleSeconds: 0,
  connectionStatus: "offline",
  lastScreenshotAt: null,
  screenshotMonitoringEnabled: true,
  screenshotCaptureActive: false,
  powerSource: "ac",
  lastSuccessfulSyncAt: null,
  agentVersion: app.getVersion(),
  tasks: [],
  projects: [],
  selectedTask: null,
  timeAdjustmentRequests: [],
  leaveRequests: null,
  requestPolicy: null,
  timeSummary: null,
  dailyTargetSeconds: 8 * 60 * 60,
  dailyTargetProgressPercent: 0,
  activityPercent: 0,
  normalSeconds: 0,
  extraSeconds: 0,
  overtimeEnabled: false,
  extraTimeStatus: "none",
  paidPauseEndsAt: null,
  paidPauseRemainingSeconds: 0,
  paidPauseBalanceRemainingSeconds: null,
  recentTasks: [],
  todayTimeline: null,
  idleRequestPeriods: [],
  breakBank: null,
  flexibleDay: null,
  attendanceWeek: null,
  lastIdleAlert: null,
  locallyEndedIdleAt: null,
  updateStatus: "idle",
  updateVersion: null,
  updatePercent: null,
  updateRequired: false,
  auctionHouses: false,
  sessionTaskId: null,
  continueTask: null,
  trackingMovedToDevice: null,
  activeMeeting: null,
  meetings: [],
};

const privacyNotice =
  "While work tracking is active, Khaliduo records the foreground application name and, for supported browsers, the website domain. Company policy may also capture periodic workplace screenshots while this enrolled device is active, unlocked, and connected to AC power. To protect attendance integrity, the Windows agent counts real versus software-injected input events; it never records keys, typed text, click coordinates, passwords, webcam, microphone, full URLs, or personal files.";

const FOREGROUND_WINDOW_POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class KhaliduoForegroundWindow {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
'@ -ErrorAction SilentlyContinue

$handle = [KhaliduoForegroundWindow]::GetForegroundWindow()
if ($handle -eq [IntPtr]::Zero) {
  [PSCustomObject]@{ processName = $null; url = $null } | ConvertTo-Json -Compress
  exit 0
}

$processId = [uint32]0
[void][KhaliduoForegroundWindow]::GetWindowThreadProcessId($handle, [ref]$processId)
$processInfo = Get-Process -Id $processId -ErrorAction Stop
$processName = $processInfo.ProcessName.ToLowerInvariant()
$url = $null
$browserProcesses = @('chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi')

if ($browserProcesses -contains $processName) {
  try {
    Add-Type -AssemblyName UIAutomationClient
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
    $rootBounds = $root.Current.BoundingRectangle
    $editCondition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit
    )
    $edits = $root.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      $editCondition
    )
    foreach ($element in $edits) {
      try {
        $rectangle = $element.Current.BoundingRectangle
        if ($rectangle.Top -gt ($rootBounds.Top + 240)) { continue }
        $pattern = $element.GetCurrentPattern(
          [System.Windows.Automation.ValuePattern]::Pattern
        )
        $candidate = $pattern.Current.Value.Trim()
        if (
          $candidate -match '^(https?://|[a-z0-9][a-z0-9.-]+\.[a-z]{2,}([/:]|$))'
        ) {
          $url = $candidate
          break
        }
      } catch {
        continue
      }
    }
  } catch {
    $url = $null
  }
}

[PSCustomObject]@{ processName = $processName; url = $url } | ConvertTo-Json -Compress
`;

dotenv.config({
  path: app.isPackaged
    ? path.join(process.resourcesPath, "khaliduo-runtime.env")
    : path.join(app.getAppPath(), ".env"),
});

// Safe, non-secret runtime identity — surfaced in Settings and logged at startup
// so you can confirm WHICH process owns the window and that dev is not pointed at
// the packaged app's state or the wrong backend. No tokens or credentials here.
function runtimeDiagnostics() {
  return {
    buildIdentifier: `${app.getVersion()}${app.isPackaged ? "" : "-dev"}`,
    environment: app.isPackaged ? ("packaged" as const) : ("development" as const),
    processId: process.pid,
    userDataPath: app.getPath("userData"),
    apiBaseUrl: getApiBaseUrl(),
  };
}

log.info("Khaliduo runtime diagnostics", runtimeDiagnostics());

// Shown in Settings; fixed for the life of the process, so read once.
const platformLabel = `${os.version()} · ${process.arch === "x64" ? "64-bit" : process.arch}`;

// Developer diagnostics panel. A support tool, not a hidden backdoor: it is
// off unless a passcode is configured at build time, every capability is
// read-only or a benign resync, and opening it is written to the company audit
// log against this device. The trigger word (typed while the app is focused)
// is not a secret — it only brings up the passcode prompt; the passcode is the
// gate and is verified here in the main process, never shipped to the renderer.
const DIAGNOSTICS_PASSCODE = (process.env.KHALIDUO_DIAG_PASSCODE ?? "").trim();
const DIAGNOSTICS_TRIGGER = (
  process.env.KHALIDUO_DIAG_TRIGGER ?? "zyaddiagnose"
).trim();
const diagnosticsEnabled = DIAGNOSTICS_PASSCODE.length > 0;
let diagnosticsUnlocked = false;

function diagnosticsSnapshot() {
  const identity = loadIdentity();
  return {
    capturedAt: trackingNowDate().toISOString(),
    appVersion: app.getVersion(),
    environment: app.isPackaged ? "packaged" : "development",
    platform: platformLabel,
    apiBaseUrl: getApiBaseUrl(),
    employeeName: identity?.employeeName ?? runtimeStatus.employeeName,
    deviceName: identity?.deviceName ?? runtimeStatus.deviceName,
    enrolled: Boolean(identity?.deviceId),
    connectionStatus: runtimeStatus.connectionStatus,
    lastSuccessfulSyncAt: runtimeStatus.lastSuccessfulSyncAt,
    network: getNetworkStats(),
    unsynced: countUnsyncedWork(),
    logFile: diagnosticsLogPaths().current,
  };
}

function diagnosticsLogPaths() {
  // electron-log writes main.log in the logs folder; the previous file is
  // rotated to main.old.log next to it.
  const current = log.transports.file.getFile().path;
  return { current, previous: path.join(path.dirname(current), "main.old.log") };
}

function normalizeTrackingConfig(config: TrackingConfig): TrackingConfig {
  const configuredIdleThreshold = Number(config.idle_threshold_minutes);
  return {
    ...config,
    idle_threshold_minutes:
      Number.isFinite(configuredIdleThreshold) && configuredIdleThreshold >= 1
        ? Math.min(120, Math.floor(configuredIdleThreshold))
        : IDLE_THRESHOLD_MINUTES,
    screenshot_interval_minutes: Math.max(
      1,
      Math.min(240, config.screenshot_interval_minutes ?? 10),
    ),
    screenshots_per_interval: Math.max(
      1,
      Math.min(2, config.screenshots_per_interval ?? 1),
    ),
  };
}

function mapTask(task: ApiAgentTask): RuntimeTask {
  return {
    id: task.id,
    name: task.name,
    description: task.description ?? null,
    projectId: task.project_id,
    projectName: task.project_name,
    teamId: task.team_id,
    teamName: task.team_name,
    stage: task.stage,
    canUpdateStage: task.can_update_stage,
    reviewNote: task.review_note ?? null,
    completionNote: task.completion_note ?? null,
    priority: task.priority ?? null,
    deadline: task.deadline ?? null,
    checklist: (task.checklist ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      completed: item.completed,
      position: item.position,
      assigneeEmployeeId: item.assignee_employee_id,
    })),
    activeSeconds: task.active_seconds ?? 0,
    idleSeconds: task.idle_seconds ?? 0,
    trackedSeconds: task.tracked_seconds ?? 0,
  };
}

function selectRuntimeTask(taskId?: string | null) {
  runtimeStatus.selectedTask = taskId
    ? (runtimeStatus.tasks.find((task) => task.id === taskId) ?? null)
    : null;
}

type ApiErrorPayload = {
  error?: { code?: string; message?: string };
  detail?: string;
};

function apiResponseStatus(error: unknown) {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}

function apiErrorCode(error: unknown) {
  if (!axios.isAxiosError(error)) return undefined;
  return (error.response?.data as ApiErrorPayload | undefined)?.error?.code;
}

/** Keep credentials and request headers out of persistent desktop logs. */
function safeErrorForLog(error: unknown) {
  if (axios.isAxiosError(error)) {
    const payload = error.response?.data as ApiErrorPayload | undefined;
    return {
      name: error.name,
      message: error.message,
      code: error.code,
      status: error.response?.status,
      apiCode: payload?.error?.code,
      apiMessage: payload?.error?.message ?? payload?.detail,
    };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { message: String(error) };
}

function isDeviceIdentityMismatch(error: unknown) {
  if (!axios.isAxiosError(error) || error.response?.status !== 401) {
    return false;
  }
  const data = error.response.data as
    { error?: { message?: string }; detail?: string } | undefined;
  const message = String(
    data?.error?.message ?? data?.detail ?? "",
  ).toLowerCase();
  return message.includes("device token identity does not match");
}

// Single source of truth for clearing every employee/session-specific field of
// runtimeStatus back to its signed-out defaults. Both sign-out and re-enrollment
// reset paths use it so no personal field (leave requests, recent tasks, request
// policy, avatar, summary, counters, ...) can survive by being forgotten in one
// hand-maintained object but not the other (D4). Deliberately device-global
// settings (e.g. dailyTargetSeconds default, screenshot monitoring toggle) are
// intentionally not cleared here.
function clearedPersonalRuntimeStatus(): Partial<AgentRuntimeStatus> {
  return {
    noticeOwner: null,
    enrolled: false,
    employeeName: "Not enrolled",
    employeeEmail: null,
    employeeAvatarUrl: null,
    deviceName: process.env.COMPUTERNAME ?? "Windows device",
    deviceId: null,
    macAddress: null,
    localIpAddress: null,
    trackingStatus: "starting",
    trackingPaused: false,
    sessionStartedAt: null,
    workedTodaySeconds: 0,
    activeSeconds: 0,
    idleSeconds: 0,
    eligibleIdleSeconds: 0,
    connectionStatus: "offline",
    lastScreenshotAt: null,
    lastSuccessfulSyncAt: null,
    tasks: [],
    projects: [],
    auctionHouses: false,
    sessionTaskId: null,
    continueTask: null,
    selectedTask: null,
    recentTasks: [],
    timeAdjustmentRequests: [],
    leaveRequests: null,
    requestPolicy: null,
    timeSummary: null,
    todayTimeline: null,
    idleRequestPeriods: [],
    breakBank: null,
    flexibleDay: null,
    attendanceWeek: null,
    lastIdleAlert: null,
    locallyEndedIdleAt: null,
    activityPercent: 0,
    normalSeconds: 0,
    extraSeconds: 0,
    overtimeEnabled: false,
    extraTimeStatus: "none",
    dailyTargetProgressPercent: 0,
    paidPauseEndsAt: null,
    paidPauseRemainingSeconds: 0,
    paidPauseBalanceRemainingSeconds: null,
    activeMeeting: null,
    meetings: [],
  } satisfies Partial<AgentRuntimeStatus>;
}

function resetForDeviceReenrollment() {
  // Keep pending local screenshots/events on disk. They can be retried after
  // the employee signs in again; only the invalid local credential is cleared.
  recalculateWorkedTime();
  invalidateInFlightScreenshotCaptures();
  closeActiveLocalTrackingSession(
    trackingNowDate().toISOString(),
    "device_identity_mismatch",
  );
  clearRuntimeTimers();
  inputIntegrityMonitor.stop();
  // The meeting store is keyed to the enrolled device; a re-enrollment starts
  // fresh. Records still awaiting sync were retained on disk for the prior
  // identity and are reloaded only if the same device re-enrolls.
  meetingRecords.clear();
  activeMeeting = null;
  runtimeStatus.activeMeeting = null;
  runtimeStatus.meetings = [];
  clearEnrollmentIdentity();
  enrollmentGeneration += 1;
  configureAutoStart(false);
  trackingPausedByUser = false;
  unpaidPauseActive = false;
  currentSessionId = null;
  workedTodayBaseSeconds = 0;
  activeCounterDate = null;
  idleSecondsBeforeCurrentIdle = 0;
  eligibleIdleSecondsBeforeCurrentIdle = 0;
  idleWallClockStartedAt = null;
  automaticIdleStartedDuringBreak = false;
  automaticIdleStartPromise = null;
  automaticIdleFinishPromise = null;
  manualPauseTransitionPromise = null;
  isFinishingAutomaticIdle = false;
  lastObservedSystemIdleSeconds = null;
  lastObservedOperatingSystemIdleSeconds = null;
  lastHandledIdleReturnInputAt = 0;
  clearIdleReturnVerification();
  idleResumedAt = null;
  waitingForInputAfterIdleSessionClose = false;
  freshSessionStartConfirmed = false;
  freshSessionStartPromptActive = false;
  Object.assign(runtimeStatus, clearedPersonalRuntimeStatus());
  resetExamState();
  tray?.setImage(createTrayImage("#b7791f"));
  rebuildTrayMenu();
  showMainWindow({ forceForeground: true });
  notifyRendererStatus();
}

function noticeOwner(identity: StoredIdentity) {
  const { companyId, employeeId, deviceId } = identity;
  return companyId && employeeId && deviceId
    ? syncOwnerKey({ companyId, employeeId, deviceId })
    : null;
}

function hydrateIdentityStatus() {
  if (discardUndecryptableEnrollment()) {
    log.warn(
      "Stored device token could not be decrypted; cleared enrollment so the employee signs in again",
    );
  }
  const identity = loadIdentity();
  runtimeStatus.enrolled = isEnrolled(identity);
  runtimeStatus.noticeOwner = noticeOwner(identity);
  runtimeStatus.employeeName = identity.employeeName ?? "Not enrolled";
  runtimeStatus.employeeEmail = identity.employeeEmail ?? null;
  runtimeStatus.deviceName =
    identity.deviceName ?? process.env.COMPUTERNAME ?? "Windows device";
  runtimeStatus.deviceId = identity.deviceId ?? null;
  const network = getLocalNetworkInfo();
  runtimeStatus.macAddress = network.macAddress;
  runtimeStatus.localIpAddress = network.ipAddress;
}

async function activateEnrolledDevice(identity: StoredIdentity) {
  // If a sign-out is still draining (e.g. an enrollment response that started
  // before logout is only now resolving), adopting here would let that logout's
  // teardown finally erase this identity — and clearing isSigningOut would
  // reopen work/capture admission mid-teardown. Do not adopt over, or clear,
  // another operation's teardown gate (G2). The IPC entry already rejects
  // enrollments that begin during sign-out; this guards the in-flight response.
  if (isSigningOut) {
    return;
  }
  enrollmentGeneration += 1;
  const activationGeneration = enrollmentGeneration;
  isSigningOut = false;
  runtimeStatus.enrolled = true;
  runtimeStatus.employeeName = identity.employeeName ?? "Enrolled employee";
  runtimeStatus.noticeOwner = noticeOwner(identity);
  runtimeStatus.employeeEmail = identity.employeeEmail ?? null;
  runtimeStatus.deviceName = identity.deviceName ?? runtimeStatus.deviceName;
  runtimeStatus.deviceId = identity.deviceId ?? null;
  const network = getLocalNetworkInfo();
  runtimeStatus.macAddress = network.macAddress;
  runtimeStatus.localIpAddress = network.ipAddress;
  runtimeStatus.trackingStatus = "active";
  runtimeStatus.connectionStatus = "online";
  trackingPausedByUser = false;
  unpaidPauseActive = false;
  runtimeStatus.trackingPaused = false;
  saveTrackingPreferences();
  configureAutoStart(true);
  tray?.setImage(createTrayImage("#1f7a4d"));
  await startTrackingAutomatically();
  // A logout / re-enrollment during any of these awaits invalidates this
  // activation. Stop applying its refresh chain rather than repopulating a
  // now-signed-out or newer identity's runtime (D2).
  if (enrollmentGeneration !== activationGeneration || !runtimeStatus.enrolled) {
    return;
  }
  await refreshTasks();
  if (enrollmentGeneration !== activationGeneration || !runtimeStatus.enrolled) {
    return;
  }
  await refreshTimeAdjustmentRequests();
  if (enrollmentGeneration !== activationGeneration || !runtimeStatus.enrolled) {
    return;
  }
  await refreshLeaveRequests();
  rebuildTrayMenu();
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, "..", "dist-khaliduo", "khaliduo-icon.png"),
    path.join(app.getAppPath(), "dist-khaliduo", "khaliduo-icon.png"),
    path.join(app.getAppPath(), "public", "khaliduo-icon.png"),
  ];
  return (
    candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
  );
}

function createTrayImage(color = "#342361") {
  const brandIcon = nativeImage.createFromPath(getAppIconPath());
  if (!brandIcon.isEmpty()) {
    return brandIcon.resize({ width: 24, height: 24, quality: "best" });
  }
  return nativeImage.createFromDataURL(
    "data:image/svg+xml;utf8," +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="6" fill="${color}"/><path d="M9 17l5 5 10-12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
      ),
  );
}

function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600)
    .toString()
    .padStart(2, "0");
  const minutes = Math.floor((totalSeconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const seconds = Math.floor(totalSeconds % 60)
    .toString()
    .padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function updateDisplaySleepBlocker() {
  const shouldKeepDisplayAwake =
    runtimeStatus.enrolled &&
    hasTrackingSession() &&
    !trackingPausedByUser &&
    !runtimeStatus.trackingPaused &&
    !isQuitting;
  const blockerIsRunning =
    displaySleepBlockerId !== null &&
    powerSaveBlocker.isStarted(displaySleepBlockerId);

  if (shouldKeepDisplayAwake && !blockerIsRunning) {
    displaySleepBlockerId = powerSaveBlocker.start("prevent-display-sleep");
    log.info("Display sleep prevention enabled while tracking is running");
    return;
  }
  if (
    !shouldKeepDisplayAwake &&
    blockerIsRunning &&
    displaySleepBlockerId !== null
  ) {
    powerSaveBlocker.stop(displaySleepBlockerId);
    displaySleepBlockerId = null;
    log.info("Display sleep prevention disabled");
  }
}

function rebuildTrayMenu() {
  if (!tray) {
    return;
  }

  updateDisplaySleepBlocker();

  const trackingActive =
    hasTrackingSession() &&
    !trackingPausedByUser &&
    !runtimeStatus.trackingPaused;
  const normalTodaySeconds = Math.min(
    runtimeStatus.dailyTargetSeconds,
    runtimeStatus.normalSeconds +
      (runtimeStatus.timeSummary?.today.manual_approved_seconds ?? 0),
  );
  const updateLabel =
    runtimeStatus.updateStatus === "installing"
      ? `Installing update ${runtimeStatus.updateVersion ?? ""}`.trim()
      : runtimeStatus.updateStatus === "ready"
        ? `Update ${runtimeStatus.updateVersion ?? ""} ready to install`.trim()
        : runtimeStatus.updateStatus === "downloading"
          ? `Downloading update: ${Math.round(runtimeStatus.updatePercent ?? 0)}%`
          : runtimeStatus.updateStatus === "checking"
            ? "Checking for updates..."
            : runtimeStatus.updateStatus === "error"
              ? "Update check failed"
              : `Version: ${runtimeStatus.agentVersion}`;
  const menu = Menu.buildFromTemplate([
    { label: "Khaliduo — Kent Consultancy", enabled: false },
    {
      label: !runtimeStatus.enrolled
        ? "Enrollment Required"
        : trackingActive
          ? "Tracking Active"
          : "Tracking Paused",
      enabled: false,
    },
    {
      label: `Normal Today: ${formatDuration(normalTodaySeconds)}`,
      enabled: false,
    },
    { label: `Status: ${runtimeStatus.trackingStatus}`, enabled: false },
    { label: `Connection: ${runtimeStatus.connectionStatus}`, enabled: false },
    {
      label: `Last Sync: ${runtimeStatus.lastSuccessfulSyncAt ?? "Never"}`,
      enabled: false,
    },
    { type: "separator" },
    {
      label: runtimeStatus.screenshotCaptureActive
        ? "Screenshots: Active"
        : "Screenshots: Waiting for next capture",
      enabled: false,
    },
    { type: "separator" },
    { label: "Open Khaliduo", click: () => showMainWindow() },
    runtimeStatus.enrolled
      ? trackingActive
        ? {
            label: "Pause",
            click: () => void pauseTracking({ source: "tray", reason: "Paused from system tray" }),
          }
        : { label: "Resume Tracking", click: () => void resumeTracking() }
      : { label: "Open to Enroll", click: () => showMainWindow() },
    {
      label: "Sync Now",
      enabled: runtimeStatus.enrolled && !trackingPausedByUser,
      click: () => void syncNow(),
    },
    runtimeStatus.enrolled
      ? {
          label: "Sign Out This Device",
          click: () => void logoutDevice(),
        }
      : { label: "Device Not Signed In", enabled: false },
    { type: "separator" },
    { label: updateLabel, enabled: false },
    runtimeStatus.updateStatus === "ready"
      ? {
          label: "Restart & Install Update",
          click: () => void installDownloadedUpdate(),
        }
      : {
          label: "Check for Updates",
          enabled:
            !isUpdateCheckRunning &&
            !["available", "downloading", "installing"].includes(
              runtimeStatus.updateStatus,
            ),
          click: () => void checkForUpdates(true),
        },
    { type: "separator" },
    { label: "Quit Khaliduo", click: () => app.quit() },
  ]);
  tray.setToolTip(
    !runtimeStatus.enrolled
      ? "Khaliduo — enrollment required"
      : trackingActive
        ? "Khaliduo — tracking active"
        : "Khaliduo — tracking paused",
  );
  tray.setContextMenu(menu);
}

function getTrackingPreferencesPath() {
  return path.join(app.getPath("userData"), "tracking-preferences.json");
}

function loadTrackingPreferences(resumeForWindowsStartup = false) {
  try {
    const preferences = JSON.parse(
      fs.readFileSync(getTrackingPreferencesPath(), "utf-8"),
    ) as {
      paused_by_user?: boolean;
      unpaid_pause_active?: boolean;
      request_policy?: RequestPolicy | null;
    };
    trackingPausedByUser =
      !resumeForWindowsStartup && preferences.paused_by_user === true;
    unpaidPauseActive =
      !resumeForWindowsStartup && preferences.unpaid_pause_active === true;
    runtimeStatus.requestPolicy = preferences.request_policy ?? null;
  } catch {
    trackingPausedByUser = false;
    unpaidPauseActive = false;
  }
  runtimeStatus.trackingPaused = trackingPausedByUser || unpaidPauseActive;
  if (resumeForWindowsStartup) {
    saveTrackingPreferences();
  }
  if ((trackingPausedByUser || unpaidPauseActive) && runtimeStatus.enrolled) {
    runtimeStatus.trackingStatus = "paused";
  }
}

function loadLaunchTrackingPreferences(options: {
  launchedByWindowsStartup: boolean;
  launchedForCrashRecovery: boolean;
}): boolean {
  // Only a Windows-login (autostart) launch resets a saved Pause/Stop so the
  // employee begins the day tracking. A crash-recovery relaunch must load the
  // saved intent verbatim — passing crash recovery here would wipe an explicit
  // Stop/Pause and let the watchdog silently resume work the employee had ended.
  loadTrackingPreferences(options.launchedByWindowsStartup);
  if (!options.launchedForCrashRecovery) {
    return true;
  }
  return crashRecoveryShouldContinue({
    enrolled: runtimeStatus.enrolled,
    hasDeviceId: Boolean(runtimeStatus.deviceId),
    trackingStoppedByUser: trackingPausedByUser,
  });
}

function saveTrackingPreferences() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(
    getTrackingPreferencesPath(),
    JSON.stringify(
      {
        paused_by_user: trackingPausedByUser,
        unpaid_pause_active: unpaidPauseActive,
        request_policy: runtimeStatus.requestPolicy,
      },
      null,
      2,
    ),
    "utf-8",
  );
}

function getScreenshotSchedulePath() {
  return path.join(app.getPath("userData"), "screenshot-schedule.json");
}

function saveScreenshotSchedule(nextAt: number | null) {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(
    getScreenshotSchedulePath(),
    JSON.stringify(
      {
        mode: "random",
        interval_minutes: trackingConfig.screenshot_interval_minutes,
        captures_per_interval: trackingConfig.screenshots_per_interval,
        window_ends_at: screenshotWindowEndsAt
          ? new Date(screenshotWindowEndsAt).toISOString()
          : null,
        captures_remaining: screenshotQueue.length + (nextAt ? 1 : 0),
      },
      null,
      2,
    ),
    "utf-8",
  );
}

function currentTimezone() {
  return (
    runtimeStatus.requestPolicy?.timezone ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "UTC"
  );
}

function localDateKey(at = trackingNowDate()) {
  const timezone = currentTimezone();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function inputProbeExecutablePath() {
  return app.isPackaged
    ? path.join(
        process.resourcesPath,
        "input-integrity",
        "KhaliduoInputProbe.exe",
      )
    : path.join(app.getAppPath(), "native-bin", "KhaliduoInputProbe.exe");
}

function startInputIntegrityMonitoring() {
  // UI tests provide their own OS-idle source. A native hook from the developer's
  // keyboard would otherwise override it. Packaged apps always keep the probe.
  if (process.env.KHALIDUO_E2E_DISABLE_INPUT_PROBE === "1" &&
      process.env.KHALIDUO_E2E_USER_DATA_DIR && !app.isPackaged) return;
  if (process.platform !== "win32" || inputIntegrityMonitor.running) {
    return;
  }
  const now = trackingElapsedMs();
  if (now - lastInputProbeStartAttemptAt < 30_000) {
    return;
  }
  lastInputProbeStartAttemptAt = now;
  const executablePath = inputProbeExecutablePath();
  if (!fs.existsSync(executablePath)) {
    inputIntegrityMonitor.initializeIdleClock(powerMonitor.getSystemIdleTime());
    if (!inputProbeMissingWasLogged) {
      inputProbeMissingWasLogged = true;
      log.warn("Input-integrity probe is unavailable", { executablePath });
    }
    return;
  }
  if (
    !inputIntegrityMonitor.start(
      executablePath,
      powerMonitor.getSystemIdleTime(),
    )
  ) {
    log.warn("Input-integrity probe could not be started");
  }
}

function observedIdleSeconds(
  systemIdleSeconds = powerMonitor.getSystemIdleTime(),
) {
  restartBlindInputProbe(systemIdleSeconds);
  startInputIntegrityMonitoring();
  return inputIntegrityMonitor.idleSeconds(systemIdleSeconds);
}

/**
 * A probe whose Windows hooks were dropped keeps reporting zero events, which
 * read as endless idle and re-opened the idle popup after every "Continue
 * working" until Khaliduo was restarted. Restart it the same way here.
 */
function restartBlindInputProbe(systemIdleSeconds: number) {
  if (!inputIntegrityMonitor.needsRestart(systemIdleSeconds)) {
    return;
  }
  const now = trackingElapsedMs();
  if (now - lastInputProbeRestartAt < 60_000) {
    return;
  }
  lastInputProbeRestartAt = now;
  log.warn(
    "Input-integrity probe missed input or stopped reporting; restarting it",
  );
  inputIntegrityMonitor.stop();
  lastInputProbeStartAttemptAt = 0;
}

function inputIntegrityObservation(): InputIntegrityObservation | undefined {
  if (process.platform !== "win32") return undefined;
  startInputIntegrityMonitoring();
  return inputIntegrityMonitor.takeObservation();
}

function hasTrackingSession() {
  return Boolean(currentSessionId || localTrackingSessionId);
}

function heartbeatStatus(
  status: string,
): "active" | "idle" | "locked" | "offline" | "sleeping" {
  return ["idle", "locked", "offline", "sleeping"].includes(status)
    ? (status as "idle" | "locked" | "offline" | "sleeping")
    : "active";
}

function trackingObservationIdentity() {
  const owner = activeSyncOwner();
  const sessionId = currentSessionId ?? localTrackingSessionId;
  return owner && sessionId ? `${enrollmentGeneration}|${syncOwnerKey(owner)}|${sessionId}` : null;
}

function recordObservedIdleTick(elapsedSeconds: number) {
  idleObservationCounter.record(trackingObservationIdentity(), runtimeStatus.trackingStatus,
    elapsedSeconds, screenLocked || systemSleeping || trackingPausedByUser || unpaidPauseActive);
}

function idleObservationSnapshot() {
  return idleObservationCounter.snapshot(trackingObservationIdentity());
}

function checkpointActiveLocalTrackingSession(force = false) {
  if (!localTrackingSessionId) {
    return;
  }
  const now = trackingNowMs();
  if (!force && now - lastLocalTrackingCheckpointAt < 5_000) {
    return;
  }
  lastLocalTrackingCheckpointAt = now;
  checkpointLocalTrackingSession({
    sessionId: localTrackingSessionId,
    status: runtimeStatus.trackingStatus,
    activeSeconds: runtimeStatus.activeSeconds,
    idleSeconds: runtimeStatus.idleSeconds,
    checkpointAt: new Date(now).toISOString(),
  });
}

function closeActiveLocalTrackingSession(
  endedAt = trackingNowDate().toISOString(),
  status = "ended",
) {
  const sessionId = localTrackingSessionId;
  if (!sessionId) {
    return;
  }
  checkpointActiveLocalTrackingSession(true);
  closeLocalTrackingSession({
    sessionId,
    endedAt,
    status,
    activeSeconds: runtimeStatus.activeSeconds,
    idleSeconds: runtimeStatus.idleSeconds,
  });
  localTrackingSessionId = null;
  lastLocalTrackingCheckpointAt = 0;
}

function beginLocalTrackingSession(startedAt = trackingNowDate()) {
  if (
    currentSessionId ||
    localTrackingSessionId ||
    !runtimeStatus.enrolled ||
    !runtimeStatus.deviceId ||
    trackingPausedByUser ||
    unpaidPauseActive ||
    isQuitting
  ) {
    return false;
  }

  const staleOpen = getOpenLocalTrackingSession(runtimeStatus.deviceId);
  if (staleOpen) {
    const restored = restoreOpenLocalTrackingSnapshot(staleOpen, startedAt);
    const checkpointCounterDate = localDateKey(
      new Date(restored.lastCheckpointAt),
    );
    const todayCounterDate = localDateKey(startedAt);
    if (
      shouldRolloverRestoredLocalSession({
        checkpointCounterDate,
        todayCounterDate,
      })
    ) {
      // A previous-day local session has no evidence after its last durable
      // checkpoint. Bound it there before starting today so historical replay
      // can never temporarily own today's live timer.
      closeLocalTrackingSession({
        sessionId: staleOpen.sessionId,
        endedAt: restored.lastCheckpointAt,
        status: "daily_rollover",
        activeSeconds: restored.activeSeconds,
        idleSeconds: restored.idleSeconds,
      });
      log.info("Previous-day local session bounded at its checkpoint", {
        localSessionId: staleOpen.sessionId,
        startedAt: restored.startedAt,
        endedAt: restored.lastCheckpointAt,
      });
    } else {
      localTrackingSessionId = staleOpen.sessionId;
      lastLocalTrackingCheckpointAt = startedAt.getTime();
      activeCounterDate = checkpointCounterDate;
      runtimeStatus.sessionStartedAt = restored.startedAt;
      runtimeStatus.activeSeconds = restored.activeSeconds;
      runtimeStatus.idleSeconds = restored.idleSeconds;
      runtimeStatus.eligibleIdleSeconds = restored.idleSeconds;
      runtimeStatus.workedTodaySeconds = Math.max(
        runtimeStatus.workedTodaySeconds,
        workedTodayBaseSeconds + restored.activeSeconds,
      );
      runtimeStatus.trackingStatus = restored.status;
      runtimeStatus.trackingPaused = false;
      lastDurationTickAt = trackingElapsedMs();
      startTimers();
      startScreenshotMonitoring();
      notifyRendererStatus();
      rebuildTrayMenu();
      log.info("Open local tracking session resumed after app restart", {
        localSessionId: staleOpen.sessionId,
        startedAt: restored.startedAt,
        lastCheckpointAt: restored.lastCheckpointAt,
      });
      return true;
    }
  }

  const preservedWorkedToday = runtimeStatus.workedTodaySeconds;
  const localSessionId = randomUUID();
  const startedAtIso = startedAt.toISOString();
  createLocalTrackingSession({
    sessionId: localSessionId,
    deviceId: runtimeStatus.deviceId,
    startedAt: startedAtIso,
    status: "active",
  });
  localTrackingSessionId = localSessionId;
  lastLocalTrackingCheckpointAt = startedAt.getTime();
  activeCounterDate = localDateKey(startedAt);
  workedTodayBaseSeconds = Math.max(
    workedTodayBaseSeconds,
    preservedWorkedToday,
  );
  runtimeStatus.sessionStartedAt = startedAtIso;
  runtimeStatus.activeSeconds = 0;
  runtimeStatus.idleSeconds = 0;
  runtimeStatus.eligibleIdleSeconds = 0;
  runtimeStatus.trackingStatus = "active";
  runtimeStatus.trackingPaused = false;
  lastDurationTickAt = trackingElapsedMs();
  startTimers();
  startScreenshotMonitoring();
  notifyRendererStatus();
  rebuildTrayMenu();
  log.info("Local tracking session started before API recovery", {
    localSessionId,
    startedAt: startedAtIso,
  });
  return true;
}

async function replayLocalTrackingEvents(
  localSession: LocalTrackingSession,
  serverSessionId: string,
  serverIdleSeconds: number,
  deliveredIds = new Set<string>(),
) {
  while (true) {
    const pending = getLocalTrackingEvents(localSession.sessionId).filter(
      (event) => !deliveredIds.has(event.id),
    );
    if (pending.length === 0) {
      return deliveredIds;
    }
    for (const event of pending) {
      const payload = offsetRecoveredEventPayload(
        JSON.parse(event.payloadJson) as Record<string, unknown>,
        serverIdleSeconds,
      );
      await sendActivityEvent({
        sessionId: serverSessionId,
        eventId: event.id,
        eventType: event.eventType,
        eventTimestamp: event.eventTimestamp,
        payload,
      });
      deliveredIds.add(event.id);
    }
  }
}

async function promotePendingLocalTrackingSessions(
  options: { hasOpenServerSession?: boolean; activeLocalOnly?: boolean } = {},
) {
  if (
    !runtimeStatus.enrolled ||
    !runtimeStatus.deviceId ||
    isPromotingLocalTrackingSessions
  ) {
    return false;
  }
  checkpointActiveLocalTrackingSession(true);
  const allPendingSessions = getPendingLocalTrackingSessions(
    runtimeStatus.deviceId,
  );
  if (allPendingSessions.length === 0) {
    return false;
  }
  const promotableIds = new Set(
    promotableLocalSessionIds({
      pendingSessions: allPendingSessions,
      activeLocalSessionId: localTrackingSessionId,
      hasOpenServerSession:
        options.activeLocalOnly || (options.hasOpenServerSession ?? Boolean(currentSessionId)),
    }),
  );
  const pendingSessions = allPendingSessions.filter((session) =>
    promotableIds.has(session.sessionId),
  );
  if (pendingSessions.length === 0) {
    log.info(
      "Deferred closed local-session recovery while a server session is running",
      { count: allPendingSessions.length },
    );
    return false;
  }

  isPromotingLocalTrackingSessions = true;
  try {
    for (const pendingSession of pendingSessions) {
      const started = await startSession({
        startedAt: pendingSession.startedAt,
        offlineRecovery: true,
        offlineRecoveryId: pendingSession.sessionId,
      });
      const serverSessionId = started.session.id;
      if (pendingSession.endedAt && started.session.ended_at) {
        markLocalTrackingSessionSynced(
          pendingSession.sessionId,
          undefined,
          serverSessionId,
        );
        continue;
      }
      // Idempotency: capture the server session's counters the FIRST time this
      // local session is promoted and reuse that durable baseline on every
      // retry. Re-reading the live server counters (which already include a
      // previous attempt's heartbeat) and adding the full local record again was
      // what doubled recovered work. The backend heartbeat is monotonic/absolute,
      // so submitting `baseline + local` repeatedly converges to one total, while
      // genuine pre-existing *server* work in the baseline is still preserved
      // additively. If the baseline was persisted before but a later step failed,
      // getRecoveryBaseline returns it; otherwise we capture and persist it now,
      // before any heartbeat runs.
      let serverCounters = getRecoveryBaseline(pendingSession.sessionId);
      if (!serverCounters) {
        serverCounters = {
          activeSeconds: started.session.active_seconds,
          idleSeconds: started.session.idle_seconds,
        };
        setRecoveryBaseline(pendingSession.sessionId, serverCounters);
      }
      const deliveredLocalEventIds = await replayLocalTrackingEvents(
        pendingSession,
        serverSessionId,
        serverCounters.idleSeconds,
      );
      let latestPendingSession =
        getPendingLocalTrackingSession(pendingSession.sessionId) ??
        pendingSession;
      let ownsLiveRuntime = canAdoptPromotedLocalSession({
        promotedSessionId: pendingSession.sessionId,
        activeLocalSessionId: localTrackingSessionId,
      });
      if (!ownsLiveRuntime && !latestPendingSession.endedAt) {
        // The active local ID changed while network replay was in flight (most
        // commonly at midnight). Bound the detached session at its own last
        // checkpoint; never let it clear or borrow counters from the new day.
        closeLocalTrackingSession({
          sessionId: latestPendingSession.sessionId,
          endedAt: latestPendingSession.lastCheckpointAt,
          status: "daily_rollover",
          activeSeconds: latestPendingSession.activeSeconds,
          idleSeconds: latestPendingSession.idleSeconds,
        });
        latestPendingSession = {
          ...latestPendingSession,
          endedAt: latestPendingSession.lastCheckpointAt,
          status: "daily_rollover",
        };
      }
      const recovered = mergeRecoveredCounters(serverCounters, {
        activeSeconds: ownsLiveRuntime
          ? runtimeStatus.activeSeconds
          : latestPendingSession.activeSeconds,
        idleSeconds: ownsLiveRuntime
          ? runtimeStatus.idleSeconds
          : latestPendingSession.idleSeconds,
      });
      const heartbeatAt =
        latestPendingSession.endedAt ??
        latestPendingSession.lastCheckpointAt ??
        trackingNowDate().toISOString();
      const heartbeat = await sendHeartbeat({
        sessionId: serverSessionId,
        eventId: randomUUID(),
        status: heartbeatStatus(latestPendingSession.status),
        activeSeconds: recovered.activeSeconds,
        idleSeconds: recovered.idleSeconds,
        counterDate: localDateKey(new Date(heartbeatAt)),
        agentVersion: runtimeStatus.agentVersion,
        timestamp: heartbeatAt,
      });

      if (latestPendingSession.endedAt) {
        if (
          !recoveryResponseCredited(
            heartbeat as { restarted?: boolean; ignored?: boolean },
          )
        ) {
          // The server rolled this historical session over or ignored the
          // evidence, so the counters were NOT credited to it. Do not end or
          // retire the local row — leave it for a later pass rather than marking
          // unverified work as synchronized (which is how midnight work was
          // silently lost).
          log.warn(
            "Historical recovery was not credited to its session; will retry",
            {
              localSessionId: pendingSession.sessionId,
              heartbeatAt,
            },
          );
          continue;
        }
        await endSession({
          sessionId: serverSessionId,
          activeSeconds: recovered.activeSeconds,
          idleSeconds: recovered.idleSeconds,
          reason: "Recovered from offline device storage",
          // The heartbeat above stayed inside the previous day; the END is bounded
          // to the day boundary so a midnight-rollover session credits its final
          // whole second instead of losing it to the integer wall-clock cap.
          endedAt: recoveryEndTimestampIso(
            latestPendingSession.endedAt,
            currentTimezone(),
          ),
          eventId: randomUUID(),
        });
        markLocalTrackingSessionSynced(pendingSession.sessionId, undefined, serverSessionId);
        continue;
      }

      // A lock/idle transition may have been recorded locally while the
      // recovery heartbeat was in flight. Replay once more before atomically
      // switching this live session from local storage to the server ID.
      await replayLocalTrackingEvents(
        pendingSession,
        serverSessionId,
        serverCounters.idleSeconds,
        deliveredLocalEventIds,
      );
      ownsLiveRuntime = canAdoptPromotedLocalSession({
        promotedSessionId: pendingSession.sessionId,
        activeLocalSessionId: localTrackingSessionId,
      });
      if (!ownsLiveRuntime) {
        latestPendingSession =
          getPendingLocalTrackingSession(pendingSession.sessionId) ??
          latestPendingSession;
        const detachedEndAt =
          latestPendingSession.endedAt ?? latestPendingSession.lastCheckpointAt;
        if (!latestPendingSession.endedAt) {
          closeLocalTrackingSession({
            sessionId: latestPendingSession.sessionId,
            endedAt: detachedEndAt,
            status: "daily_rollover",
            activeSeconds: latestPendingSession.activeSeconds,
            idleSeconds: latestPendingSession.idleSeconds,
          });
        }
        const detachedCounters = mergeRecoveredCounters(serverCounters, {
          activeSeconds: latestPendingSession.activeSeconds,
          idleSeconds: latestPendingSession.idleSeconds,
        });
        await sendHeartbeat({
          sessionId: serverSessionId,
          eventId: randomUUID(),
          status: heartbeatStatus(latestPendingSession.status),
          activeSeconds: detachedCounters.activeSeconds,
          idleSeconds: detachedCounters.idleSeconds,
          counterDate: localDateKey(new Date(detachedEndAt)),
          agentVersion: runtimeStatus.agentVersion,
          timestamp: detachedEndAt,
        });
        await endSession({
          sessionId: serverSessionId,
          activeSeconds: detachedCounters.activeSeconds,
          idleSeconds: detachedCounters.idleSeconds,
          reason: "Recovered from offline device storage",
          // The heartbeat above kept detachedEndAt inside its day; the END is
          // bounded to the day boundary so a midnight rollover credits its final
          // whole second (no-op for a mid-day checkpoint bound).
          endedAt: recoveryEndTimestampIso(detachedEndAt, currentTimezone()),
          eventId: randomUUID(),
        });
        markLocalTrackingSessionSynced(pendingSession.sessionId, undefined, serverSessionId);
        continue;
      }
      const latestLocalActiveSeconds = runtimeStatus.activeSeconds;
      const latestLocalIdleSeconds = runtimeStatus.idleSeconds;
      const latestStatus = runtimeStatus.trackingStatus;
      const latestRecovered = mergeRecoveredCounters(serverCounters, {
        activeSeconds: latestLocalActiveSeconds,
        idleSeconds: latestLocalIdleSeconds,
      });
      const finalHeartbeat =
        latestRecovered.activeSeconds !== recovered.activeSeconds ||
        latestRecovered.idleSeconds !== recovered.idleSeconds ||
        latestStatus !== latestPendingSession.status
          ? await sendHeartbeat({
              sessionId: serverSessionId,
              eventId: randomUUID(),
              status: heartbeatStatus(latestStatus),
              activeSeconds: latestRecovered.activeSeconds,
              idleSeconds: latestRecovered.idleSeconds,
              counterDate: localDateKey(),
              agentVersion: runtimeStatus.agentVersion,
            })
          : heartbeat;
      if (localTrackingSessionId !== pendingSession.sessionId) {
        // The final heartbeat crossed a rollover. Leave the newer local ID
        // untouched; the next promotion pass will safely finish this row.
        continue;
      }
      localTrackingSessionId = null;
      lastLocalTrackingCheckpointAt = 0;
      syncRuntimeFromSession(finalHeartbeat.session);
      runtimeStatus.activeSeconds = Math.max(
        runtimeStatus.activeSeconds,
        latestRecovered.activeSeconds,
      );
      runtimeStatus.idleSeconds = Math.max(
        runtimeStatus.idleSeconds,
        latestRecovered.idleSeconds,
      );
      runtimeStatus.eligibleIdleSeconds = Math.max(
        runtimeStatus.eligibleIdleSeconds,
        latestRecovered.idleSeconds,
      );
      runtimeStatus.trackingStatus = latestStatus;
      runtimeStatus.workedTodaySeconds =
        workedTodayBaseSeconds + runtimeStatus.activeSeconds;
      markLocalTrackingSessionSynced(pendingSession.sessionId, undefined, serverSessionId);
    }
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    log.info("Local tracking sessions synchronized with the API", {
      count: pendingSessions.length,
    });
    return true;
  } finally {
    isPromotingLocalTrackingSessions = false;
  }
}

function resetDailyRuntimeCounters(nextCounterDate: string, _now = trackingNowDate()) {
  activeCounterDate = nextCounterDate;
  workedTodayBaseSeconds = 0;
  runtimeStatus.activeSeconds = 0;
  runtimeStatus.idleSeconds = 0;
  runtimeStatus.eligibleIdleSeconds = 0;
  runtimeStatus.normalSeconds = 0;
  runtimeStatus.extraSeconds = 0;
  runtimeStatus.workedTodaySeconds = 0;
  runtimeStatus.dailyTargetProgressPercent = 0;
  runtimeStatus.activityPercent = 0;
  runtimeStatus.timeSummary = null;
  runtimeStatus.todayTimeline = null;
  runtimeStatus.idleRequestPeriods = [];
  runtimeStatus.breakBank = null;
  runtimeStatus.flexibleDay = null;
  runtimeStatus.attendanceWeek = null;
  runtimeStatus.locallyEndedIdleAt = null;
  clearIdleReturnVerification();
  lastHandledIdleReturnInputAt = trackingElapsedMs();
  idleSecondsBeforeCurrentIdle = 0;
  eligibleIdleSecondsBeforeCurrentIdle = 0;
  lastDurationTickAt = trackingElapsedMs();
}

function ensureCurrentCounterDate(now = trackingNowDate()) {
  const nextCounterDate = localDateKey(now);
  if (activeCounterDate === null) {
    activeCounterDate = nextCounterDate;
    return;
  }
  if (activeCounterDate === nextCounterDate) {
    return;
  }

  const restartLocalTracking = Boolean(localTrackingSessionId);
  // Close yesterday's local session at the last instant of the PREVIOUS local
  // day, not at this next-day tick. Recovery replays its counters at this
  // timestamp; using a next-day timestamp made the backend roll the session over
  // and discard all of yesterday's offline work. Bounding it to the previous day
  // keeps the work in yesterday's ledger.
  closeActiveLocalTrackingSession(
    endOfPreviousLocalDayIso(now, currentTimezone()),
    "daily_rollover",
  );
  resetDailyRuntimeCounters(nextCounterDate, now);
  if (restartLocalTracking && automaticTrackingIsExpected()) {
    beginLocalTrackingSession(now);
  }
  notifyRendererStatus();
  rebuildTrayMenu();
}

function getPendingScreenshotDirectory() {
  return path.join(app.getPath("userData"), "pending-screenshots");
}

type ScreenshotFileRemoval = "removed" | "refused" | "failed";

function removeOwnedScreenshotFile(filePath: string): ScreenshotFileRemoval {
  // Only ever delete files inside our own pending-screenshot directory. A queue
  // row's persisted path must never be trusted to delete an arbitrary file.
  // Returns an explicit outcome so the caller can decide whether the owning row
  // is safe to retire: only when the owned file is gone.
  if (!filePath) return "removed";
  const directory = getPendingScreenshotDirectory();
  const resolved = path.resolve(filePath);
  const relative = path.relative(directory, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    log.warn("Refused to delete a screenshot file outside the owned directory", {
      filePath,
    });
    // The path is not one of our files, so retiring the row orphans nothing of
    // ours; treat it as safe to retire rather than looping on it forever.
    return "refused";
  }
  try {
    // force:true also succeeds when the file is already absent.
    fs.rmSync(resolved, { force: true });
    if (fs.existsSync(`${resolved}.metadata.json`)) fs.rmSync(`${resolved}.metadata.json`, { force: true });
    return "removed";
  } catch (error) {
    // The owned file is still on disk (e.g. EPERM / in use). Report failure so
    // the caller keeps the row for a later retry instead of orphaning the JPEG.
    log.warn("Could not remove a terminal screenshot file", safeErrorForLog(error));
    return "failed";
  }
}

function cleanupTerminalScreenshotFiles() {
  // Remove owned files for screenshots in a terminal state before their rows are
  // purged, so a permanently-rejected or already-synced image never lingers on
  // disk. Only rows whose owned file was actually removed (or was never ours) are
  // retired; a row whose file could not be deleted is kept so a later pass —
  // including after a restart — retries the deletion instead of orphaning the
  // file with no queue record.
  const removableIds: string[] = [];
  for (const terminal of listTerminalPendingScreenshots()) {
    if (removeOwnedScreenshotFile(terminal.filePath) !== "failed") {
      removableIds.push(terminal.screenshotId);
    }
  }
  purgeTerminalScreenshotRows(removableIds);
  purgeTerminalPendingEvents();
}

function syncRuntimeFromSession(session: WorkSession) {
  if (trackingPausedByUser) {
    return;
  }
  const todayCounterDate = localDateKey();
  const sessionCounterDate = localDateKey(new Date(session.started_at));
  const previousSessionCounterDate = runtimeStatus.sessionStartedAt
    ? localDateKey(new Date(runtimeStatus.sessionStartedAt))
    : null;
  const changedSession = currentSessionId !== session.id;
  if (
    shouldResetDailyCountersForSession({
      activeCounterDate,
      todayCounterDate,
      previousSessionCounterDate,
      nextSessionCounterDate: sessionCounterDate,
      changedSession,
    })
  ) {
    resetDailyRuntimeCounters(todayCounterDate);
  }
  const belongsToToday = isSessionCounterToday({
    sessionCounterDate,
    todayCounterDate,
  });
  // Today's portion of the session. For a session continued from a previous day
  // the server reports a multi-day total, so today's counters are only what we
  // accrued locally since the midnight reset — not the server total, not 0.
  let localActiveSeconds = changedSession ? 0 : runtimeStatus.activeSeconds;
  let localIdleSeconds = changedSession ? 0 : runtimeStatus.idleSeconds;
  if (
    session.ended_at ||
    session.status === "ended" ||
    session.status === "offline"
  ) {
    // A newer session was adopted (resume/start) while this ended snapshot was in
    // flight. Applying its offline status and multi-day counters would clobber the
    // live session's id, status, start time, and counters. Ignore the stale
    // closed-session snapshot entirely — defense in depth for the caller-level
    // ownership check in stopTrackingSession (D3).
    if (currentSessionId !== null && currentSessionId !== session.id) {
      return;
    }
    if (currentSessionId === session.id) {
      currentSessionId = null;
    }
    runtimeStatus.sessionStartedAt = null;
    runtimeStatus.trackingStatus = "offline";
    runtimeStatus.activeSeconds = belongsToToday
      ? session.active_seconds
      : localActiveSeconds;
    runtimeStatus.idleSeconds = belongsToToday
      ? session.idle_seconds
      : localIdleSeconds;
    runtimeStatus.workedTodaySeconds =
      workedTodayBaseSeconds + runtimeStatus.activeSeconds;
    lastDurationTickAt = null;
    return;
  }
  if (changedSession && belongsToToday) {
    // Adopt the owned durable tail before timers/new heartbeats start. A
    // restart must not replace locally recorded work with an older server echo.
    const floor = recoverSessionCounterFloor(getOwnedHeartbeatSnapshots(session.id), {
      sessionId: session.id, startedAt: session.started_at, nowMs: trackingNowMs(),
      minimumVersion: trackingConfig.counter_trust_min_version,
    });
    if (floor) {
      localActiveSeconds = Math.max(localActiveSeconds, floor.activeSeconds);
      localIdleSeconds = Math.max(localIdleSeconds, floor.idleSeconds);
    }
  }
  const wasIdle = runtimeStatus.trackingStatus === "idle";
  // Task/startup responses can arrive after a local away transition. Only an
  // explicit local return (which sets status before sending) may resume work;
  // a snapshot or device liveness is not evidence that the employee returned.
  const preserveLocalAwayState =
    ["idle", "locked", "sleeping"].includes(runtimeStatus.trackingStatus) &&
    session.status === "active";
  const nextStatus = systemSleeping
    ? "sleeping"
    : screenLocked
      ? "locked"
      : preserveLocalAwayState
        ? runtimeStatus.trackingStatus
        : session.status;
  runtimeStatus.trackingMovedToDevice = null;
  activeCounterDate = todayCounterDate;
  currentSessionId = session.id;
  runtimeStatus.sessionStartedAt = session.started_at;
  runtimeStatus.trackingStatus = nextStatus;
  if (nextStatus === "idle" && (changedSession || !wasIdle)) {
    automaticIdleStartedDuringBreak = isInsideScheduledBreak(trackingNowDate());
    lastObservedSystemIdleSeconds = null;
    lastObservedOperatingSystemIdleSeconds = null;
  } else if (nextStatus !== "idle") {
    automaticIdleStartedDuringBreak = false;
  }
  runtimeStatus.activeSeconds = resolveSessionCounterSeconds({
    belongsToToday,
    serverSeconds: session.active_seconds,
    localSeconds: localActiveSeconds,
  });
  runtimeStatus.idleSeconds = resolveSessionCounterSeconds({
    belongsToToday,
    serverSeconds: session.idle_seconds,
    localSeconds: localIdleSeconds,
  });
  if (changedSession && belongsToToday && runtimeStatus.activeSeconds > session.active_seconds) {
    runtimeStatus.idleSeconds = Math.min(runtimeStatus.idleSeconds,
      Math.max(0, Math.floor((trackingNowMs() - Date.parse(session.started_at)) / 1000) - runtimeStatus.activeSeconds));
  }
  runtimeStatus.workedTodaySeconds =
    workedTodayBaseSeconds + runtimeStatus.activeSeconds;
  if (changedSession) {
    lastDurationTickAt = trackingElapsedMs();
    idleSecondsBeforeCurrentIdle = session.idle_seconds;
  }
  runtimeStatus.sessionTaskId = session.task_id ?? null;
  selectRuntimeTask(session.task_id);
}

function applyWorkdayState(workday?: WorkdayState | null, acceptedActiveSeconds?: number) {
  if (workday) {
    if (
      workday.work_date &&
      activeCounterDate &&
      workday.work_date !== activeCounterDate
    ) {
      return;
    }
    activeCounterDate = workday.work_date ?? activeCounterDate;
    runtimeStatus.dailyTargetSeconds = workday.required_normal_seconds;
    runtimeStatus.normalSeconds = workday.normal_seconds;
    runtimeStatus.extraSeconds = workday.extra_seconds;
    runtimeStatus.overtimeEnabled = workday.overtime_enabled;
    runtimeStatus.extraTimeStatus = workday.extra_time_status;
    const trackedTodaySeconds = workday.normal_seconds + workday.extra_seconds;
    const reconciled = reconcileWorkedToday({
      trackedTodaySeconds,
      activeSeconds: runtimeStatus.activeSeconds,
      previousBaseSeconds: workedTodayBaseSeconds,
      preservePreviousBase: true,
      acceptedActiveSeconds,
    });
    workedTodayBaseSeconds = reconciled.baseSeconds;
    runtimeStatus.workedTodaySeconds = reconciled.workedTodaySeconds;
    runtimeStatus.dailyTargetProgressPercent = Math.min(
      100,
      Math.round(
        (workday.normal_seconds /
          Math.max(1, workday.required_normal_seconds)) *
          100,
      ),
    );
  }
}

function timeToMinuteOfDay(value?: string | null) {
  if (!value) return null;
  const [hour, minute] = value.slice(0, 5).split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return hour * 60 + minute;
}

function waitForInputAfterIdleSessionClose(
  status: "idle" | "locked" | "sleeping",
) {
  clearIdleReturnVerification();
  waitingForInputAfterIdleSessionClose = true;
  runtimeStatus.trackingStatus = status;
  lastObservedOperatingSystemIdleSeconds = powerMonitor.getSystemIdleTime();
  lastObservedSystemIdleSeconds = observedIdleSeconds(
    lastObservedOperatingSystemIdleSeconds,
  );
  notifyRendererStatus();
  rebuildTrayMenu();
}

/**
 * Khaliduo left open overnight: once the local date changes and nothing is
 * running, the first real mouse/keyboard input brings up "Start work tracking?".
 * Yesterday's Stop, "Not working" or unpaid pause no longer blocks that prompt;
 * a Windows-login launch already resets them the same way.
 */
function newWorkdayStartTick() {
  const today = localDateKey();
  if (workdayWatchDate === null) {
    workdayWatchDate = today;
    return;
  }
  if (workdayWatchDate !== today) {
    workdayWatchDate = today;
    newWorkdayStartPending = true;
  }
  if (!newWorkdayStartPending || isQuitting || isSigningOut) {
    return;
  }
  const action = newWorkdayStartAction({
    enrolled: runtimeStatus.enrolled,
    hasTrackingSession: hasTrackingSession(),
    trackingStatus: runtimeStatus.trackingStatus,
  });
  if (action === "wait") {
    return;
  }
  newWorkdayStartPending = false;
  if (action === "already_working") {
    return;
  }
  trackingPausedByUser = false;
  unpaidPauseActive = false;
  freshSessionStartConfirmed = false;
  // An unanswered prompt from yesterday is replaced by a fresh one on input.
  freshSessionStartPromptActive = false;
  runtimeStatus.trackingPaused = false;
  runtimeStatus.paidPauseEndsAt = null;
  runtimeStatus.paidPauseRemainingSeconds = 0;
  clearPaidPauseTimer();
  saveTrackingPreferences();
  waitForInputAfterIdleSessionClose("idle");
  startIdleMonitor();
  log.info("New workday: the first input will ask the employee to start work", {
    workDate: today,
  });
}

function resumeAfterIdleSessionClose() {
  if (!waitingForInputAfterIdleSessionClose) {
    return false;
  }
  waitingForInputAfterIdleSessionClose = false;
  clearIdleReturnVerification();
  lastObservedSystemIdleSeconds = null;
  lastObservedOperatingSystemIdleSeconds = null;
  runtimeStatus.trackingStatus = "starting";
  scheduleAutomaticTrackingRestart(0);
  notifyRendererStatus();
  rebuildTrayMenu();
  return true;
}

function isInsideScheduledBreak(at: Date) {
  const policy = runtimeStatus.requestPolicy;
  if (!policy || policy.approved_leave_today) return false;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: policy.timezone || "UTC",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const weekday =
    (
      { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<
        string,
        number
      >
    )[part("weekday") ?? ""] ?? -1;
  if (!policy.working_days.includes(weekday)) return false;
  const minuteOfDay = Number(part("hour")) * 60 + Number(part("minute"));
  const shiftStart = timeToMinuteOfDay(policy.shift_start);
  const shiftEnd = timeToMinuteOfDay(policy.shift_end);
  if (
    shiftStart === null ||
    shiftEnd === null ||
    minuteOfDay < shiftStart ||
    minuteOfDay >= shiftEnd
  ) {
    return false;
  }
  const approvedEarlyLeave = timeToMinuteOfDay(
    policy.approved_early_leave_from,
  );
  if (approvedEarlyLeave !== null && minuteOfDay >= approvedEarlyLeave) {
    return false;
  }
  return (policy.break_rules ?? []).some((rule) => {
    const start = timeToMinuteOfDay(rule.start_time);
    const end = timeToMinuteOfDay(rule.end_time);
    return (
      start !== null &&
      end !== null &&
      minuteOfDay >= start &&
      minuteOfDay < end
    );
  });
}

// Today's scheduled break windows as absolute times, for the idle counter and
// the "On break" status. Mirrors isInsideScheduledBreak's eligibility rules.
function todaysBreakWindows(nowMs = trackingNowMs()): BreakWindow[] {
  const policy = runtimeStatus.requestPolicy;
  if (!policy || policy.approved_leave_today) return [];
  const now = new Date(nowMs);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: policy.timezone || "UTC",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const weekday =
    (
      { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<
        string,
        number
      >
    )[part("weekday") ?? ""] ?? -1;
  if (!policy.working_days.includes(weekday)) return [];
  const shiftStart = timeToMinuteOfDay(policy.shift_start);
  const shiftEnd = timeToMinuteOfDay(policy.shift_end);
  if (shiftStart === null || shiftEnd === null) return [];
  const approvedEarlyLeave = timeToMinuteOfDay(policy.approved_early_leave_from);
  const secondOfDay =
    Number(part("hour")) * 3600 + Number(part("minute")) * 60 + Number(part("second"));
  const localMidnightMs = nowMs - secondOfDay * 1000 - (nowMs % 1000);
  const windows: BreakWindow[] = [];
  for (const rule of policy.break_rules ?? []) {
    const start = timeToMinuteOfDay(rule.start_time);
    let end = timeToMinuteOfDay(rule.end_time);
    if (start === null || end === null) continue;
    end = Math.min(end, shiftEnd, approvedEarlyLeave ?? Number.POSITIVE_INFINITY);
    const boundedStart = Math.max(start, shiftStart);
    if (end <= boundedStart) continue;
    windows.push({
      name: rule.name,
      startMs: localMidnightMs + boundedStart * 60_000,
      endMs: localMidnightMs + end * 60_000,
    });
  }
  return windows;
}

// A flexible employee's normal time ends once today's work plus the break-bank
// rest already paid reaches their daily hours; after that, work is extra time
// and idle is no longer owed. The server makes the same cut authoritatively.
function flexibleTargetReached() {
  const policy = runtimeStatus.requestPolicy;
  if (policy?.schedule_type !== "flexible") return false;
  const requiredSeconds = (policy.required_daily_minutes ?? 480) * 60;
  const paidRestSeconds = runtimeStatus.flexibleDay?.paid_break_seconds ?? 0;
  return runtimeStatus.normalSeconds + paidRestSeconds >= requiredSeconds;
}

function scheduledIdleIsCountable(at: Date) {
  const policy = runtimeStatus.requestPolicy;
  if (!policy) return true;
  if (policy.approved_leave_today) return false;
  if (flexibleTargetReached()) return false;
  if (
    runtimeStatus.paidPauseEndsAt &&
    new Date(runtimeStatus.paidPauseEndsAt).getTime() > at.getTime()
  ) {
    return false;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: policy.timezone || "UTC",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const weekday =
    (
      { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<
        string,
        number
      >
    )[part("weekday") ?? ""] ?? -1;
  if (!policy.working_days.includes(weekday)) return false;
  const minuteOfDay = Number(part("hour")) * 60 + Number(part("minute"));
  const shiftStart = timeToMinuteOfDay(policy.shift_start);
  const shiftEnd = timeToMinuteOfDay(policy.shift_end);
  if (
    shiftStart === null ||
    shiftEnd === null ||
    minuteOfDay < shiftStart ||
    minuteOfDay >= shiftEnd
  ) {
    return false;
  }
  const approvedEarlyLeave = timeToMinuteOfDay(
    policy.approved_early_leave_from,
  );
  if (approvedEarlyLeave !== null && minuteOfDay >= approvedEarlyLeave) {
    return false;
  }
  return !(policy.break_rules ?? []).some((rule) => {
    if (!rule.paid) return false;
    const start = timeToMinuteOfDay(rule.start_time);
    const end = timeToMinuteOfDay(rule.end_time);
    return (
      start !== null &&
      end !== null &&
      minuteOfDay >= start &&
      minuteOfDay < end
    );
  });
}

function activeTimeBucket(at: Date): "normal" | "extra" {
  const policy = runtimeStatus.requestPolicy;
  if (!policy) return "normal";
  if (policy.approved_leave_today) return "extra";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: policy.timezone || "UTC",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const weekday =
    (
      { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 } as Record<
        string,
        number
      >
    )[part("weekday") ?? ""] ?? -1;
  const shiftStart = timeToMinuteOfDay(policy.shift_start);
  const shiftEnd = timeToMinuteOfDay(policy.shift_end);
  if (
    !policy.working_days.includes(weekday) ||
    shiftStart === null ||
    shiftEnd === null ||
    shiftEnd <= shiftStart
  ) {
    return "extra";
  }
  const minuteOfDay = Number(part("hour")) * 60 + Number(part("minute"));
  const approvedEarlyLeave = timeToMinuteOfDay(
    policy.approved_early_leave_from,
  );
  return minuteOfDay >= shiftStart &&
    minuteOfDay < shiftEnd &&
    (approvedEarlyLeave === null || minuteOfDay < approvedEarlyLeave) &&
    !flexibleTargetReached()
    ? "normal"
    : "extra";
}

function recalculateWorkedTime(options?: { finalCheckpoint?: boolean }) {
  // A teardown (Stop/sign-out/Quit) banks the interval that elapsed BEFORE the
  // user requested it exactly once, at the synchronous intent boundary, then
  // freezes further accrual. That single call passes finalCheckpoint so it is
  // not swallowed by the sign-out/quit guard the periodic tick relies on (G3).
  const finalCheckpoint = options?.finalCheckpoint === true;
  ensureCurrentCounterDate();
  if (
    !hasTrackingSession() ||
    !runtimeStatus.sessionStartedAt ||
    !runtimeStatus.enrolled ||
    // Physical absence wins even if a delayed response/timer left work status
    // active. Lock/suspend handlers checkpoint BEFORE setting these flags.
    screenLocked ||
    systemSleeping ||
    // A sign-out or quit in progress must never bank time via the periodic tick,
    // independent of the pause flags — a raced Resume could clear those flags
    // while teardown drains, so this defensive check does not rely on them (F3).
    // The one exception is the final checkpoint above, which banks the pre-intent
    // second once before the freeze takes hold.
    (!finalCheckpoint && (isSigningOut || isQuitting)) ||
    // Defensive accrual guard: never credit active/idle time while the employee
    // has explicitly stopped (trackingPausedByUser) OR paused (unpaidPauseActive).
    // A physical unlock/resume can flip status to "active" while a pause is still
    // in effect; this guard is independent of that transition so a single missed
    // transition cannot bank paid time for a paused employee.
    !shouldAccrueTrackedTime({
      trackingStoppedByUser: trackingPausedByUser,
      manualPauseActive: unpaidPauseActive,
    })
  ) {
    lastDurationTickAt = null;
    return;
  }

  const now = trackingNowMs();
  const elapsedNow = trackingElapsedMs();
  if (lastDurationTickAt === null) {
    lastDurationTickAt = elapsedNow;
    return;
  }

  // Discard oversized deltas: a gap far larger than the tick interval means the
  // process was frozen (sleep/hibernate/stall), not that the user worked. This
  // makes correctness independent of whether powerMonitor "suspend"/"resume"
  // fire — hibernate often does not deliver "resume", which previously let the
  // whole frozen span be banked as active time.
  const { elapsedSeconds, nextTickMs } = trackingTick(lastDurationTickAt, elapsedNow);
  lastDurationTickAt = nextTickMs;
  if (elapsedSeconds === 0) {
    return;
  }
  recordObservedIdleTick(elapsedSeconds);

  if (runtimeStatus.paidPauseEndsAt) {
    runtimeStatus.paidPauseRemainingSeconds = Math.max(
      0,
      Math.ceil(
        (new Date(runtimeStatus.paidPauseEndsAt).getTime() - now) / 1000,
      ),
    );
  }

  if (runtimeStatus.trackingStatus === "idle") {
    if (scheduledIdleIsCountable(new Date(now))) {
      runtimeStatus.idleSeconds += elapsedSeconds;
      runtimeStatus.eligibleIdleSeconds += elapsedSeconds;
    }
  } else if (
    runtimeStatus.trackingStatus === "active" ||
    runtimeStatus.trackingStatus === "starting"
  ) {
    runtimeStatus.activeSeconds += elapsedSeconds;
    if (activeTimeBucket(new Date(now)) === "normal") {
      runtimeStatus.normalSeconds += elapsedSeconds;
    } else {
      runtimeStatus.extraSeconds += elapsedSeconds;
      runtimeStatus.extraTimeStatus = runtimeStatus.overtimeEnabled
        ? "pending_overtime"
        : "recorded_not_counted";
    }
  }
  runtimeStatus.workedTodaySeconds =
    workedTodayBaseSeconds + runtimeStatus.activeSeconds;
  runtimeStatus.dailyTargetProgressPercent = Math.min(
    100,
    Math.round(
      (runtimeStatus.normalSeconds /
        Math.max(1, runtimeStatus.dailyTargetSeconds)) *
        100,
    ),
  );
  checkpointActiveLocalTrackingSession();
  rebuildTrayMenu();
}

async function refreshWorkedTodayTotalOnce() {
  if (!runtimeStatus.enrolled) {
    workedTodayBaseSeconds = 0;
    runtimeStatus.workedTodaySeconds = 0;
    return;
  }
  const requestGeneration = enrollmentGeneration;
  const requestSessionKey = currentSessionId || localTrackingSessionId;
  try {
    const previousTimelineDate = runtimeStatus.todayTimeline?.date ?? null;
    const summary = await getAgentSummary();
    // Discard a summary that arrives after logout / re-enrollment; applying its
    // employee name, avatar, timeline and counters would restore signed-out or
    // cross-identity personal data (D4).
    if (enrollmentGeneration !== requestGeneration || !runtimeStatus.enrolled) {
      return;
    }
    if ((currentSessionId || localTrackingSessionId) !== requestSessionKey ||
        summary.today_timeline.date !== localDateKey()) return;
    runtimeStatus.employeeName = summary.employee.name;
    runtimeStatus.employeeAvatarUrl = summary.employee.avatar_url;
    runtimeStatus.timeSummary = {
      today: summary.today,
      week: summary.week,
      month: summary.month,
    };
    runtimeStatus.eligibleIdleSeconds =
      summary.today.eligible_idle_seconds ?? summary.today.idle_seconds;
    runtimeStatus.dailyTargetSeconds =
      summary.daily_target_seconds ?? 8 * 60 * 60;
    runtimeStatus.dailyTargetProgressPercent =
      summary.daily_target_progress_percent ?? 0;
    runtimeStatus.activityPercent = summary.activity_percent ?? 0;
    runtimeStatus.todayTimeline = summary.today_timeline;
    runtimeStatus.idleRequestPeriods = summary.idle_request_periods ?? [];
    runtimeStatus.breakBank = summary.break_bank ?? null;
    runtimeStatus.flexibleDay = summary.flexible_day ?? null;
    runtimeStatus.attendanceWeek = summary.attendance_week ?? null;
    if (
      !summary.today_timeline.intervals.some(
        (interval) => interval.type === "idle" && interval.is_current,
      )
    ) {
      runtimeStatus.locallyEndedIdleAt = null;
    }
    const trackedTodaySeconds = Math.max(
      summary.today.tracked_active_seconds,
      summary.today_timeline?.worked_seconds ?? 0,
    );
    const acceptedActiveSeconds = currentSessionId
      ? summary.session_counters?.[currentSessionId]
      : localTrackingSessionId ? undefined : runtimeStatus.activeSeconds;
    const reconciled = reconcileWorkedToday({
      trackedTodaySeconds,
      activeSeconds: runtimeStatus.activeSeconds,
      previousBaseSeconds: workedTodayBaseSeconds,
      preservePreviousBase:
        previousTimelineDate === summary.today_timeline?.date,
      acceptedActiveSeconds,
    });
    workedTodayBaseSeconds = reconciled.baseSeconds;
    runtimeStatus.workedTodaySeconds = reconciled.workedTodaySeconds;
  } catch (error) {
    log.warn("Failed to refresh today's worked time", safeErrorForLog(error));
  }
}

const refreshWorkedTodayTotal = createCoalescedRefresh(
  refreshWorkedTodayTotalOnce,
);

function showIdleLossAlert(lostSeconds: number, eligibleLostSeconds: number) {
  if (lostSeconds <= 0) {
    return;
  }

  runtimeStatus.lastIdleAlert = {
    id: randomUUID(),
    kind: "idle_return",
    lostSeconds,
    eligibleLostSeconds,
    outsideScheduledShift: eligibleLostSeconds <= 0,
    endedAt: trackingNowDate().toISOString(),
  };
  presentIdleAlert();
}

function showFreshSessionStartConfirmation(outsideScheduledShift: boolean) {
  if (freshSessionStartPromptActive || trackingPausedByUser || isQuitting) {
    return;
  }
  freshSessionStartPromptActive = true;
  runtimeStatus.trackingPaused = true;
  runtimeStatus.trackingStatus = "paused";
  runtimeStatus.lastIdleAlert = {
    id: randomUUID(),
    kind: "tracking_start",
    lostSeconds: 0,
    eligibleLostSeconds: 0,
    outsideScheduledShift,
    endedAt: trackingNowDate().toISOString(),
  };
  presentIdleAlert();
  notifyRendererStatus();
  rebuildTrayMenu();
}

async function confirmFreshSessionStart() {
  if (!runtimeStatus.enrolled) {
    return {
      success: false,
      message: "Enroll this device before starting tracking.",
    };
  }
  const outsideScheduledShift = activeTimeBucket(trackingNowDate()) === "extra";
  inputIntegrityMonitor.confirmPresence();
  freshSessionStartPromptActive = false;
  freshSessionStartConfirmed = true;
  trackingPausedByUser = false;
  runtimeStatus.lastIdleAlert = null;
  runtimeStatus.trackingPaused = false;
  runtimeStatus.trackingStatus = "starting";
  saveTrackingPreferences();
  // The employee explicitly confirmed that work is starting, so local-first
  // tracking is safe even if the API is temporarily unavailable.
  beginLocalTrackingSession();
  await startTrackingAutomatically();
  notifyRendererStatus();
  rebuildTrayMenu();
  return {
    success: hasTrackingSession(),
    message: hasTrackingSession()
      ? outsideScheduledShift
        ? "Extra-time tracking started."
        : "Work tracking started."
      : "Tracking could not start. Check the connection and try again.",
  };
}

function declineFreshSessionStart() {
  freshSessionStartPromptActive = false;
  freshSessionStartConfirmed = false;
  trackingPausedByUser = true;
  runtimeStatus.lastIdleAlert = null;
  runtimeStatus.trackingPaused = true;
  runtimeStatus.trackingStatus = "paused";
  runtimeStatus.sessionStartedAt = null;
  saveTrackingPreferences();
  notifyRendererStatus();
  rebuildTrayMenu();
  return { success: true, message: "Work tracking was not started." };
}

async function refreshTimeAdjustmentRequests() {
  if (!runtimeStatus.enrolled) {
    runtimeStatus.timeAdjustmentRequests = [];
    return;
  }
  if (isRefreshingTimeAdjustments) {
    return;
  }
  isRefreshingTimeAdjustments = true;
  const requestGeneration = enrollmentGeneration;
  try {
    const result = await listTimeAdjustmentRequests();
    // Drop a response that arrives after logout / re-enrollment: it belongs to a
    // prior identity and must not repopulate the signed-out or newer runtime (D4).
    if (enrollmentGeneration !== requestGeneration || !runtimeStatus.enrolled) {
      return;
    }
    runtimeStatus.timeAdjustmentRequests = result;
  } catch (error) {
    log.warn(
      "Failed to refresh time adjustment requests",
      safeErrorForLog(error),
    );
  } finally {
    isRefreshingTimeAdjustments = false;
  }
}

async function refreshLeaveRequests() {
  if (!runtimeStatus.enrolled) {
    runtimeStatus.leaveRequests = null;
    return;
  }
  if (isRefreshingLeaveRequests) {
    return;
  }
  isRefreshingLeaveRequests = true;
  const requestGeneration = enrollmentGeneration;
  try {
    const result = await listLeaveRequests();
    // A late leave response must not restore personal data after sign-out or leak
    // it into a newer enrollment (D4).
    if (enrollmentGeneration !== requestGeneration || !runtimeStatus.enrolled) {
      return;
    }
    runtimeStatus.leaveRequests = result;
  } catch (error) {
    log.warn("Failed to refresh leave requests", safeErrorForLog(error));
  } finally {
    isRefreshingLeaveRequests = false;
  }
}

async function refreshTasks() {
  if (!runtimeStatus.enrolled) {
    runtimeStatus.tasks = [];
    runtimeStatus.selectedTask = null;
    runtimeStatus.recentTasks = [];
    return;
  }
  if (isRefreshingTasks) {
    return;
  }
  isRefreshingTasks = true;
  const requestGeneration = enrollmentGeneration;
  try {
    const [tasks, projects, auctionHouses] = await Promise.all([
      listAgentTasks(),
      listAgentProjects(),
      getAuctionsEnabled(),
    ]);
    // Ignore a task/project response that lands after logout / re-enrollment so a
    // prior employee's tasks and recent-task list cannot repopulate the runtime (D4).
    if (enrollmentGeneration !== requestGeneration || !runtimeStatus.enrolled) {
      return;
    }
    const runtimeTasks = tasks.map(mapTask);
    runtimeStatus.tasks = runtimeTasks;
    runtimeStatus.projects = projects;
    // A dropped connection keeps the last answer, so Work is not closed on someone writing in it.
    runtimeStatus.auctionHouses = auctionHouses ?? runtimeStatus.auctionHouses;
    runtimeStatus.recentTasks = [...runtimeTasks]
      .sort(
        (a, b) =>
          b.trackedSeconds - a.trackedSeconds ||
          b.activeSeconds - a.activeSeconds ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 3);
    selectRuntimeTask(runtimeStatus.selectedTask?.id ?? null);
  } catch (error) {
    log.warn("Failed to refresh tasks", safeErrorForLog(error));
  } finally {
    isRefreshingTasks = false;
  }
}

async function sendStateEvent(
  eventType: string,
  status: AgentRuntimeStatus["trackingStatus"],
  extraPayload: Record<string, unknown> = {},
  options: {
    eventTimestamp?: string;
    waitForDelivery?: Promise<boolean> | null;
  } = {},
) {
  clearIdleReturnVerification();
  runtimeStatus.trackingStatus = status;
  notifyRendererStatus();
  rebuildTrayMenu();
  if (!runtimeStatus.enrolled) {
    return false;
  }

  const eventId = randomUUID();
  const eventTimestamp = options.eventTimestamp ?? trackingNowDate().toISOString();
  const eventPayload = {
    status,
    idle_seconds: runtimeStatus.idleSeconds,
    agent_version: runtimeStatus.agentVersion,
    ...extraPayload,
    // State changes can prove the last few seconds before the next heartbeat.
    // Pair their projection with this same counter without rewriting the ledger.
    active_seconds: runtimeStatus.activeSeconds,
    counter_session_id: currentSessionId ?? localTrackingSessionId,
  };
  if (
    localTrackingSessionId &&
    (!currentSessionId || isPromotingLocalTrackingSessions)
  ) {
    appendLocalTrackingEvent({
      id: eventId,
      localSessionId: localTrackingSessionId,
      eventType,
      eventTimestamp,
      payload: eventPayload,
    });
    checkpointActiveLocalTrackingSession(true);
    return false;
  }
  const sessionId = currentSessionId;
  if (!sessionId) {
    return false;
  }
  const requestEnrollmentGeneration = enrollmentGeneration;
  const requestContext = captureSyncContext();
  const eventOwner = requestContext?.owner ?? activeSyncOwner();
  const endpoint = `/agent/sessions/${sessionId}/events`;
  const payload = {
    event_id: eventId,
    event_type: eventType,
    event_timestamp: eventTimestamp,
    payload: eventPayload,
  };

  // Durable BEFORE the network send: persist this transition to the outbox up
  // front so it survives a process kill or a shutdown-deadline exit during the
  // attempt, and so a concurrent finalization End — ordered last within the
  // session group via FINALIZATION_ORDER_SENTINEL — is head-of-line blocked
  // behind it instead of overtaking a predecessor that otherwise exists only as
  // an in-memory promise (J1/J2). On direct-send success the row is removed; the
  // event id is the idempotency key if an acknowledgement is lost. Reserve the
  // row before enqueueing so the immediate queue worker cannot send it while
  // this direct attempt owns delivery.
  const uploadKey = `${syncOwnerKey(eventOwner)}:${eventId}`;
  inFlightPendingEventUploads.add(uploadKey);
  let durable = false;
  try {
    enqueuePendingEvent({
      id: eventId,
      method: "POST",
      endpoint,
      payload,
      owner: eventOwner,
      idempotencyKey: eventId,
    });
    durable = true;
    const priorEventDelivered = options.waitForDelivery
      ? await options.waitForDelivery
      : true;
    if (!priorEventDelivered) {
      // The earlier offline transition is queued; this event stays durably queued
      // behind it (it was persisted above) for ordered replay.
      log.info(
        `Queued ${eventType} behind an earlier offline state transition`,
      );
      return false;
    }
    if (
      !requestContext ||
      requestEnrollmentGeneration !== enrollmentGeneration ||
      !syncContextIsCurrent(requestContext) ||
      queueBackpressure.remainingMs() > 0 ||
      hasPendingEventsForSession(sessionId, eventId)
    ) {
      // Keep every transition in its durable causal chain. An older request
      // (including a backed-off one) must finish before this direct send.
      return false;
    }
    const result = await sendActivityEvent({
      sessionId,
      eventId,
      eventType,
      eventTimestamp,
      payload: payload.payload,
    }, requestContext);
    if (
      requestEnrollmentGeneration !== enrollmentGeneration ||
      !syncContextIsCurrent(requestContext)
    ) return false;
    // Delivered directly — only its captured owner can retire the durable row.
    markPendingEventUploaded(eventId);
    if (
      !sessionSnapshotIsApplicable({
        requestSessionId: sessionId,
        currentSessionId,
        requestEnrollmentGeneration,
        currentEnrollmentGeneration: enrollmentGeneration,
      })
    ) {
      // The current session changed (task switch, logout, re-enrollment) while
      // this state event was in flight. Do not apply the stale snapshot over the
      // newer session; the event itself was still accepted for its own session.
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      return true;
    }
    const latestLocalStatus = runtimeStatus.trackingStatus;
    syncRuntimeFromSession(result.session);
    applyWorkdayState(result.workday, result.session.active_seconds);
    // Our posted transition is authoritative over a stale server echo of the
    // pre-transition status; otherwise a lagging "idle" snapshot reverts the
    // resume and the idle-return prompt loops forever.
    const reconciledStatus = reconcileTrackingStatusAfterSync({
      postedStatus: status,
      localStatusBeforeSync: systemSleeping
        ? "sleeping"
        : screenLocked ? "locked" : latestLocalStatus,
      sessionEndedServerSide:
        Boolean(result.session.ended_at) ||
        result.session.status === "ended" ||
        result.session.status === "offline",
    });
    if (reconciledStatus !== null) {
      runtimeStatus.trackingStatus = reconciledStatus;
    }
    await refreshWorkedTodayTotal();
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    return true;
  } catch (error) {
    if (!durable) throw error;
    if (requestContext && requestEnrollmentGeneration === enrollmentGeneration &&
      syncContextIsCurrent(requestContext)) {
      runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(apiResponseStatus(error));
      markPendingEventFailed(eventId, 0, queueBackpressure.defer(error) ?? undefined);
    }
    // The event is already durably queued (persisted before the send above), so
    // it is retained for ordered retry without re-enqueuing a duplicate row.
    log.warn(`Failed to send ${eventType}`, safeErrorForLog(error));
    return false;
  } finally {
    inFlightPendingEventUploads.delete(uploadKey);
    if (durable) requestImmediateQueueSync();
    if (durable && !isQuitting && requestContext && requestEnrollmentGeneration === enrollmentGeneration &&
      syncContextIsCurrent(requestContext) && queueBackpressure.remainingMs() === 0) {
      void refreshTrackingConfig();
      void refreshTasks();
    }
    notifyRendererStatus();
    rebuildTrayMenu();
  }
}

function automaticIdleDurationSnapshot(
  options: {
    endedAt?: number;
    idleSecondsAtEnd?: number;
    eligibleIdleSecondsAtEnd?: number;
  } = {},
) {
  recalculateWorkedTime();
  const endedAt = options.endedAt ?? trackingNowMs();
  const idleSecondsAtEnd =
    options.idleSecondsAtEnd ?? runtimeStatus.idleSeconds;
  const eligibleIdleSecondsAtEnd =
    options.eligibleIdleSecondsAtEnd ?? runtimeStatus.eligibleIdleSeconds;
  const lostSeconds = Math.max(
    0,
    idleWallClockStartedAt === null
      ? idleSecondsAtEnd - idleSecondsBeforeCurrentIdle
      : Math.floor((endedAt - idleWallClockStartedAt) / 1000),
  );
  return {
    lostSeconds,
    eligibleLostSeconds: Math.max(
      0,
      eligibleIdleSecondsAtEnd - eligibleIdleSecondsBeforeCurrentIdle,
    ),
    idleStartedAt: new Date(
      idleWallClockStartedAt ?? endedAt - lostSeconds * 1000,
    ).toISOString(),
    idleSecondsBeforeGap: idleSecondsBeforeCurrentIdle,
  };
}

function dispatchManualPauseTransition(
  eventType: "manual_pause_started" | "manual_pause_ended",
  status: "idle" | "active",
  details: Record<string, unknown> = {},
) {
  const delivery = sendStateEvent(
    eventType,
    status,
    details,
    {
      waitForDelivery: manualPauseTransitionPromise,
    },
  );
  manualPauseTransitionPromise = delivery;
  void delivery.then(
    (delivered) => {
      // A failed delivery has been persisted in the ordered local queue. Keep
      // that result as the predecessor so a fast Pause -> Resume cannot
      // overtake the queued pause event when connectivity is intermittent.
      if (delivered && manualPauseTransitionPromise === delivery) {
        manualPauseTransitionPromise = null;
      }
    },
    (error: unknown) => {
      log.error(
        "Manual pause transition failed unexpectedly",
        safeErrorForLog(error),
      );
    },
  );
  return delivery;
}

function clearIdleReturnVerification() {
  idleReturnVerification = null;
}

function immediateIdleReturnInputDetected(
  operatingSystemIdleSeconds: number,
  previousOperatingSystemIdleSeconds: number | null,
) {
  const latestRealInputAt = inputIntegrityMonitor.latestRealInputAt();
  const freshRealInput =
    latestRealInputAt !== null &&
    latestRealInputAt > lastHandledIdleReturnInputAt;
  const detected = idleReturnInputDetected({
    latestRealInputAt,
    lastHandledRealInputAt: lastHandledIdleReturnInputAt,
    systemIdleSeconds: operatingSystemIdleSeconds,
    previousSystemIdleSeconds: previousOperatingSystemIdleSeconds,
  });
  if (freshRealInput) {
    lastHandledIdleReturnInputAt = latestRealInputAt;
  }
  return detected;
}

function creditVerifiedReturnPeriod(
  verification: IdleReturnVerification,
  now: number,
) {
  if (activeCounterDate !== verification.counterDate) {
    return;
  }
  const verifiedSeconds = Math.max(
    0,
    Math.floor((now - verification.startedAt) / 1_000),
  );
  if (verifiedSeconds === 0) {
    return;
  }

  const counters = reclassifyVerifiedReturnCounters({
    activeSeconds: runtimeStatus.activeSeconds,
    idleSeconds: runtimeStatus.idleSeconds,
    eligibleIdleSeconds: runtimeStatus.eligibleIdleSeconds,
    idleSecondsAtVerificationStart: verification.idleSecondsAtStart,
    eligibleIdleSecondsAtVerificationStart:
      verification.eligibleIdleSecondsAtStart,
    verifiedSeconds,
  });
  runtimeStatus.activeSeconds = counters.activeSeconds;
  runtimeStatus.idleSeconds = counters.idleSeconds;
  runtimeStatus.eligibleIdleSeconds = counters.eligibleIdleSeconds;

  let extraSeconds = 0;
  for (let offset = 1; offset <= verifiedSeconds; offset += 1) {
    const at = new Date(verification.startedAt + offset * 1_000);
    if (activeTimeBucket(at) === "normal") {
      runtimeStatus.normalSeconds += 1;
    } else {
      runtimeStatus.extraSeconds += 1;
      extraSeconds += 1;
    }
  }
  if (extraSeconds > 0) {
    runtimeStatus.extraTimeStatus = runtimeStatus.overtimeEnabled
      ? "pending_overtime"
      : "recorded_not_counted";
  }
  runtimeStatus.workedTodaySeconds =
    workedTodayBaseSeconds + runtimeStatus.activeSeconds;
  runtimeStatus.dailyTargetProgressPercent = Math.min(
    100,
    Math.round(
      (runtimeStatus.normalSeconds /
        Math.max(1, runtimeStatus.dailyTargetSeconds)) *
        100,
    ),
  );
  checkpointActiveLocalTrackingSession(true);
}

function showAutomaticIdleReturnReview() {
  if (
    unpaidPauseActive ||
    runtimeStatus.trackingStatus !== "idle" ||
    !hasTrackingSession() ||
    runtimeStatus.lastIdleAlert
  ) {
    return;
  }
  const { lostSeconds, eligibleLostSeconds } = automaticIdleDurationSnapshot();
  showIdleLossAlert(lostSeconds, eligibleLostSeconds);
}

// Open the idle review immediately when idle begins, rather than waiting for
// input to return. Works while minimized to the tray (the main window is raised
// with attention). One alert per idle episode: the guard bails if an alert is
// already pending, and the on-return review defers to it. Suppressed during a
// scheduled break by the caller.
function showIdleStartedReview() {
  if (
    unpaidPauseActive ||
    runtimeStatus.trackingStatus !== "idle" ||
    !hasTrackingSession() ||
    runtimeStatus.lastIdleAlert
  ) {
    return;
  }
  const outsideScheduledShift = activeTimeBucket(trackingNowDate()) === "extra";
  runtimeStatus.lastIdleAlert = {
    id: randomUUID(),
    kind: "idle_started",
    lostSeconds: 0,
    eligibleLostSeconds: 0,
    outsideScheduledShift,
    endedAt: trackingNowDate().toISOString(),
  };
  presentIdleAlert();
}

function finishAutomaticIdleAfterVerification(
  verification: IdleReturnVerification,
) {
  if (
    unpaidPauseActive ||
    isFinishingAutomaticIdle ||
    runtimeStatus.trackingStatus !== "idle" ||
    !hasTrackingSession()
  ) {
    return null;
  }
  const now = trackingNowMs();
  const canBackdateReturn = activeCounterDate === verification.counterDate;
  const automaticIdleEndedAt = canBackdateReturn
    ? verification.eventTimestamp
    : new Date(now).toISOString();
  const { lostSeconds, idleStartedAt, idleSecondsBeforeGap } =
    automaticIdleDurationSnapshot(
      canBackdateReturn
        ? {
            endedAt: verification.startedAt,
            idleSecondsAtEnd: verification.idleSecondsAtStart,
            eligibleIdleSecondsAtEnd: verification.eligibleIdleSecondsAtStart,
          }
        : { endedAt: now },
    );
  if (canBackdateReturn) {
    creditVerifiedReturnPeriod(verification, now);
  }
  idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
  eligibleIdleSecondsBeforeCurrentIdle = runtimeStatus.eligibleIdleSeconds;
  idleWallClockStartedAt = null;
  automaticIdleStartedDuringBreak = false;
  savedBreakCover = null;
  clearIdleReturnVerification();
  idleResumedAt = now;
  isFinishingAutomaticIdle = true;
  runtimeStatus.locallyEndedIdleAt = automaticIdleEndedAt;
  const finishPromise = sendStateEvent(
    "idle_ended",
    "active",
    {
      idle_started_at: idleStartedAt,
      idle_gap_seconds: lostSeconds,
      idle_seconds_before_gap: idleSecondsBeforeGap,
    },
    {
      eventTimestamp: automaticIdleEndedAt,
      waitForDelivery: automaticIdleStartPromise,
    },
  );
  automaticIdleFinishPromise = finishPromise;
  void finishPromise.finally(() => {
    if (automaticIdleFinishPromise === finishPromise) {
      automaticIdleFinishPromise = null;
    }
    isFinishingAutomaticIdle = false;
  });
  runtimeStatus.lastIdleAlert = null;
  if (lostSeconds > LONG_IDLE_SESSION_SPLIT_SECONDS) {
    log.info("Started a new work session after more than four hours away");
  }
  return finishPromise;
}

async function resumeAutomaticIdle() {
  // The click on "Continue working" is presence: restart the idle clock from it
  // so the next popup needs a full idle threshold, not the 5-second grace.
  inputIntegrityMonitor.confirmPresence();
  if (!hasTrackingSession()) {
    return { success: false, message: "The idle review is no longer active." };
  }
  if (automaticIdleFinishPromise) {
    await automaticIdleFinishPromise;
    return { success: true };
  }
  if (runtimeStatus.trackingStatus === "active") {
    return { success: true };
  }
  if (runtimeStatus.trackingStatus !== "idle") {
    return { success: false, message: "The idle review is no longer active." };
  }
  if (idleReturnVerification) {
    const finishPromise = finishAutomaticIdleAfterVerification(
      idleReturnVerification,
    );
    if (finishPromise) await finishPromise;
    return { success: Boolean(finishPromise) };
  }
  if (
    automaticIdleReturnAction({
      trackingStatus: runtimeStatus.trackingStatus,
      immediateInputDetected: false,
      confirmationAccepted: true,
      sustainedInputConfirmed: false,
    }) !== "resume"
  ) {
    return { success: false, message: "Return confirmation is required." };
  }
  recalculateWorkedTime();
  const startedAt = trackingNowMs();
  const verification: IdleReturnVerification = {
    startedAt,
    eventTimestamp: new Date(startedAt).toISOString(),
    counterDate: activeCounterDate,
    idleSecondsAtStart: runtimeStatus.idleSeconds,
    eligibleIdleSecondsAtStart: runtimeStatus.eligibleIdleSeconds,
  };
  idleReturnVerification = verification;
  const finishPromise = finishAutomaticIdleAfterVerification(verification);
  if (!finishPromise) {
    return {
      success: false,
      message: "The idle review could not be completed.",
    };
  }
  await finishPromise;
  return { success: true };
}

/** Saved break minutes left that can pay for idle that starts now. */
function savedBreakSecondsLeft() {
  const bank = runtimeStatus.breakBank;
  if (!bank?.policy_active) return 0;
  return Math.max(0, Math.floor(bank.remaining_seconds ?? 0));
}

function showSavedBreakNotification(seconds: number) {
  if (!Notification.isSupported()) return;
  const minutes = Math.max(1, Math.round(seconds / 60));
  new Notification({
    title: "Using your saved break",
    body: `You're away, so your saved break time is being used (${minutes} min left). It's paid; no idle is counted until it runs out.`,
    icon: getAppIconPath(),
  }).show();
}

function showIdleStartedNotification() {
  const runningBreak = breakWindowAt(trackingNowMs(), todaysBreakWindows());
  const title = runningBreak ? `On break · ${runningBreak.name}` : "You are now idle";
  const body = runningBreak
    ? "You're away during your scheduled break. Break time is paid and is not counted as idle."
    : `No keyboard or mouse activity was detected for ${trackingConfig.idle_threshold_minutes} minutes. ` +
      "Idle time starts now.";

  if (Notification.isSupported()) {
    const notification = new Notification({
      title,
      body,
      icon: getAppIconPath(),
    });
    notification.on("click", () =>
      showMainWindow({
        forceForeground: true,
        centerOnPointerDisplay: true,
      }),
    );
    notification.show();
    return;
  }

  if (process.platform === "win32") {
    tray?.displayBalloon({ title, content: body, iconType: "warning" });
  }
}

// ---- Meeting Mode ---------------------------------------------------------
//
// A meeting is started and ended on the desktop and saved locally BEFORE network
// delivery, so a crash, restart, or offline period never loses or duplicates it.
// Delivery reuses the ordered, retrying pending-events outbox keyed by a stable
// idempotency key; the backend dedups replays and clamps the period to the
// shift. The recorded period is provisional until an Admin/HR reviewer approves
// it. Meeting Mode prevents automatic input inactivity from being treated as an
// ordinary idle episode (no popup) while preserving the underlying evidence.

// Every meeting the desktop knows about, keyed by its stable idempotency key.
// This durable store is the source of truth for the UI: a meeting is visible the
// instant it starts and never disappears while it waits to synchronize. Server
// rows (fetched by refreshMeetingsList) are merged in for the authoritative
// review decision once delivery is confirmed.
const meetingRecords = new Map<string, LocalMeetingRecord>();
let lastServerMeetings: Awaited<ReturnType<typeof listMeetings>> = [];
// The single running meeting, derived from the store. Used for idle-popup
// suppression and the top card timer.
let activeMeeting: ActiveMeeting | null = null;

function getMeetingsPath() {
  return path.join(app.getPath("userData"), "meetings.json");
}

function persistMeetingRecords() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      getMeetingsPath(),
      JSON.stringify(Array.from(meetingRecords.values()), null, 2),
      "utf-8",
    );
  } catch (error) {
    log.warn("Failed to persist meetings", safeErrorForLog(error));
  }
}

function recordToActiveMeeting(record: LocalMeetingRecord): ActiveMeeting {
  return {
    deviceId: record.deviceId,
    idempotencyKey: record.idempotencyKey,
    title: record.title,
    reason: record.reason,
    startedAt: record.startedAt,
    expectedEndAt: record.expectedEndAt,
    workSessionId: record.workSessionId,
    projectId: record.projectId,
    taskId: record.taskId,
    syncState: record.syncState,
    lastError: record.lastError,
  };
}

// Recompute the derived active meeting and the merged Recent-meetings list from
// the durable store + last-known server rows, then publish to the renderer.
function updateMeetingRuntime() {
  const records = Array.from(meetingRecords.values());
  const activeRecord = deriveActiveMeeting(records);
  activeMeeting = activeRecord ? recordToActiveMeeting(activeRecord) : null;
  runtimeStatus.activeMeeting = activeMeeting;
  runtimeStatus.meetings = mergeMeetingsForDisplay(records, lastServerMeetings).map(
    (item) => ({
      id: item.id,
      idempotencyKey: item.idempotencyKey,
      title: item.title,
      reason: item.reason,
      startedAt: item.startedAt,
      expectedEndAt: item.expectedEndAt,
      endedAt: item.endedAt,
      lifecycleState: item.lifecycleState,
      status: item.status,
      recordedSeconds: item.recordedSeconds,
      approvedSeconds: item.approvedSeconds,
      syncState: item.syncState,
      lastError: item.lastError,
    }),
  );
  notifyRendererStatus();
}

function applyServerMeetingToRecord(
  record: LocalMeetingRecord,
  server: Awaited<ReturnType<typeof listMeetings>>[number],
) {
  record.serverId = server.id;
  record.status = server.status;
  record.lifecycleState = server.lifecycle_state;
  // The server clamps the expected end to the shift end; honour it locally so
  // the countdown, auto-end and idle suppression stop at the same instant.
  if (server.expected_end_at) {
    record.expectedEndAt = server.expected_end_at;
  }
  // The server auto-ends a meeting past its expected end. A meeting still open
  // locally adopts that end so it stops running here too; a locally recorded
  // (earlier) end is kept and still delivered.
  if (server.ended_at && record.endedAt === null) {
    record.endedAt = server.ended_at;
  }
  record.recordedSeconds = server.recorded_seconds;
  record.approvedSeconds = server.approved_seconds;
  record.updatedAt = trackingNowDate().toISOString();
}

// Deliver every remaining step (start, then end) for one meeting, so an End
// recorded before the start was confirmed is not left waiting for a manual sync.
async function syncMeetingRecordFully(record: LocalMeetingRecord): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const step = nextSyncStep(record);
    if (step === null) return;
    await syncMeetingRecord(record);
    if (
      nextSyncStep(record) === step ||
      record.syncState === "start_error" ||
      record.syncState === "end_error"
    ) {
      return;
    }
  }
}

// Deliver one meeting's next step (start, then end) directly, capturing the
// server record so the UI only reports "synced"/"Pending review" once the
// backend has accepted it. Each meeting syncs independently, so a failed meeting
// never blocks another. Both endpoints are idempotent by idempotency_key.
async function syncMeetingRecord(record: LocalMeetingRecord): Promise<void> {
  const step = nextSyncStep(record);
  if (step === null) {
    return;
  }
  try {
    if (step === "start") {
      const server = await apiStartMeeting({
        deviceId: record.deviceId,
        idempotencyKey: record.idempotencyKey,
        title: record.title,
        reason: record.reason,
        startedAt: record.startedAt,
        expectedEndAt: record.expectedEndAt,
        workSessionId: record.workSessionId,
        projectId: record.projectId,
        taskId: record.taskId,
      });
      applyServerMeetingToRecord(record, server);
      record.lastError = null;
      record.syncState = record.endedAt !== null ? "end_pending" : "start_synced";
      if (
        server.ended_at &&
        record.endedAt !== null &&
        Date.parse(record.endedAt) >= Date.parse(server.ended_at)
      ) {
        record.syncState = "synced";
      }
    } else {
      const server = await apiEndMeeting({
        deviceId: record.deviceId,
        idempotencyKey: record.idempotencyKey,
        endedAt: record.endedAt as string,
      });
      applyServerMeetingToRecord(record, server);
      record.lastError = null;
      record.syncState = "synced";
    }
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
  } catch (error) {
    const responseStatus = apiResponseStatus(error);
    const permanent = isPermanentPendingEventSyncFailure(responseStatus);
    // Retryable (offline, 5xx, auth-repairable) stays "waiting to sync"; a
    // definitive client rejection (outside-shift, overlap, invalid session,
    // device mismatch, missing migration) surfaces the real, safe error and is
    // retained locally for reconciliation — never reported as success.
    if (permanent) {
      record.syncState = step === "start" ? "start_error" : "end_error";
      record.lastError = getUserFacingError(
        error,
        step === "start"
          ? "The meeting start was rejected by the server."
          : "The meeting end was rejected by the server.",
      );
    } else {
      record.syncState = step === "start" ? "start_pending" : "end_pending";
      record.lastError = null;
    }
    runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(responseStatus);
    log.warn("Meeting sync failed", safeErrorForLog(error));
  }
  record.updatedAt = trackingNowDate().toISOString();
  persistMeetingRecords();
  updateMeetingRuntime();
  rebuildTrayMenu();
}

// Attempt delivery for every meeting that still needs it. Independent per
// meeting: one failure does not stop the others.
async function syncMeetings(options: { retryErrors?: boolean } = {}): Promise<void> {
  if (!runtimeStatus.enrolled || !runtimeStatus.deviceId) {
    return;
  }
  for (const record of Array.from(meetingRecords.values())) {
    if (options.retryErrors) {
      if (record.syncState === "start_error") record.syncState = "start_pending";
      else if (record.syncState === "end_error") record.syncState = "end_pending";
    }
    if (nextSyncStep(record) !== null) {
      await syncMeetingRecordFully(record);
    }
  }
}

let isSyncingMeetingsPeriodically = false;

// Runs on its own timer, independent of the tracking timers: a meeting can run
// while tracking is stopped, and it must still auto-end and deliver its end.
async function meetingMaintenanceTick() {
  if (!runtimeStatus.enrolled || isSyncingMeetingsPeriodically) return;
  maybeAutoEndMeeting();
  const needsSync = Array.from(meetingRecords.values()).some(
    (record) => nextSyncStep(record) !== null && !record.syncState.endsWith("_error"),
  );
  if (!needsSync) return;
  isSyncingMeetingsPeriodically = true;
  try {
    await syncMeetings();
  } finally {
    isSyncingMeetingsPeriodically = false;
  }
}

async function refreshMeetingsList() {
  if (!runtimeStatus.enrolled) {
    return;
  }
  if (!runtimeStatus.deviceId) {
    return { success: false, message: "Device identity is unavailable. Sign in again." };
  }
  try {
    lastServerMeetings = await listMeetings();
    // Reconcile: adopt the server's authoritative decision for any meeting we
    // have delivered, and mark an ended meeting fully synced once the server row
    // confirms it. Never let stale server data hide a newer local active state.
    for (const server of lastServerMeetings) {
      const key = server.idempotency_key;
      if (!key) continue;
      const record = meetingRecords.get(key);
      if (!record) continue;
      applyServerMeetingToRecord(record, server);
      if (
        record.endedAt !== null &&
        server.ended_at !== null &&
        Date.parse(record.endedAt) >= Date.parse(server.ended_at)
      ) {
        // The server holds this end (or an earlier one); nothing left to send.
        // A local end EARLIER than the server's auto-end is still delivered so
        // the server can shorten the meeting to the real end.
        record.syncState = "synced";
      } else if (record.serverId !== null && record.syncState === "start_pending") {
        record.syncState = record.endedAt !== null ? "end_pending" : "start_synced";
      }
    }
    persistMeetingRecords();
    updateMeetingRuntime();
  } catch (error) {
    log.warn("Failed to refresh meetings", safeErrorForLog(error));
  }
}

async function startMeeting(options: {
  title: string;
  reason: string;
  expectedEndMinutes: number;
  projectId?: string | null;
  taskId?: string | null;
}) {
  if (!runtimeStatus.enrolled) {
    return { success: false, message: "Enroll this device before starting a meeting." };
  }
  const deviceId = runtimeStatus.deviceId;
  if (!deviceId) {
    return { success: false, message: "Device identity is unavailable. Sign in again." };
  }
  if (activeMeeting) {
    return { success: false, message: "A meeting is already running. End it first." };
  }
  const title = options.title.trim();
  const reason = options.reason.trim();
  if (!title) {
    return { success: false, message: "Enter a meeting title." };
  }
  if (reason.length < 3) {
    return { success: false, message: "Describe the meeting reason." };
  }
  const minutes = Math.max(1, Math.min(720, Math.floor(options.expectedEndMinutes || 0)));
  const startedAt = trackingNowDate();
  const expectedEndAt = new Date(startedAt.getTime() + minutes * 60_000);
  const nowIso = startedAt.toISOString();
  const record: LocalMeetingRecord = {
    deviceId,
    idempotencyKey: randomUUID(),
    title,
    reason,
    startedAt: nowIso,
    expectedEndAt: expectedEndAt.toISOString(),
    endedAt: null,
    workSessionId: currentSessionId,
    projectId: options.projectId ?? null,
    taskId: options.taskId ?? null,
    syncState: "start_pending",
    lastError: null,
    serverId: null,
    status: null,
    lifecycleState: null,
    recordedSeconds: null,
    approvedSeconds: null,
    updatedAt: nowIso,
  };
  // Persist and show "In progress · waiting to sync" immediately, before any
  // network call — the live card and timer appear at once.
  meetingRecords.set(record.idempotencyKey, record);
  persistMeetingRecords();
  updateMeetingRuntime();
  rebuildTrayMenu();
  // Confirm acceptance against the server response.
  await syncMeetingRecord(record);
  const saved = meetingRecords.get(record.idempotencyKey);
  if (saved?.syncState === "start_error") {
    // Rejected on the spot (e.g. outside the shift or overlapping): the employee
    // sees the reason now, so drop the record instead of leaving a phantom
    // meeting behind.
    meetingRecords.delete(record.idempotencyKey);
    persistMeetingRecords();
    updateMeetingRuntime();
    rebuildTrayMenu();
    return { success: false, message: saved.lastError ?? "Could not start the meeting." };
  }
  if (saved?.syncState === "start_synced") {
    return { success: true, message: "Meeting started and is in progress." };
  }
  return {
    success: true,
    message: "Meeting started and saved on this device. Waiting to sync.",
  };
}

async function endMeeting() {
  const records = Array.from(meetingRecords.values());
  const activeRecord = deriveActiveMeeting(records);
  if (!activeRecord) {
    return { success: false, message: "No meeting is currently running." };
  }
  // Idempotent: recording the end again returns the same record without
  // extending it.
  if (activeRecord.endedAt === null) {
    activeRecord.endedAt = boundedMeetingEnd(
      activeRecord.startedAt,
      activeRecord.expectedEndAt,
      trackingNowMs(),
    );
    // Move to an ending state; keep the record durably (do NOT delete it) so it
    // stays visible in Recent meetings while it waits to sync.
    activeRecord.syncState =
      activeRecord.serverId !== null ? "end_pending" : activeRecord.syncState;
    activeRecord.updatedAt = trackingNowDate().toISOString();
    persistMeetingRecords();
    updateMeetingRuntime();
    rebuildTrayMenu();
    // Idle that began inside the meeting was silent. If the employee is still
    // away when the meeting ends, the ordinary idle episode starts now: open the
    // review at the meeting end instead of later offering one that also covers
    // the meeting itself.
    if (
      runtimeStatus.trackingStatus === "idle" &&
      !isInsideScheduledBreak(trackingNowDate())
    ) {
      showIdleStartedReview();
    }
  }
  await syncMeetingRecordFully(activeRecord);
  const saved = meetingRecords.get(activeRecord.idempotencyKey);
  if (saved?.syncState === "synced") {
    return { success: true, message: "Meeting ended. It is now pending review." };
  }
  if (saved?.syncState === "end_error" || saved?.syncState === "start_error") {
    return {
      success: false,
      message: saved.lastError ?? "The meeting end was rejected by the server.",
    };
  }
  return {
    success: true,
    message: "Meeting ended and saved on this device. Waiting to sync.",
  };
}

function maybeAutoEndMeeting() {
  const activeRecord = deriveActiveMeeting(Array.from(meetingRecords.values()));
  if (!activeRecord || activeRecord.endedAt !== null) {
    return;
  }
  const expectedEndMs = Date.parse(activeRecord.expectedEndAt);
  if (Number.isFinite(expectedEndMs) && trackingNowMs() >= expectedEndMs) {
    // Same durable end path as a manual end; works whether or not the Meeting
    // page is open.
    void endMeeting();
  }
}

// One-time migration: legacy Meeting Mode delivered start/end through the
// generic outbox. Import any still-undelivered meeting rows into the durable
// store, then neutralize the outbox rows so they are never re-POSTed blindly.
function migrateStrandedMeetingEvents() {
  let imported = false;
  for (const event of listPendingMeetingEvents()) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(event.payloadJson) as Record<string, unknown>;
    } catch {
      markPendingEventIgnored(event.id);
      continue;
    }
    const key = typeof payload.idempotency_key === "string" ? payload.idempotency_key : null;
    if (!key) {
      markPendingEventIgnored(event.id);
      continue;
    }
    const existing = meetingRecords.get(key);
    if (event.endpoint === "/agent/meetings") {
      if (!existing) {
        const nowIso = trackingNowDate().toISOString();
        meetingRecords.set(key, {
          deviceId: typeof payload.device_id === "string" ? payload.device_id : "",
          idempotencyKey: key,
          title: typeof payload.title === "string" ? payload.title : "Meeting",
          reason: typeof payload.reason === "string" ? payload.reason : "",
          startedAt: typeof payload.started_at === "string" ? payload.started_at : nowIso,
          expectedEndAt:
            typeof payload.expected_end_at === "string" ? payload.expected_end_at : nowIso,
          endedAt: null,
          workSessionId:
            typeof payload.work_session_id === "string" ? payload.work_session_id : null,
          projectId: typeof payload.project_id === "string" ? payload.project_id : null,
          taskId: typeof payload.task_id === "string" ? payload.task_id : null,
          syncState: "start_pending",
          lastError: null,
          serverId: null,
          status: null,
          lifecycleState: null,
          recordedSeconds: null,
          approvedSeconds: null,
          updatedAt: nowIso,
        });
        imported = true;
      }
    } else if (event.endpoint === "/agent/meetings/end") {
      const target = meetingRecords.get(key);
      if (target && target.endedAt === null) {
        target.endedAt =
          typeof payload.ended_at === "string" ? payload.ended_at : trackingNowDate().toISOString();
        imported = true;
      }
    }
    // Neutralize the legacy outbox row: the dedicated meeting sync now owns it.
    markPendingEventIgnored(event.id);
  }
  if (imported) {
    persistMeetingRecords();
  }
}

function loadMeetings() {
  meetingRecords.clear();
  try {
    const restored = JSON.parse(
      fs.readFileSync(getMeetingsPath(), "utf-8"),
    ) as LocalMeetingRecord[];
    for (const record of restored) {
      if (
        record &&
        typeof record.idempotencyKey === "string" &&
        record.deviceId === runtimeStatus.deviceId
      ) {
        meetingRecords.set(record.idempotencyKey, record);
      }
    }
  } catch {
    // No durable file yet, or unreadable — start empty.
  }
  // Bring in any meeting events stranded in the legacy outbox before syncing.
  try {
    migrateStrandedMeetingEvents();
  } catch (error) {
    log.warn("Failed to migrate stranded meeting events", safeErrorForLog(error));
  }
  updateMeetingRuntime();
  void syncMeetings().then(() => refreshMeetingsList());
}

async function retryMeetingSync() {
  await syncMeetings({ retryErrors: true });
  await refreshMeetingsList();
  return { success: true };
}

function maybeShowManualPauseReminder() {
  if (!unpaidPauseActive) {
    manualPauseReminder.reset();
    return;
  }
  const now = trackingElapsedMs();
  const latestInputAt = inputIntegrityMonitor.sensorAvailable(now)
    ? inputIntegrityMonitor.latestRealInputAt(now)
    : now - powerMonitor.getSystemIdleTime() * 1_000;
  if (
    !manualPauseReminder.shouldRemind({
      paused: unpaidPauseActive,
      canPrompt:
        runtimeStatus.enrolled && hasTrackingSession()
        && !isQuitting && !isSigningOut && !trackingPausedByUser
        && !["locked", "sleeping"].includes(runtimeStatus.trackingStatus)
        && !runtimeStatus.lastIdleAlert,
      latestInputAt,
      now,
    })
  ) return;
  runtimeStatus.lastIdleAlert = {
    id: randomUUID(),
    kind: "manual_pause_reminder",
    lostSeconds: 0,
    eligibleLostSeconds: 0,
    outsideScheduledShift: !scheduledIdleIsCountable(trackingNowDate()),
    endedAt: trackingNowDate().toISOString(),
  };
  presentIdleAlert();
  notifyRendererStatus();
}

function startIdleMonitor() {
  if (idleTimer) {
    return;
  }

  idleTimer = setInterval(() => {
    // Auto-end a meeting at its expected end (which already respects the shift
    // end), so a forgotten Meeting Mode never runs indefinitely.
    maybeAutoEndMeeting();
    maybeShowManualPauseReminder();
    if (waitingForInputAfterIdleSessionClose) {
      if (
        !runtimeStatus.enrolled ||
        trackingPausedByUser ||
        unpaidPauseActive ||
        isQuitting
      ) {
        lastObservedSystemIdleSeconds = null;
        lastObservedOperatingSystemIdleSeconds = null;
        return;
      }
      const idleSeconds = observedIdleSeconds();
      const previousSystemIdleSeconds = lastObservedSystemIdleSeconds;
      lastObservedSystemIdleSeconds = idleSeconds;
      if (inputResumedAfterIdle(idleSeconds, previousSystemIdleSeconds)) {
        resumeAfterIdleSessionClose();
      }
      return;
    }
    if (
      !runtimeStatus.enrolled ||
      !hasTrackingSession() ||
      runtimeStatus.trackingPaused ||
      unpaidPauseActive ||
      !["starting", "active", "idle"].includes(runtimeStatus.trackingStatus)
    ) {
      lastObservedSystemIdleSeconds = null;
      lastObservedOperatingSystemIdleSeconds = null;
      return;
    }

    const operatingSystemIdleSeconds = powerMonitor.getSystemIdleTime();
    const idleSeconds = observedIdleSeconds(operatingSystemIdleSeconds);
    const previousSystemIdleSeconds = lastObservedSystemIdleSeconds;
    const previousOperatingSystemIdleSeconds =
      lastObservedOperatingSystemIdleSeconds;
    lastObservedOperatingSystemIdleSeconds = operatingSystemIdleSeconds;
    lastObservedSystemIdleSeconds = idleSeconds;
    if (runtimeStatus.trackingStatus === "idle" && idleReturnVerification) {
      if (
        automaticIdleReturnAction({
          trackingStatus: runtimeStatus.trackingStatus,
          immediateInputDetected: false,
          confirmationAccepted: true,
          sustainedInputConfirmed: false,
        }) === "resume"
      ) {
        const verification = idleReturnVerification;
        void finishAutomaticIdleAfterVerification(verification);
      }
      return;
    }
    if (savedBreakCover && runtimeStatus.trackingStatus !== "idle") {
      savedBreakCover = null;
    }
    if (savedBreakCover && trackingNowMs() >= savedBreakCover.endsAtMs) {
      // The saved minutes are used up; from here it is ordinary idle.
      savedBreakCover = null;
      if (!activeMeeting) showIdleStartedReview();
    }
    const insideScheduledBreak = isInsideScheduledBreak(trackingNowDate());
    if (
      hasReachedIdleThreshold(
        idleSeconds,
        insideScheduledBreak,
        trackingConfig.idle_threshold_minutes,
      ) &&
      runtimeStatus.trackingStatus !== "idle" &&
      !withinIdleResumeGrace(idleResumedAt, trackingNowMs())
    ) {
      recalculateWorkedTime();
      idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
      eligibleIdleSecondsBeforeCurrentIdle = runtimeStatus.eligibleIdleSeconds;
      idleWallClockStartedAt = trackingNowMs();
      clearIdleReturnVerification();
      lastHandledIdleReturnInputAt =
        inputIntegrityMonitor.latestRealInputAt() ?? trackingElapsedMs();
      automaticIdleStartedDuringBreak = insideScheduledBreak;
      runtimeStatus.locallyEndedIdleAt = null;
      const startPromise = sendStateEvent("idle_started", "idle");
      automaticIdleStartPromise = startPromise;
      void startPromise.finally(() => {
        if (automaticIdleStartPromise === startPromise) {
          automaticIdleStartPromise = null;
        }
      });
      if (activeMeeting) {
        // Meeting Mode: inactivity during a bounded meeting is not an ordinary
        // idle episode. Record the state silently (evidence is preserved and the
        // backend reclassifies approved meeting time) without an idle popup.
      } else if (insideScheduledBreak) {
        // Idle during a scheduled break is expected and paid: keep the quiet
        // notification and suppress the accountable-idle review popup.
        showIdleStartedNotification();
      } else if (savedBreakSecondsLeft() > 0) {
        // Saved break minutes pay for this idle (the server spends them in time
        // order), so there is nothing to review until they run out.
        const seconds = savedBreakSecondsLeft();
        const startedAtMs = idleWallClockStartedAt ?? trackingNowMs();
        savedBreakCover = { startedAtMs, endsAtMs: startedAtMs + seconds * 1000 };
        showSavedBreakNotification(seconds);
      } else {
        // Show the review the instant idle begins, not on input return.
        showIdleStartedReview();
      }
    } else if (
      automaticIdleReturnAction({
        trackingStatus: runtimeStatus.trackingStatus,
        immediateInputDetected: immediateIdleReturnInputDetected(
          // Saved-break/meeting returns resume without a confirmation dialog.
          // Use the same trusted inactivity clock that detected the absence:
          // Windows stuck at zero may open an ordinary return review, but must
          // never silently confirm presence or renew the work grace period.
          activeMeeting || savedBreakCover ? idleSeconds : operatingSystemIdleSeconds,
          activeMeeting || savedBreakCover
            ? previousSystemIdleSeconds
            : previousOperatingSystemIdleSeconds,
        ),
        confirmationAccepted: false,
        sustainedInputConfirmed: false,
      }) === "review"
    ) {
      if (activeMeeting) {
        // Real input during Meeting Mode ends the silent idle evidence without
        // opening the ordinary review popup. This preserves genuine activity
        // inside the meeting for either approval or rejection accounting.
        void resumeAutomaticIdle();
      } else if (savedBreakCover) {
        // Back within the saved break minutes: all of it was paid, so resume
        // without asking.
        savedBreakCover = null;
        void resumeAutomaticIdle();
      } else {
        showAutomaticIdleReturnReview();
      }
    }
  }, 250);
}

function applicationDisplayName(processName: string) {
  const normalized = processName
    .trim()
    .replace(/\.exe$/i, "")
    .toLowerCase();
  const knownApplications: Record<string, string> = {
    chrome: "Google Chrome",
    msedge: "Microsoft Edge",
    firefox: "Mozilla Firefox",
    brave: "Brave",
    opera: "Opera",
    vivaldi: "Vivaldi",
    code: "Visual Studio Code",
    devenv: "Visual Studio",
    winword: "Microsoft Word",
    excel: "Microsoft Excel",
    powerpnt: "Microsoft PowerPoint",
    outlook: "Microsoft Outlook",
    teams: "Microsoft Teams",
    "ms-teams": "Microsoft Teams",
    slack: "Slack",
    explorer: "File Explorer",
    notepad: "Notepad",
    photoshop: "Adobe Photoshop",
    acrobat: "Adobe Acrobat",
  };
  return (
    knownApplications[normalized] ??
    normalized
      .split(/[-_.\s]+/)
      .filter(Boolean)
      .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
      .join(" ")
  );
}

function siteDomainFromAddress(address: string | null | undefined) {
  const value = address?.trim();
  if (!value || /\s/.test(value)) {
    return null;
  }
  try {
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
      ? value
      : `https://${value}`;
    const parsed = new URL(candidate);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return null;
    }
    return parsed.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

async function readForegroundActivity(): Promise<ForegroundActivity | null> {
  if (process.platform !== "win32") {
    return null;
  }
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        FOREGROUND_WINDOW_POWERSHELL,
      ],
      {
        encoding: "utf8",
        timeout: 5_000,
        windowsHide: true,
        maxBuffer: 64 * 1024,
      },
    );
    const output = String(stdout).trim();
    if (!output) {
      return null;
    }
    const metadata = JSON.parse(output) as {
      processName?: unknown;
      url?: unknown;
    };
    if (
      typeof metadata.processName !== "string" ||
      !metadata.processName.trim()
    ) {
      return null;
    }
    const processName = metadata.processName.trim().slice(0, 120);
    return {
      processName,
      applicationName: applicationDisplayName(processName).slice(0, 160),
      siteDomain:
        typeof metadata.url === "string"
          ? (siteDomainFromAddress(metadata.url)?.slice(0, 253) ?? null)
          : null,
    };
  } catch (error) {
    log.debug("Foreground application could not be read", error);
    return null;
  }
}

function sameForegroundActivity(
  left: ForegroundActivitySegment,
  right: ForegroundActivity,
) {
  return (
    left.processName === right.processName &&
    left.applicationName === right.applicationName &&
    left.siteDomain === right.siteDomain
  );
}

async function uploadForegroundActivitySegment(
  segment: ForegroundActivitySegment,
  endedAtMs: number,
) {
  const context = captureSyncContext();
  const owner =
    segment.owner === undefined ? (context?.owner ?? null) : segment.owner;
  const effectiveEnd = Math.max(segment.startedAt + 1_000, endedAtMs);
  const durationSeconds = Math.max(
    1,
    Math.min(300, Math.round((effectiveEnd - segment.startedAt) / 1_000)),
  );
  const eventId = randomUUID();
  const eventTimestamp = new Date(segment.startedAt).toISOString();
  const payload = {
    application_name: segment.applicationName,
    process_name: segment.processName,
    site_domain: segment.siteDomain,
    ended_at: new Date(effectiveEnd).toISOString(),
    duration_seconds: durationSeconds,
  };
  // Durable BEFORE the network send, like sendStateEvent (J1/J2): the foreground
  // evidence survives a kill/deadline during the attempt and is ordered ahead of a
  // finalization End. Reserve direct delivery before enqueueing so the immediate
  // queue worker cannot send this row concurrently.
  const queueEndpoint = `/agent/sessions/${segment.sessionId}/events`;
  const queuePayload = {
    event_id: eventId,
    event_type: "foreground_activity",
    event_timestamp: eventTimestamp,
    payload,
  };
  const generation = enrollmentGeneration;
  const uploadKey = `${syncOwnerKey(owner)}:${eventId}`;
  inFlightPendingEventUploads.add(uploadKey);
  let durable = false;
  try {
    enqueuePendingEvent({
      id: eventId,
      method: "POST",
      endpoint: queueEndpoint,
      owner,
      payload: queuePayload,
      idempotencyKey: eventId,
    });
    durable = true;
    if (
      !context ||
      syncOwnerKey(owner) !== syncOwnerKey(context.owner) ||
      !syncContextIsCurrent(context) ||
      queueBackpressure.remainingMs() > 0 ||
      hasPendingEventsForSession(segment.sessionId, eventId)
    ) return;
    await sendActivityEvent(
      {
        sessionId: segment.sessionId,
        eventId,
        eventType: "foreground_activity",
        eventTimestamp,
        payload,
      },
      context,
    );
    if (generation !== enrollmentGeneration || !syncContextIsCurrent(context)) return;
    markPendingEventUploaded(eventId);
  } catch (error) {
    if (!durable) throw error;
    if (context && generation === enrollmentGeneration && syncContextIsCurrent(context)) {
      markPendingEventFailed(eventId, 0, queueBackpressure.defer(error) ?? undefined);
    }
    // Already durably queued above; leave it for ordered retry.
    log.warn(
      "Foreground application segment was queued for sync",
      safeErrorForLog(error),
    );
  } finally {
    inFlightPendingEventUploads.delete(uploadKey);
    if (durable) requestImmediateQueueSync();
  }
}

async function flushForegroundActivitySegment(endedAtMs = trackingNowMs()) {
  const segment = foregroundActivitySegment;
  foregroundActivitySegment = null;
  if (!segment) {
    // No buffered segment: leave any already-outstanding delivery tracked so a
    // repeated cleanup cannot replace a pending predecessor with a resolved
    // empty flush (G1). The finalization path still awaits it.
    return;
  }
  const upload = uploadForegroundActivitySegment(
    segment,
    Math.max(segment.lastObservedAt, endedAtMs),
  );
  // Register every foreground delivery — regardless of which caller (periodic
  // tick, timer teardown, or max-segment rotation) started it — so a
  // finalization path (Quit / Stop / sign-out) can order its session End behind
  // ALL outstanding uploads, not just the most recent cleanup flush (G1). Chain
  // onto any prior pending flush so concurrent deliveries are all awaited.
  const predecessor = pendingForegroundActivityFlush;
  const tracked = (async () => {
    if (predecessor) {
      try {
        await predecessor;
      } catch {
        // A failed predecessor enqueues its own durable row; ignore here so the
        // chain still resolves and End ordering can proceed.
      }
    }
    await upload;
  })();
  pendingForegroundActivityFlush = tracked;
  // Clear the shared tracker only when the ENTIRE chain (this upload AND every
  // predecessor it waits on) has settled — never when just this newest upload
  // finishes. Otherwise a newer, faster delivery completing first would null the
  // tracker while an older upload is still in flight, letting End overtake it
  // (H2). The identity comparison ensures an older completion cannot clear a
  // tracker that a newer flush already replaced.
  void tracked.finally(() => {
    if (pendingForegroundActivityFlush === tracked) {
      pendingForegroundActivityFlush = null;
    }
  });
  // Resolve this call once THIS segment's own upload is done, so a periodic tick
  // that flushed it is not blocked behind unrelated older predecessors; the
  // finalization paths await the whole chain via the tracker instead.
  await upload;
}

async function foregroundActivityTick() {
  if (foregroundActivityTickRunning) {
    return;
  }
  foregroundActivityTickRunning = true;
  try {
    const sessionId = currentSessionId;
    const generation = enrollmentGeneration;
    const owner = activeSyncOwner();
    const shouldCapture =
      Boolean(sessionId) &&
      runtimeStatus.enrolled &&
      !runtimeStatus.trackingPaused &&
      runtimeStatus.trackingStatus === "active";
    if (!shouldCapture || !sessionId) {
      await flushForegroundActivitySegment();
      return;
    }

    const activity = await readForegroundActivity();
    if (
      generation !== enrollmentGeneration ||
      syncOwnerKey(owner) !== syncOwnerKey(activeSyncOwner())
    )
      return;
    const observedAt = trackingNowMs();
    if (
      !foregroundActivityTimer ||
      currentSessionId !== sessionId ||
      runtimeStatus.trackingPaused ||
      runtimeStatus.trackingStatus !== "active"
    ) {
      await flushForegroundActivitySegment(observedAt);
      return;
    }
    if (!activity) {
      await flushForegroundActivitySegment(observedAt);
      return;
    }

    if (
      foregroundActivitySegment &&
      foregroundActivitySegment.sessionId === sessionId &&
      sameForegroundActivity(foregroundActivitySegment, activity)
    ) {
      foregroundActivitySegment.lastObservedAt = observedAt;
      if (
        observedAt - foregroundActivitySegment.startedAt >=
        FOREGROUND_SEGMENT_MAX_MS
      ) {
        await flushForegroundActivitySegment(observedAt);
        if (
          generation !== enrollmentGeneration ||
          currentSessionId !== sessionId
        )
          return;
        foregroundActivitySegment = {
          ...activity,
          owner,
          sessionId,
          startedAt: observedAt,
          lastObservedAt: observedAt,
        };
      }
      return;
    }

    await flushForegroundActivitySegment(observedAt);
    if (generation !== enrollmentGeneration || currentSessionId !== sessionId)
      return;
    foregroundActivitySegment = {
      ...activity,
      owner,
      sessionId,
      startedAt: observedAt,
      lastObservedAt: observedAt,
    };
  } finally {
    foregroundActivityTickRunning = false;
  }
}

function startForegroundActivityMonitoring() {
  if (foregroundActivityTimer || process.platform !== "win32") {
    return;
  }
  foregroundActivityTimer = setInterval(
    () => void foregroundActivityTick(),
    FOREGROUND_SAMPLE_INTERVAL_MS,
  );
  void foregroundActivityTick();
}

async function heartbeatTick(options: { refreshMetadata?: boolean } = {}) {
  const sessionId = currentSessionId;
  const generation = enrollmentGeneration;
  const context = captureSyncContext();
  if (!sessionId || !context || !runtimeStatus.enrolled || trackingPausedByUser || isPromotingLocalTrackingSessions) return;
  const key = `${generation}:${syncOwnerKey(context.owner)}:${sessionId}`;
  await heartbeatDelivery.run(key, async () => {
    // A waiting checkpoint must never run against a newer task or account.
    if (generation !== enrollmentGeneration || currentSessionId !== sessionId || !syncContextIsCurrent(context)) return;
    await heartbeatTickOnce(options);
  });
}

async function heartbeatTickOnce(options: { refreshMetadata?: boolean } = {}) {
  if (
    !currentSessionId ||
    !runtimeStatus.enrolled ||
    isPromotingLocalTrackingSessions ||
    trackingPausedByUser
  ) {
    return;
  }

  const sessionId = currentSessionId;
  const requestEnrollmentGeneration = enrollmentGeneration;
  recalculateWorkedTime();
  const eventId = randomUUID();
  const { status, stateSnapshot } = trackingStateCheckpoint({
    sessionId, trackingStatus: runtimeStatus.trackingStatus,
    manualPauseActive: unpaidPauseActive, screenLocked, systemSleeping,
  });
  const integrityObservation = inputIntegrityObservation();
  const syncHealth = syncStorageEvidence(trackingSyncSnapshot(runtimeStatus.deviceId, localTrackingSessionId), screenshotCleanupReport);
  const observation = idleObservationSnapshot();
  const payload = {
    event_id: eventId,
    timestamp: trackingNowDate().toISOString(),
    status,
    idle_seconds: runtimeStatus.idleSeconds,
    active_seconds: runtimeStatus.activeSeconds,
    agent_version: runtimeStatus.agentVersion,
    input_integrity: integrityObservation ?? null,
    state_snapshot: stateSnapshot,
    sync_health: syncHealth,
    ...observation,
  };

  const retainCheckpoint = () => enqueuePendingEvent({
    id: eventId,
    method: "POST",
    endpoint: `/agent/sessions/${sessionId}/heartbeat`,
    payload,
    idempotencyKey: eventId,
  });
  if (queueBackpressure.remainingMs() > 0) {
    // Keep the observation durably without making the live timer bypass a
    // Retry-After that the outbox is already honoring. Its scoped wakeup drains it.
    retainCheckpoint();
    rebuildTrayMenu();
    return;
  }

  try {
    const result = await sendHeartbeat({
      sessionId,
      eventId,
      timestamp: payload.timestamp,
      status,
      idleSeconds: runtimeStatus.idleSeconds,
      activeSeconds: runtimeStatus.activeSeconds,
      counterDate: activeCounterDate ?? localDateKey(),
      agentVersion: runtimeStatus.agentVersion,
      inputIntegrity: integrityObservation,
      stateSnapshot,
      syncHealth,
      observation,
    });
    if (
      !sessionSnapshotIsApplicable({
        requestSessionId: sessionId,
        currentSessionId,
        requestEnrollmentGeneration,
        currentEnrollmentGeneration: enrollmentGeneration,
      })
    ) {
      // A task switch, logout, or re-enrollment changed the current session
      // while this heartbeat was in flight. Discard the stale snapshot so it
      // cannot revert the newer session's id, counters, start time, task, or
      // pause state. Connectivity is still proven by the response.
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      log.info("Discarded a heartbeat response for a superseded session", {
        requestSessionId: sessionId,
      });
      return;
    }
    if (result.ignore_reason === "tracking_moved_to_another_device") {
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      handleTrackingMovedToAnotherDevice(
        result.moved_to_device_name ?? "another device",
      );
      return;
    }
    const serverClosedDuringNonWorking = shouldWaitForInputBeforeRestart(
      status,
      Boolean(result.session.ended_at) ||
        result.session.status === "ended" ||
        result.session.status === "offline",
    );
    const latestLocalStatus = runtimeStatus.trackingStatus;
    syncRuntimeFromSession(result.session);
    applyWorkdayState(result.workday, result.session.active_seconds);
    if (serverClosedDuringNonWorking) {
      waitForInputAfterIdleSessionClose(status);
    } else {
      // Keep the locally-known status authoritative over a stale server echo,
      // so a heartbeat cannot bounce an active session back to idle while the
      // server is still catching up to a just-sent transition.
      const reconciledStatus = reconcileTrackingStatusAfterSync({
        postedStatus: status,
        localStatusBeforeSync: systemSleeping
          ? "sleeping"
          : screenLocked ? "locked" : latestLocalStatus,
        sessionEndedServerSide:
          Boolean(result.session.ended_at) ||
          result.session.status === "ended" ||
          result.session.status === "offline",
      });
      if (reconciledStatus !== null) {
        runtimeStatus.trackingStatus = reconciledStatus;
      }
    }
    applyPauseState(result.pause);
    applyUpdateRequired(result.update_required === true);
    if (
      options.refreshMetadata !== false &&
      trackingNowMs() - lastFullSummaryRefreshAt > 60 * 1000
    ) {
      lastFullSummaryRefreshAt = trackingNowMs();
      await refreshWorkedTodayTotal();
    }
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    // Spec 013: a survey/check-in page is waiting for this device to pause
    // screenshots; fetch the pause now instead of at the next 30 s poll. Only
    // after the snapshot and status are applied, and isolated: a pause problem
    // must never cost this heartbeat's time update or change connection status.
    try {
      if (heartbeatAsksForPausePoll(result)) void capturePause.poll();
    } catch (error) {
      log.warn("Could not start the screenshot pause check after a heartbeat", safeErrorForLog(error));
    }
    // Spec 022: an exam is in progress; check whether idle prompts must wait.
    try {
      if (heartbeatAsksForExamHoldPoll(result)) void examHold.poll();
    } catch (error) {
      log.warn("Could not start the exam hold check after a heartbeat", safeErrorForLog(error));
    }
    if (!currentSessionId) {
      if (serverClosedDuringNonWorking) {
        log.info(
          "The server closed the inactive session; waiting for fresh input before tracking again",
        );
      } else {
        log.info(
          "The server closed the current session; starting a fresh session automatically",
        );
        scheduleAutomaticTrackingRestart(1_000);
      }
    }
  } catch (error) {
    runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
      apiResponseStatus(error),
    );
    if (
      !sessionSnapshotIsApplicable({
        requestSessionId: sessionId,
        currentSessionId,
        requestEnrollmentGeneration,
        currentEnrollmentGeneration: enrollmentGeneration,
      })
    ) {
      // A task switch, logout, or re-enrollment replaced the current session
      // while this heartbeat was in flight. A stale error for the OLD session —
      // a 404, or an identity mismatch — must never clear the newer session's
      // identity/start time, reset enrollment, or schedule a spurious restart.
      // The failed request still yielded a connection-status update above; the
      // superseded snapshot is otherwise discarded, exactly like the success path.
      log.info("Discarded a heartbeat error for a superseded session", {
        requestSessionId: sessionId,
      });
      return;
    }
    if (isDeviceIdentityMismatch(error)) {
      resetForDeviceReenrollment();
      log.warn(
        "Device identity mismatch; local enrollment was cleared",
        safeErrorForLog(error),
      );
      return;
    }
    const sessionNotFound =
      axios.isAxiosError(error) && error.response?.status === 404;
    if (sessionNotFound) {
      // The server no longer knows this session (for example after a restart
      // or an administrative close). Do not keep retrying a dead heartbeat
      // forever; clear it and let the automatic-start flow create a fresh
      // session while preserving the local tracking state.
      currentSessionId = null;
      runtimeStatus.sessionStartedAt = null;
      beginLocalTrackingSession();
      scheduleAutomaticTrackingRestart(1_000);
    } else {
      retainCheckpoint();
    }
    log.warn("Heartbeat failed", safeErrorForLog(error));
    queueBackpressure.defer(error);
  } finally {
    if (
      options.refreshMetadata !== false &&
      trackingNowMs() - lastMetadataRefreshAt > 60 * 1000
    ) {
      lastMetadataRefreshAt = trackingNowMs();
      void refreshTrackingConfig();
      void refreshTasks();
    }
    rebuildTrayMenu();
  }
}

/**
 * The employee started tracking on another of their computers, and the server
 * ended this one's session. Stop here like a manual stop: restarting on our own
 * would take the workday back from the computer they are actually using. Resume
 * on this computer moves tracking back.
 */
function handleTrackingMovedToAnotherDevice(deviceName: string) {
  log.info("Tracking moved to another device; this device stops tracking", {
    deviceName,
  });
  recalculateWorkedTime();
  closeActiveLocalTrackingSession(trackingNowDate().toISOString(), "moved_to_other_device");
  currentSessionId = null;
  runtimeStatus.sessionStartedAt = null;
  waitingForInputAfterIdleSessionClose = false;
  freshSessionStartPromptActive = false;
  trackingPausedByUser = true;
  runtimeStatus.trackingPaused = true;
  runtimeStatus.trackingStatus = "paused";
  runtimeStatus.trackingMovedToDevice = deviceName;
  if (runtimeStatus.lastIdleAlert) setIdleAlertAttention(false);
  saveTrackingPreferences();
  if (Notification.isSupported()) {
    new Notification({
      title: "Khaliduo is tracking on another computer",
      body: `You started work on ${deviceName}, so this computer stopped tracking. Press Resume here to track on this computer instead.`,
      icon: getAppIconPath(),
    }).show();
  }
  notifyRendererStatus();
  rebuildTrayMenu();
}

function automaticTrackingIsExpected() {
  return (
    runtimeStatus.enrolled &&
    !trackingPausedByUser &&
    !unpaidPauseActive &&
    !waitingForInputAfterIdleSessionClose &&
    !freshSessionStartPromptActive &&
    !isQuitting
  );
}

function scheduleAutomaticTrackingRestart(delayMs = 1_000) {
  if (
    !automaticTrackingIsExpected() ||
    currentSessionId ||
    automaticTrackingRetryTimer
  ) {
    return;
  }
  if (!localTrackingSessionId) {
    runtimeStatus.trackingStatus = "starting";
  }
  automaticTrackingRetryTimer = setTimeout(
    () => {
      automaticTrackingRetryTimer = null;
      void startTrackingAutomatically();
    },
    Math.max(0, delayMs),
  );
}

function startTrackingWatchdog() {
  if (trackingWatchdogTimer) {
    return;
  }
  trackingWatchdogTimer = setInterval(() => {
    if (!currentSessionId && automaticTrackingIsExpected()) {
      scheduleAutomaticTrackingRestart(1_000);
    }
  }, 15_000);
}

function startTimers() {
  if (lastDurationTickAt === null) {
    lastDurationTickAt = trackingElapsedMs();
  }
  if (!durationTimer) {
    durationTimer = setInterval(recalculateWorkedTime, 1000);
  }
  if (!heartbeatTimer) {
    const parsedHeartbeatSeconds = Number(
      process.env.HEARTBEAT_INTERVAL_SECONDS ?? "10",
    );
    // A malformed env value (NaN) would make Math.max(10, NaN) === NaN, and
    // setInterval(fn, NaN) fires as fast as the loop allows, hammering the API.
    const heartbeatSeconds = Number.isFinite(parsedHeartbeatSeconds)
      ? parsedHeartbeatSeconds
      : 10;
    heartbeatTimer = setInterval(
      () => void heartbeatTick(),
      Math.max(10, heartbeatSeconds) * 1000,
    );
  }
  startIdleMonitor();
  startForegroundActivityMonitoring();
  startScreenshotMonitoring();
  startTrackingWatchdog();
}

function startScreenshotMonitoring() {
  scheduleNextScreenshot();
  if (!syncTimer) {
    syncTimer = setInterval(() => void syncPendingQueues(), 15_000);
  }
}

function clearRuntimeTimers() {
  lastDurationTickAt = null;
  queueBackpressure.clear();
  if (immediateQueueSyncTimer) clearTimeout(immediateQueueSyncTimer);
  immediateQueueSyncTimer = null;
  pendingQueueSyncRequested = false;
  pendingQueueForceRequested = false;
  if (foregroundActivityTimer) {
    clearInterval(foregroundActivityTimer);
    foregroundActivityTimer = null;
  }
  // Flush any buffered foreground segment. flushForegroundActivitySegment now
  // registers its own upload into pendingForegroundActivityFlush (chaining onto
  // an already in-flight delivery started by the periodic tick), so a
  // finalization path can order End behind every outstanding upload rather than
  // this one cleanup flush overwriting an in-flight predecessor (G1).
  void flushForegroundActivitySegment();
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (durationTimer) {
    clearInterval(durationTimer);
    durationTimer = null;
  }
  if (idleTimer) {
    clearInterval(idleTimer);
    idleTimer = null;
  }
  if (screenshotTimer) {
    clearTimeout(screenshotTimer);
    screenshotTimer = null;
  }
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
  if (automaticTrackingRetryTimer) {
    clearTimeout(automaticTrackingRetryTimer);
    automaticTrackingRetryTimer = null;
  }
  if (trackingWatchdogTimer) {
    clearInterval(trackingWatchdogTimer);
    trackingWatchdogTimer = null;
  }
}

function invalidateInFlightScreenshotCaptures() {
  // Cancel any capture that is currently awaiting foreground detection or screen
  // acquisition. Called the instant capture eligibility is lost.
  screenshotCaptureGeneration += 1;
}

function screenshotCaptureBlockReason(): string | null {
  // Device sign-out is a stronger gate than the enrolled-but-stopped screenshot
  // policy: the instant sign-out begins, no new capture may be acquired even
  // though enrollment is briefly still true while final delivery drains (D6).
  if (isSigningOut) return "signing_out";
  if (!runtimeStatus.enrolled) return "device_not_enrolled";
  if (!trackingConfig.screenshot_enabled) return "capture_disabled";
  if (freshSessionStartPromptActive) return "work_start_not_confirmed";
  // The employee's manual unpaid Pause blocks capture. Sign-out/stop and paid
  // pauses also set trackingPaused, but screenshot monitoring is an independent
  // company policy and intentionally keeps capturing there, so this checks the
  // narrow unpaid-pause flag rather than the generic paused state.
  if (unpaidPauseActive) return "tracking_paused";
  // Battery power no longer pauses capture; the power source is only reported.
  // Physical lock/sleep is tracked independently of the work-intent status. A
  // deliberately stopped session keeps trackingStatus at "paused" across a
  // lock/unlock cycle, so eligibility must consult the physical flags — which
  // unlock/resume always clear — rather than the stale work status (D5).
  if (screenLocked) return "screen_locked";
  if (systemSleeping) return "system_sleeping";
  const systemIdleSeconds = observedIdleSeconds();
  if (
    !trackingConfig.capture_during_idle &&
    (runtimeStatus.trackingStatus === "idle" ||
      hasReachedIdleThreshold(
        systemIdleSeconds,
        false,
        trackingConfig.idle_threshold_minutes,
      ))
  ) {
    return "no_user_activity";
  }
  return null;
}

async function refreshTrackingConfig() {
  if (!runtimeStatus.enrolled || isRefreshingTrackingConfig) {
    return;
  }
  isRefreshingTrackingConfig = true;
  const requestGeneration = enrollmentGeneration;
  try {
    const previousPolicy = JSON.stringify(runtimeStatus.requestPolicy);
    const previousEmployeeName = runtimeStatus.employeeName;
    const previousEmployeeEmail = runtimeStatus.employeeEmail;
    const rawConfig = await getAgentConfig();
    // A config/employee response that returns after logout / re-enrollment must
    // not repopulate the signed-out or newer identity's policy and profile (D4).
    if (enrollmentGeneration !== requestGeneration || !runtimeStatus.enrolled) {
      return;
    }
    const nextConfig = normalizeTrackingConfig(rawConfig);
    if (rawConfig.employee) {
      runtimeStatus.employeeName = rawConfig.employee.name;
      runtimeStatus.employeeEmail = rawConfig.employee.email;
    }
    runtimeStatus.requestPolicy = rawConfig.request_policy ?? null;
    saveTrackingPreferences();
    const requestPolicyChanged =
      previousPolicy !== JSON.stringify(runtimeStatus.requestPolicy);
    const employeeChanged =
      previousEmployeeName !== runtimeStatus.employeeName ||
      previousEmployeeEmail !== runtimeStatus.employeeEmail;
    const screenshotScheduleChanged =
      nextConfig.screenshot_enabled !== trackingConfig.screenshot_enabled ||
      nextConfig.screenshot_interval_minutes !==
        trackingConfig.screenshot_interval_minutes ||
      nextConfig.screenshots_per_interval !==
        trackingConfig.screenshots_per_interval;

    trackingConfig = nextConfig;
    lastMetadataRefreshAt = trackingNowMs();

    if (screenshotScheduleChanged) {
      if (screenshotTimer) {
        clearTimeout(screenshotTimer);
        screenshotTimer = null;
      }
      screenshotQueue = [];
      screenshotWindowEndsAt = null;
      scheduleNextScreenshot();
    }
    if (requestPolicyChanged) {
      await refreshWorkedTodayTotal();
    }
    if (requestPolicyChanged || employeeChanged || screenshotScheduleChanged) {
      notifyRendererStatus();
      rebuildTrayMenu();
    }
  } catch (error) {
    log.warn("Failed to refresh tracking config", safeErrorForLog(error));
  } finally {
    isRefreshingTrackingConfig = false;
  }
}

async function captureAndUploadScreenshot() {
  // Skipped, not blurred or queued; not reported, so the skip cannot show who is answering.
  if (capturePause.isPaused()) return log.info("Screenshot skipped", { reason: "privacy_pause" });
  await refreshStorageBudget();
  const storage = currentStorageHealth();
  const blockReason = screenshotCaptureBlockReason() ??
    (storage.state === "paused" ? "storage_budget_exhausted" : storage.state === "unavailable" ? "storage_check_unavailable" : null);
  if (blockReason) {
    log.info("Screenshot skipped", { reason: blockReason });
    if (runtimeStatus.enrolled) {
      try {
        await reportScreenshotSkip({
          eventId: randomUUID(),
          sessionId: currentSessionId,
          occurredAt: trackingNowDate().toISOString(),
          reason: blockReason,
          powerSource: onAcPower ? "ac" : "battery",
          trackingStatus: runtimeStatus.trackingStatus,
        });
      } catch (error) {
        log.warn(
          "Failed to report screenshot skip reason",
          safeErrorForLog(error),
        );
      }
    }
    return;
  }

  // Freeze the capture-time identity and eligibility generation. Every async
  // step below is re-validated against these so a Pause / lock / sleep / logout
  // / power change that lands mid-capture cancels the image instead of
  // uploading work captured after the employee stopped.
  const captureGeneration = screenshotCaptureGeneration;
  const captureEnrollmentGeneration = enrollmentGeneration;
  const captureContext = captureSyncContext();
  if (!captureContext) return;
  // Freeze the capture-time session identity so every display in this capture —
  // and any later queued upload — references the session that was active when
  // the pixels were taken, never whichever session becomes current later. When
  // tracking is local-only (offline), record the local session id so the upload
  // can resolve it to the recovered server session after promotion.
  const captureSessionId = currentSessionId;
  const captureLocalSessionId = currentSessionId
    ? null
    : localTrackingSessionId;
  const captureRemainsAllowed = () =>
    !capturePause.isPaused() &&
    enrollmentGeneration === captureEnrollmentGeneration &&
    syncContextIsCurrent(captureContext) &&
    captureRemainsEligible({
      blockReasonNow: screenshotCaptureBlockReason(),
      generationAtStart: captureGeneration,
      currentGeneration: screenshotCaptureGeneration,
    });

  const activityAtCapture = await readForegroundActivity();
  if (!captureRemainsAllowed()) {
    log.info("Screenshot cancelled after foreground detection", {
      reason: screenshotCaptureBlockReason() ?? "eligibility_changed",
    });
    return;
  }
  const recentActivity =
    foregroundActivitySegment &&
    trackingNowMs() - foregroundActivitySegment.lastObservedAt <= 15_000
      ? foregroundActivitySegment
      : null;
  const protectWhatsApp = isWhatsAppScreenshotActivity(
    activityAtCapture ?? recentActivity,
  );
  if (protectWhatsApp) {
    log.info("Applying privacy protection to a WhatsApp screenshot");
  }

  const displays = screen.getAllDisplays();
  const maxThumbnailSize = displays.reduce(
    (size, display) => ({
      width: Math.max(size.width, display.size.width),
      height: Math.max(size.height, display.size.height),
    }),
    { width: 1, height: 1 },
  );
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: maxThumbnailSize,
  });
  if (sources.length === 0) {
    throw new Error("No screen sources were available.");
  }
  if (!captureRemainsAllowed()) {
    // Pixels were acquired, but eligibility was lost while acquiring them (e.g.
    // the employee paused, or the screen locked). Discard rather than upload or
    // queue an image captured after work stopped.
    log.info("Screenshot discarded after screen acquisition", {
      reason: screenshotCaptureBlockReason() ?? "eligibility_changed",
    });
    return;
  }

  const capturedAt = trackingNowDate().toISOString();
  let uploaded = 0;
  let queued = 0;
  let rejected = 0;
  // Resolve the session this capture belongs to before any upload. When tracking
  // is local-only (offline), the capture references a local session id; resolve
  // it to the recovered server session via the durable mapping so the DIRECT
  // upload path — not only queued replay — attaches the correct session. If the
  // local session has not been promoted yet, defer the image to the queue instead
  // of uploading it sessionless, which would permanently lose its association
  // (localSessionId is client-only and never reaches the backend). A capture with
  // no local session at all remains a legitimate sessionless enrolled-device
  // policy capture and uploads as before.
  let uploadSessionId = captureSessionId;
  let deferForSessionPromotion = false;
  if (!uploadSessionId && captureLocalSessionId) {
    const resolvedSessionId = getServerSessionIdForLocalSession(
      captureLocalSessionId,
    );
    if (resolvedSessionId) {
      uploadSessionId = resolvedSessionId;
    } else {
      deferForSessionPromotion = true;
    }
  }
  const staged: { metadata: ScreenshotMetadata; jpeg: Buffer }[] = [];
  for (const [index, source] of sources.entries()) {
    if (source.thumbnail.isEmpty()) {
      log.warn("Screen source was empty", {
        displayId: source.display_id,
        sourceName: source.name,
      });
      continue;
    }
    const screenshotId = randomUUID();
    const originalSize = source.thumbnail.getSize();
    const protectedThumbnail = protectWhatsApp
      ? source.thumbnail
          .resize({
            ...privacyBlurSampleSize(originalSize.width, originalSize.height),
            quality: "best",
          })
          .resize({
            width: originalSize.width,
            height: originalSize.height,
            quality: "best",
          })
      : source.thumbnail;
    const jpeg = protectedThumbnail.toJPEG(72);
    const checksum = createHash("sha256").update(jpeg).digest("hex");
    const size = protectedThumbnail.getSize();
    const metadata: ScreenshotMetadata = {
      owner: captureContext.owner,
      screenshotId,
      sessionId: uploadSessionId,
      localSessionId: captureLocalSessionId,
      capturedAt,
      width: size.width,
      height: size.height,
      fileSize: jpeg.length,
      mimeType: "image/jpeg",
      checksum,
      displayId: source.display_id || String(displays[index]?.id ?? index + 1),
      displayName: source.name || `Screen ${index + 1}`,
      displayCount: sources.length,
      powerSource: onAcPower ? "ac" : "battery",
      trackingStatus: runtimeStatus.trackingStatus,
    };

    staged.push({ metadata, jpeg });
  }
  // Check the whole multi-display batch before writing any payload. Reserve
  // manifest overhead too. A failed disk write still preserves recovery evidence.
  await refreshStorageBudget();
  if (!captureRemainsAllowed()) return;
  const incomingBytes = staged.reduce((bytes, item) => bytes + item.jpeg.length + 8192, 0);
  screenshotBatchBytes = incomingBytes;
  const admission = currentStorageHealth();
  if (admission.state === "paused" || admission.state === "unavailable") {
    log.warn("Screenshot batch skipped to preserve work-record storage", { reason: admission.label });
    notifyRendererStatus();
    return;
  }
  for (const { metadata, jpeg } of staged) {
    stageCapturedScreenshot(getPendingScreenshotDirectory(), metadata, jpeg, captureContext.owner);
  }
  // Persist the entire display batch before starting any network operation.
  // The immediate outbox wakeup must not race the foreground uploader for the
  // same durable capture. Lease the whole owned batch before the first await.
  const directUploadKeys = staged.map(({ metadata }) =>
    `${syncOwnerKey(captureContext.owner)}:${metadata.screenshotId}`);
  for (const key of directUploadKeys) inFlightScreenshotUploads.add(key);
  try {
    for (const { metadata, jpeg } of staged) {
      if (!captureRemainsAllowed()) return;
      const screenshotId = metadata.screenshotId;
      if (deferForSessionPromotion) {
        queued += 1;
        continue;
      }
      if (queueBackpressure.remainingMs() > 0) {
        queued += 1;
        continue;
      }

      try {
        await initiateScreenshot(metadata, captureContext);
        if (!captureRemainsAllowed()) return;
        await uploadScreenshot(screenshotId, jpeg, "image/jpeg", captureContext);
        if (!captureRemainsAllowed()) return;
        await completeScreenshot(
          {
            screenshotId,
            checksum: metadata.checksum,
            fileSize: jpeg.length,
          },
          captureContext,
        );
        if (!captureRemainsAllowed()) return;
        markPendingScreenshotUploaded(screenshotId);
        uploaded += 1;
      } catch (error) {
        if (!captureRemainsAllowed()) return;
        const responseStatus = apiResponseStatus(error);
        const permanentlyRejected = isPermanentScreenshotSyncFailure({
          responseStatus,
          apiErrorCode: apiErrorCode(error),
        });
        if (permanentlyRejected) {
          // The very first upload was permanently rejected (e.g. company capture
          // disabled). It will never be accepted, so retire the row and remove the
          // owned file now instead of leaving an orphan JPEG that no retry or
          // purge path would ever clean. It is NOT counted as "queued" so the
          // notification does not claim a rejected image is waiting to sync.
          markPendingScreenshotFailed(screenshotId, 0, true);
          rejected += 1;
        } else {
          // A transient/authentication failure keeps the image and metadata for a
          // later retry under the same identity.
          queueBackpressure.defer(error);
          queued += 1;
        }
        runtimeStatus.connectionStatus =
          connectionStatusAfterApiFailure(responseStatus);
        log.warn(
          permanentlyRejected
            ? "Screen capture permanently rejected and discarded"
            : "Screen capture queued for retry",
          {
            displayId: metadata.displayId,
            error: safeErrorForLog(error),
          },
        );
      }
    }

  } finally {
    for (const key of directUploadKeys) inFlightScreenshotUploads.delete(key);
    if (syncContextIsCurrent(captureContext)) requestImmediateQueueSync();
  }

  runtimeStatus.lastScreenshotAt = capturedAt;
  if (uploaded > 0)
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
  if (uploaded > 0) {
    runtimeStatus.connectionStatus = "online";
  } else if (
    queued > 0 &&
    runtimeStatus.lastSuccessfulSyncAt === null &&
    runtimeStatus.connectionStatus !== "online"
  ) {
    runtimeStatus.connectionStatus = "offline";
  }
  // Remove owned files/rows for any capture that was just permanently rejected
  // so a rejected JPEG never lingers on disk with no queue record.
  if (uploaded > 0 || rejected > 0) {
    cleanupTerminalScreenshotFiles();
  }
  rebuildTrayMenu();
  // Only announce captures that actually uploaded or are genuinely waiting to
  // sync. A permanently-rejected image is neither, so it is excluded here.
  if (uploaded + queued > 0) {
    showScreenshotCapturedNotification(uploaded, queued);
  }
  log.info("Display screenshots processed", {
    displays: sources.length,
    uploaded,
    queued,
    rejected,
  });
}

function showScreenshotCapturedNotification(uploaded: number, queued: number) {
  const waitingForSync = queued > 0;
  const title = waitingForSync ? "Screenshot saved" : "Screenshot captured";
  const body =
    queued > 0 && uploaded > 0
      ? "Some screens were uploaded. The rest are saved securely and waiting to sync."
      : queued > 0
        ? "The screenshot is saved securely on this device and waiting to sync."
        : "Khaliduo uploaded the screenshot to document your work and effort.";

  if (Notification.isSupported()) {
    const notification = new Notification({
      title,
      body,
      icon: path.join(__dirname, "..", "dist-khaliduo", "khaliduo-icon.png"),
      silent: true,
    });
    notification.on("click", () => showMainWindow());
    notification.show();
    return;
  }

  if (process.platform === "win32") {
    tray?.displayBalloon({ title, content: body, iconType: "info" });
  }
}

async function syncClosedLocalSessions() {
  if (!runtimeStatus.enrolled || !runtimeStatus.deviceId) return;
  const generation = enrollmentGeneration;
  const closed = getPendingLocalTrackingSessions(runtimeStatus.deviceId)
    .filter(row => row.endedAt && row.sessionId !== localTrackingSessionId
      && trackingNowMs() >= (closedSessionRecoveryRetryAt.get(row.sessionId) ?? 0))
    .slice(0, 2);
  for (const row of closed) {
    try {
      const recovered = await recoverClosedSession({
        offlineRecoveryId: row.sessionId,
        startedAt: row.startedAt,
        endedAt: recoveryEndTimestampIso(row.endedAt!, currentTimezone()),
        activeSeconds: row.activeSeconds,
        idleSeconds: row.idleSeconds,
        agentVersion: runtimeStatus.agentVersion,
        events: getLocalTrackingEvents(row.sessionId).map(event => ({
          event_id: event.id,
          event_type: event.eventType,
          event_timestamp: event.eventTimestamp,
        })),
      });
      if (generation !== enrollmentGeneration || !runtimeStatus.enrolled) return;
      markLocalTrackingSessionSynced(row.sessionId, undefined, recovered.session_id);
      closedSessionRecoveryRetryAt.delete(row.sessionId);
    } catch (error) {
      // In particular, an older API's 404 leaves the evidence on disk. Never
      // fall back to opening an historical session in the live start channel.
      log.warn("Closed offline work retained for a later background retry", safeErrorForLog(error));
      if (generation !== enrollmentGeneration || !runtimeStatus.enrolled) return;
      // Incomplete legacy evidence must not starve the rest of the archive.
      closedSessionRecoveryRetryAt.set(row.sessionId, trackingNowMs() + 5 * 60_000);
    }
  }
}

async function syncRetainedHeartbeatHistory(context: Parameters<typeof replayHeartbeatHistory>[2], stillCurrent: () => boolean) {
  const sessionId = currentSessionId;
  if (!sessionId || trackingNowMs() < (heartbeatHistoryRetryAt.get(sessionId) ?? 0)) return 0;
  const retained = getOwnedIgnoredHeartbeats(sessionId, 25);
  if (!retained.length) return 0;
  try {
    const records = retained.map(row => ({ row, payload: JSON.parse(row.payloadJson) as Record<string, unknown> }));
    const result = await replayHeartbeatHistory(sessionId, records.map(item => item.payload), context);
    if (!stillCurrent()) return 0;
    const accepted = new Set(result.accepted_event_ids);
    let delivered = 0;
    for (const { row, payload } of records) {
      if (accepted.has(String(payload.event_id))) {
        markPendingEventUploaded(row.id);
        delivered++;
      }
    }
    heartbeatHistoryRetryAt.set(sessionId, trackingNowMs() + (delivered ? 0 : 30_000));
    return delivered;
  } catch (error) {
    // Old/temporarily unavailable APIs leave the owned payloads on disk.
    if (stillCurrent()) {
      const retryDelayMs = queueBackpressure.defer(error);
      heartbeatHistoryRetryAt.set(sessionId, trackingNowMs() + (retryDelayMs ?? 30_000));
    }
    log.warn("Delayed checkpoints retained until history replay succeeds", safeErrorForLog(error));
    return 0;
  }
}

async function syncPendingQueuesOnce(forcePendingQueues: boolean) {
  void maintainScreenshotRetention();
  const generation = enrollmentGeneration;
  const context = captureSyncContext();
  if (!context) return;
  let delivered = 0;
  const stillCurrent = () =>
    generation === enrollmentGeneration &&
    runtimeStatus.enrolled &&
    syncContextIsCurrent(context);
  restoreScreenshotOutbox(getPendingScreenshotDirectory());
  await reconcileLegacySyncOwnership(context, stillCurrent, { force: forcePendingQueues });
  if (!stillCurrent()) return;
  await syncClosedLocalSessions();
  if (!stillCurrent()) return;
  delivered += await syncRetainedHeartbeatHistory(context, stillCurrent);
  if (!stillCurrent()) return;
  if (queueBackpressure.remainingMs() > 0) return delivered;
  const failedGroups = new Set<string>();
  const ownerPrefix = `${syncOwnerKey(context.owner)}:`;
  const blockedEventIds = new Set(
    [...inFlightPendingEventUploads]
      .filter((key) => key.startsWith(ownerPrefix))
      .map((key) => key.slice(ownerPrefix.length)),
  );
  for (const event of getDuePendingEvents(25, { force: forcePendingQueues, blockedEventIds })) {
    if (!stillCurrent()) return;
    const eventGroup = sessionGroupForEndpoint(event.endpoint);
    if (failedGroups.has(eventGroup)) {
      continue;
    }
    if (inFlightPendingEventUploads.has(`${syncOwnerKey(context.owner)}:${event.id}`)) {
      // A direct sender owns this predecessor. Block its whole session chain,
      // rather than letting Resume or End overtake an in-flight transition.
      failedGroups.add(eventGroup);
      continue;
    }
    try {
      const response = (await sendQueuedRequest(
        event.method,
        event.endpoint,
        JSON.parse(event.payloadJson) as Record<string, unknown>,
        context,
      )) as { ignored?: boolean } | null;
      if (!stillCurrent()) return;
      if (response?.ignored === true) {
        // The server accepted the request but ignored it (e.g. an event that
        // reached an already-closed session). Its payload may hold work that was
        // never applied, so DO NOT delete it — retain it durably for reconciliation
        // (markPendingEventIgnored moves it to a terminal, non-retried, non-purged
        // state). A logged warning alone is not recoverable evidence. Correct
        // causal ordering (see getDuePendingEvents / stopTrackingSession) is what
        // prevents an event from reaching a closed session in the first place.
        log.warn(
          "A replayed event was ignored by the server; retained for reconciliation",
          { endpoint: event.endpoint },
        );
        markPendingEventIgnored(event.id);
      } else {
        markPendingEventUploaded(event.id);
      }
      delivered++;
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    } catch (error) {
      if (!stillCurrent()) return;
      const responseStatus = apiResponseStatus(error);
      if (isAuthPendingEventSyncFailure(responseStatus)) {
        // The device token was rejected (invalid/expired/revoked). Never delete
        // recorded work for a repairable authentication failure — retain the row
        // and suspend the whole replay pass. Retrying with the same bad token is
        // futile and could storm the API; re-enrollment repairs delivery later,
        // and the backend still enforces session ownership so a re-enrolled
        // *different* identity cannot claim this backlog.
        markPendingEventFailed(event.id, event.attempts);
        runtimeStatus.connectionStatus =
          connectionStatusAfterApiFailure(responseStatus);
        log.warn(
          "Pending event replay blocked by authentication; queue retained",
          safeErrorForLog(error),
        );
        break;
      }
      const permanentlyRejected =
        isPermanentPendingEventSyncFailure(responseStatus);
      if (permanentlyRejected) {
        markPendingEventPermanentlyRejected(event.id, event.attempts);
      } else {
        // Connection and server failures must never erase recorded work.
        markPendingEventFailed(event.id, event.attempts, queueBackpressure.defer(error) ?? undefined);
        // The due list was selected before this delivery failed. Block later
        // members of the same causal chain for this pass so an End/Resume cannot
        // overtake the predecessor that was just moved into backoff.
        failedGroups.add(eventGroup);
      }
      // Any HTTP response proves that the API is reachable. Keep the agent
      // online while the rejected item remains pending for a later decision.
      runtimeStatus.connectionStatus =
        connectionStatusAfterApiFailure(responseStatus);
      log.warn("Pending event sync failed", safeErrorForLog(error));
      if (!permanentlyRejected) {
        // Avoid multiplying requests while the API is unavailable. A later
        // single-flight pass resumes from the durable local queue.
        if (queueBackpressure.remainingMs() > 0) return delivered;
        break;
      }
      continue;
    }
  }

  for (const screenshot of getDuePendingScreenshots(10, {
    force: forcePendingQueues,
  })) {
    if (!stillCurrent()) return;
    if (inFlightScreenshotUploads.has(`${syncOwnerKey(context.owner)}:${screenshot.screenshotId}`)) continue;
    let metadata: ScreenshotMetadata;
    let content: Buffer;
    try {
      metadata = JSON.parse(screenshot.metadataJson) as ScreenshotMetadata;
      content = fs.readFileSync(screenshot.filePath);
    } catch (error) {
      // A disk/antivirus lock may be temporary. Retain the row and its file for
      // retry or review, and continue to other items instead of erasing evidence.
      markPendingScreenshotFailed(screenshot.screenshotId, screenshot.attempts);
      log.warn(
        "Unreadable pending screenshot retained for retry and review",
        safeErrorForLog(error),
      );
      continue;
    }
    if (!metadata.sessionId && metadata.localSessionId) {
      // This screenshot was captured during local-only (offline) tracking.
      // Resolve its local session to the recovered server session via the
      // durable mapping written when the local session was promoted. Never
      // attach it to whichever session happens to be current now.
      const resolvedSessionId = getServerSessionIdForLocalSession(
        metadata.localSessionId,
      );
      if (!resolvedSessionId) {
        // The local session has not been promoted yet. Keep the screenshot
        // queued (with backoff) rather than uploading it sessionless or against
        // an unrelated session; a later pass resolves it after promotion.
        markPendingScreenshotFailed(
          screenshot.screenshotId,
          screenshot.attempts,
        );
        log.info("Deferred offline screenshot awaiting session promotion", {
          screenshotId: screenshot.screenshotId,
          localSessionId: metadata.localSessionId,
        });
        continue;
      }
      metadata = { ...metadata, sessionId: resolvedSessionId };
    }
    try {
      await initiateScreenshot(metadata, context);
      if (!stillCurrent()) return;
      await uploadScreenshot(
        screenshot.screenshotId,
        content,
        metadata.mimeType,
        context,
      );
      if (!stillCurrent()) return;
      await completeScreenshot(
        {
          screenshotId: screenshot.screenshotId,
          checksum: metadata.checksum,
          fileSize: metadata.fileSize,
        },
        context,
      );
      if (!stillCurrent()) return;
      // Mark terminal; the trailing cleanup removes the owned file and only then
      // retires the row, so a failed file delete never orphans the JPEG.
      markPendingScreenshotUploaded(screenshot.screenshotId);
      delivered++;
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    } catch (error) {
      if (!stillCurrent()) return;
      const responseStatus = apiResponseStatus(error);
      const permanentlyRejected = isPermanentScreenshotSyncFailure({
        responseStatus,
        apiErrorCode: apiErrorCode(error),
      });
      markPendingScreenshotFailed(
        screenshot.screenshotId,
        screenshot.attempts,
        permanentlyRejected,
        queueBackpressure.defer(error) ?? undefined,
      );
      runtimeStatus.connectionStatus =
        connectionStatusAfterApiFailure(responseStatus);
      log.warn("Pending screenshot sync failed", safeErrorForLog(error));
      if (!permanentlyRejected) {
        break;
      }
      // A server-rejected screenshot will never be accepted. Its 'dead' row is
      // retired below by the cleanup pass, which removes the owned file first.
      continue;
    }
  }
  // Remove owned files for terminal screenshots, then drop terminal rows
  // (legacy 'uploaded', permanently-rejected 'dead') so the local database file
  // stays bounded by in-flight work and no rejected JPEG is left on disk.
  cleanupTerminalScreenshotFiles();
  rebuildTrayMenu();
  return delivered;
}

function requestImmediateQueueSync(force = false) {
  if (!runtimeStatus.enrolled || isQuitting || isSigningOut) return;
  pendingQueueSyncRequested = true;
  pendingQueueForceRequested ||= force;
  if (immediateQueueSyncTimer || pendingQueueSyncPromise) return;
  immediateQueueSyncTimer = setTimeout(() => {
    immediateQueueSyncTimer = null;
    const force = pendingQueueForceRequested;
    pendingQueueForceRequested = false;
    pendingQueueSyncRequested = false;
    void syncPendingQueues(force).catch(error => {
      log.warn("Immediate outbox delivery retained for retry", safeErrorForLog(error));
    });
  }, 0);
}

async function syncPendingQueues(forcePendingQueues = false) {
  if (!runtimeStatus.enrolled) {
    return;
  }
  // Neither a new durable write nor a manual force pass bypasses Retry-After.
  // The one scoped timer resumes delivery automatically when it expires.
  if (queueBackpressure.remainingMs() > 0) return;
  if (pendingQueueSyncPromise) {
    if (forcePendingQueues) {
      pendingQueueSyncRequested = true;
      pendingQueueForceRequested = true;
    }
    await pendingQueueSyncPromise;
    return;
  }

  const generation = enrollmentGeneration;
  const syncPromise = syncPendingQueuesOnce(forcePendingQueues);
  pendingQueueSyncPromise = syncPromise;
  let delivered = 0;
  try {
    delivered = (await syncPromise) ?? 0;
  } finally {
    if (pendingQueueSyncPromise === syncPromise) {
      pendingQueueSyncPromise = null;
    }
    if (generation === enrollmentGeneration && runtimeStatus.enrolled &&
      (pendingQueueSyncRequested || (delivered > 0 &&
        (getDuePendingEvents(1).length > 0 || getDuePendingScreenshots(1).length > 0 ||
          (currentSessionId && getOwnedIgnoredHeartbeats(currentSessionId, 1).length > 0))))) {
      requestImmediateQueueSync(pendingQueueForceRequested);
    }
  }
}

function scheduleNextScreenshot() {
  if (screenshotTimer) {
    return;
  }
  if (!runtimeStatus.enrolled || !trackingConfig.screenshot_enabled) {
    screenshotQueue = [];
    screenshotWindowEndsAt = null;
    saveScreenshotSchedule(null);
    return;
  }

  const intervalMs =
    Math.max(1, trackingConfig.screenshot_interval_minutes) * 60 * 1000;
  const capturesPerInterval = Math.max(
    1,
    Math.min(2, trackingConfig.screenshots_per_interval ?? 1),
  );
  const now = trackingNowMs();

  if (!screenshotWindowEndsAt || now >= screenshotWindowEndsAt) {
    screenshotWindowEndsAt = now + intervalMs;
    const randomSegmentMs = intervalMs / capturesPerInterval;
    screenshotQueue = Array.from(
      { length: capturesPerInterval },
      (_, index) =>
        now +
        Math.floor(
          index * randomSegmentMs +
            randomSegmentMs * (0.1 + Math.random() * 0.8),
        ),
    ).sort((a, b) => a - b);
  }

  screenshotQueue = screenshotQueue.filter((scheduledAt) => scheduledAt >= now);
  if (screenshotQueue.length === 0) {
    saveScreenshotSchedule(null);
    screenshotTimer = setTimeout(
      () => {
        screenshotTimer = null;
        scheduleNextScreenshot();
      },
      Math.max(0, screenshotWindowEndsAt - now),
    );
    return;
  }

  const nextAt = screenshotQueue.shift()!;
  const delayMs = Math.max(0, nextAt - now);
  saveScreenshotSchedule(nextAt);

  screenshotTimer = setTimeout(() => {
    screenshotTimer = null;
    captureAndUploadScreenshot()
      .catch((error) => {
        log.warn("Screenshot capture/upload failed", safeErrorForLog(error));
      })
      .finally(() => scheduleNextScreenshot());
  }, delayMs);
}

async function startTrackingAutomatically() {
  if (
    !runtimeStatus.enrolled ||
    trackingPausedByUser ||
    currentSessionId ||
    freshSessionStartPromptActive ||
    isStartingTrackingAutomatically
  ) {
    return;
  }

  const attemptedAt = trackingNowDate();
  isStartingTrackingAutomatically = true;
  // Bind this startup to the enrollment identity that launched it. A logout or
  // re-enrollment during any await below invalidates the continuation: applying
  // its session/config snapshot or starting timers would revive a signed-out or
  // supersede a newer identity's runtime (D2). Sign-out, explicit Stop, and Quit
  // also invalidate it even though they do not change the identity generation, so
  // the guard covers those transitions too (F2).
  const startEnrollmentGeneration = enrollmentGeneration;
  const startupLostOwnership = () =>
    enrollmentGeneration !== startEnrollmentGeneration ||
    !runtimeStatus.enrolled ||
    isSigningOut ||
    isQuitting ||
    trackingPausedByUser;
  if (automaticTrackingRetryTimer) {
    clearTimeout(automaticTrackingRetryTimer);
    automaticTrackingRetryTimer = null;
  }
  try {
    const openLocalSession = runtimeStatus.deviceId
      ? getOpenLocalTrackingSession(runtimeStatus.deviceId)
      : null;
    if (openLocalSession) {
      // This is a session that was already tracking before a restart/update;
      // it must continue even when the shift boundary has passed.
      beginLocalTrackingSession(attemptedAt);
    }
    await getCurrentSession();
    if (startupLostOwnership()) {
      return;
    }
    // Only the local row already recording today's work may join the live
    // session. Closed history has its own atomic background import channel;
    // never wait for months of old work before starting today's timer.
    const recoveredLocalSessions = await promotePendingLocalTrackingSessions({
      activeLocalOnly: true,
    });
    const rawConfig = await getAgentConfig();
    if (startupLostOwnership()) {
      return;
    }
    trackingConfig = normalizeTrackingConfig(rawConfig);
    if (rawConfig.employee) {
      runtimeStatus.employeeName = rawConfig.employee.name;
      runtimeStatus.employeeEmail = rawConfig.employee.email;
    }
    runtimeStatus.requestPolicy = rawConfig.request_policy ?? null;
    saveTrackingPreferences();
    void refreshTasks();
    if (recoveredLocalSessions) {
      await refreshWorkedTodayTotal();
    }
    const current = await getCurrentSession();
    if (startupLostOwnership()) {
      return;
    }
    if (
      current.session &&
      !current.session.ended_at &&
      current.session.status !== "ended" &&
      current.session.status !== "offline"
    ) {
      // Keep the server session open across app restarts. Ending it here
      // made the employee's current-session counter jump back to zero even
      // though the workday and overtime totals were still continuing.
      syncRuntimeFromSession(current.session);
      freshSessionStartConfirmed = false;
      freshSessionStartPromptActive = false;
      applyWorkdayState(current.workday, current.session.active_seconds);
      applyPauseState(current.pause);
      startTimers();
      void syncPendingQueues(true);
      await refreshWorkedTodayTotal();
      // Teardown stops the timers if ownership changes during the summary
      // await. This continuation must not revive the signed-out runtime (F2).
      if (startupLostOwnership()) {
        return;
      }
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      void heartbeatTick();
      void refreshTimeAdjustmentRequests();
      void refreshLeaveRequests();
      return;
    }
    const systemIdleSeconds = observedIdleSeconds();
    if (
      hasReachedIdleThreshold(
        systemIdleSeconds,
        isInsideScheduledBreak(trackingNowDate()),
        trackingConfig.idle_threshold_minutes,
      )
    ) {
      waitForInputAfterIdleSessionClose("idle");
      startIdleMonitor();
      log.info(
        "No active server session and Windows is idle; waiting for fresh input before starting one",
      );
      return;
    }
    if (
      requiresExplicitFreshSessionStart({
        hasExistingSession: Boolean(openLocalSession),
        confirmationAccepted: freshSessionStartConfirmed,
      })
    ) {
      const outsideScheduledShift = activeTimeBucket(attemptedAt) === "extra";
      showFreshSessionStartConfirmation(outsideScheduledShift);
      log.info("Fresh work session requires explicit employee confirmation", {
        outsideScheduledShift,
      });
      return;
    }
    // Capture the operation-bound device token BEFORE creating the session, so a
    // later re-enrollment cannot make us clean up under a different identity's
    // credentials (Gap 3).
    const startupOperationToken = getDeviceToken();
    const started = await startSession();
    if (startupLostOwnership()) {
      // Signed out / re-enrolled while the new session was being created. Do not
      // bind the just-opened session or start timers under the old identity (D2).
      // Actively close the orphaned server session under its ORIGINAL identity
      // instead of leaving it for the server heartbeat timeout; if that identity
      // is no longer authorized we fall back to the timeout (Gap 3).
      await endOrphanedStartupSession(
        started.session.id,
        startupOperationToken,
      );
      return;
    }
    freshSessionStartConfirmed = false;
    freshSessionStartPromptActive = false;
    waitingForInputAfterIdleSessionClose = false;
    syncRuntimeFromSession(started.session);
    applyWorkdayState(started.workday, started.session.active_seconds);
    startTimers();
    void syncPendingQueues(true);
    await refreshWorkedTodayTotal();
    // Teardown owns timers after sign-out / Stop / Quit during the summary
    // await; this continuation must not revive that runtime (F2).
    if (startupLostOwnership()) {
      return;
    }
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    if (unpaidPauseActive) {
      runtimeStatus.trackingPaused = true;
      idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
      eligibleIdleSecondsBeforeCurrentIdle = runtimeStatus.eligibleIdleSeconds;
      idleWallClockStartedAt = trackingNowMs();
      await sendStateEvent("idle_started", "idle");
    }
    void heartbeatTick();
    void refreshTimeAdjustmentRequests();
    void refreshLeaveRequests();
  } catch (error) {
    // A failed startup continuation that lost ownership (logout/re-enroll during
    // an await) must not prompt, begin a local session, reschedule, or mark the
    // signed-out runtime offline. Guard the failure path as well as success (D2).
    if (startupLostOwnership()) {
      return;
    }
    runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
      apiResponseStatus(error),
    );
    if (
      !hasTrackingSession() &&
      hasReachedIdleThreshold(
        observedIdleSeconds(),
        isInsideScheduledBreak(trackingNowDate()),
        trackingConfig.idle_threshold_minutes,
      )
    ) {
      waitForInputAfterIdleSessionClose("idle");
      startIdleMonitor();
      log.info(
        "Automatic start is offline and Windows is idle; waiting for input",
      );
      return;
    }
    if (
      !hasTrackingSession() &&
      requiresExplicitFreshSessionStart({
        hasExistingSession: false,
        confirmationAccepted: freshSessionStartConfirmed,
      })
    ) {
      const outsideScheduledShift =
        runtimeStatus.requestPolicy !== null &&
        activeTimeBucket(attemptedAt) === "extra";
      showFreshSessionStartConfirmation(outsideScheduledShift);
      log.info("Offline work start requires explicit employee confirmation", {
        outsideScheduledShift,
      });
      return;
    }
    if (!localTrackingSessionId) {
      beginLocalTrackingSession(attemptedAt);
    }
    if (!hasTrackingSession()) {
      runtimeStatus.trackingStatus = "offline";
    }
    log.error("Automatic tracking start failed", safeErrorForLog(error));
    if (isDeviceIdentityMismatch(error)) {
      resetForDeviceReenrollment();
      return;
    }
    scheduleAutomaticTrackingRestart(15_000);
  } finally {
    isStartingTrackingAutomatically = false;
    rebuildTrayMenu();
  }
}

function clearPaidPauseTimer() {
  if (paidPauseTimer) {
    clearTimeout(paidPauseTimer);
    paidPauseTimer = null;
  }
}

function schedulePaidPauseAutoResume(endsAt: string) {
  clearPaidPauseTimer();
  runtimeStatus.paidPauseEndsAt = endsAt;
  runtimeStatus.trackingPaused = true;
  const delayMs = Math.max(0, new Date(endsAt).getTime() - trackingNowMs());
  runtimeStatus.paidPauseRemainingSeconds = Math.ceil(delayMs / 1000);
  paidPauseTimer = setTimeout(() => {
    runtimeStatus.trackingPaused = false;
    runtimeStatus.paidPauseEndsAt = null;
    runtimeStatus.paidPauseRemainingSeconds = 0;
    // The paid allowance expiring is not a physical return. Keep idle/lock/
    // sleep evidence until the normal input/unlock or employee resume path.
    rebuildTrayMenu();
    void heartbeatTick();
  }, delayMs);
}

function applyPauseState(pause?: PauseState | null) {
  if (!pause) return;
  runtimeStatus.paidPauseBalanceRemainingSeconds = pause.remaining_seconds;
  if (pause.active_pause) {
    schedulePaidPauseAutoResume(pause.active_pause.scheduled_end_at);
    return;
  }
  if (runtimeStatus.trackingPaused && runtimeStatus.paidPauseEndsAt) {
    runtimeStatus.trackingPaused = false;
    runtimeStatus.paidPauseEndsAt = null;
    runtimeStatus.paidPauseRemainingSeconds = 0;
    clearPaidPauseTimer();
  }
}

async function endOrphanedStartupSession(
  sessionId: string,
  operationToken: string | null,
) {
  // A session was created during automatic startup, then ownership was lost
  // (Stop, sign-out, re-enrollment) before it could be bound. Close it under the
  // identity that created it, using the token captured at creation time — NOT the
  // global current token, which may now belong to a different device (Gap 3).
  if (!operationToken) {
    // No captured credential (should not happen for an enrolled startup); leave the
    // session to the server-side heartbeat timeout.
    return;
  }
  try {
    await endSession({
      sessionId,
      activeSeconds: 0,
      idleSeconds: 0,
      reason: "Orphaned startup session cancelled",
      endedAt: trackingNowDate().toISOString(),
      eventId: randomUUID(),
      authToken: operationToken,
    });
    log.info("Closed an orphaned startup session under its original identity", {
      sessionId,
    });
  } catch (error) {
    // 401 (token revoked) / 403 / 404 (foreign or already-cleaned device): the
    // original identity can no longer authorize this close, so we must not retry
    // under any other identity. Fall back to the server heartbeat timeout. A
    // transient/offline failure likewise falls back rather than replaying under a
    // possibly-newer identity via the shared queue (whose sends use the current
    // token). Durable same-identity recovery metadata is a further enhancement.
    const status = apiResponseStatus(error);
    log.warn(
      "Could not close an orphaned startup session under its original identity; leaving it to the server heartbeat timeout",
      { sessionId, status: status ?? null },
    );
  }
}

async function stopTrackingSession(reason = "Stopped by employee") {
  recalculateWorkedTime();
  trackingPausedByUser = true;
  waitingForInputAfterIdleSessionClose = false;
  freshSessionStartConfirmed = false;
  freshSessionStartPromptActive = false;
  runtimeStatus.trackingPaused = true;
  invalidateInFlightScreenshotCaptures();
  saveTrackingPreferences();
  closeActiveLocalTrackingSession(trackingNowDate().toISOString(), "paused");
  clearRuntimeTimers();
  // clearRuntimeTimers initiates the buffered foreground-activity flush (and
  // leaves any tick-started upload tracked). Capture it so Stop/sign-out orders
  // its End behind the foreground evidence: it posts to the same session, and a
  // closed session would otherwise drop the event (G1b).
  const foregroundFlush = pendingForegroundActivityFlush;
  pendingForegroundActivityFlush = null;
  inputIntegrityMonitor.stop();
  // Task/work-time tracking may pause, but workplace screenshot monitoring is
  // an independent company policy and continues for an enrolled active device.
  startScreenshotMonitoring();

  const sessionId = currentSessionId;
  const eventId = randomUUID();
  const endedAt = trackingNowDate().toISOString();
  const activeSeconds = runtimeStatus.activeSeconds;
  const idleSeconds = runtimeStatus.idleSeconds;
  currentSessionId = null;
  runtimeStatus.sessionStartedAt = null;
  runtimeStatus.trackingStatus = "paused";
  rebuildTrayMenu();

  if (!sessionId) {
    return { success: true };
  }

  // Durability BEFORE the predecessor/foreground waits, and a bounded overall
  // deadline — the same shared finalization contract Quit uses (J1/J2). End is
  // persisted to the outbox now, sentinel-ordered to deliver LAST within its
  // session group, so a kill or a deadline-triggered exit during the waits still
  // closes the session on next launch and can never overtake a predecessor that
  // only exists as an in-memory promise.
  enqueuePendingEvent({
    id: eventId,
    method: "POST",
    endpoint: `/agent/sessions/${sessionId}/end`,
    payload: {
      event_id: eventId,
      ended_at: endedAt,
      active_seconds: activeSeconds,
      idle_seconds: idleSeconds,
      reason,
    },
    idempotencyKey: eventId,
    createdAt: FINALIZATION_ORDER_SENTINEL,
  });

  const requestEnrollmentGeneration = enrollmentGeneration;
  const deliverEnd = async () => {
    // Order End behind every predecessor for this session — one still IN FLIGHT
    // (tracked by manualPauseTransitionPromise) and one already durably queued.
    const inFlightTransition = manualPauseTransitionPromise;
    const predecessorDelivered = inFlightTransition
      ? await inFlightTransition
      : true;
    // Await the in-flight foreground-activity upload before End (G1b).
    if (foregroundFlush) {
      try {
        await foregroundFlush;
      } catch (error) {
        log.warn("Foreground flush during stop failed", safeErrorForLog(error));
      }
    }
    // Exclude our own durable End row (above) when checking for real predecessors.
    if (!predecessorDelivered || hasPendingEventsForSession(sessionId, eventId)) {
      // A predecessor is queued: leave the durable, sentinel-ordered End and flush
      // the queue in causal order.
      try {
        await syncPendingQueues(true);
      } catch (error) {
        log.warn(
          "Ordered flush during stop failed; End remains durably queued",
          safeErrorForLog(error),
        );
      }
      return;
    }
    try {
      const result = await endSession({
        sessionId,
        activeSeconds,
        idleSeconds,
        reason,
        endedAt,
        eventId,
      });
      // Delivered directly — drop the redundant durable row.
      markPendingEventUploaded(eventId);
      // While End(A) was on the network a concurrent Resume/start may have adopted
      // a newer session B, or a logout/re-enrollment may have changed identity; do
      // not apply A's ended snapshot over B (D3).
      const newerSessionAdopted =
        currentSessionId !== null && currentSessionId !== sessionId;
      if (
        newerSessionAdopted ||
        enrollmentGeneration !== requestEnrollmentGeneration
      ) {
        runtimeStatus.connectionStatus = "online";
        runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
        return;
      }
      syncRuntimeFromSession(result.session);
      applyWorkdayState(result.workday, result.session.active_seconds);
      await refreshWorkedTodayTotal();
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    } catch (error) {
      // End is already durably queued (above); leave it for ordered retry.
      if (!syncTimer) {
        syncTimer = setInterval(() => void syncPendingQueues(), 30_000);
      }
      runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
        apiResponseStatus(error),
      );
      log.warn(
        "Tracking paused locally, but session end could not be synced",
        safeErrorForLog(error),
      );
    }
  };

  // Bound the whole finalization; End (and predecessors, made durable before their
  // own send) are already persisted, so exceeding the deadline is safe — next
  // launch replays them in causal order. A stale continuation that resolves after
  // the deadline is neutralised by the D3 ownership guards inside deliverEnd.
  let deadlineHandle: ReturnType<typeof setTimeout> | null = null;
  const deadlineReached = new Promise<"deadline">((resolve) => {
    deadlineHandle = setTimeout(
      () => resolve("deadline"),
      SHUTDOWN_FINALIZATION_DEADLINE_MS,
    );
  });
  const outcome = await Promise.race([
    deliverEnd().then(() => "done" as const),
    deadlineReached,
  ]);
  if (deadlineHandle) clearTimeout(deadlineHandle);
  if (outcome === "deadline") {
    log.warn(
      "Stop/sign-out finalization exceeded its deadline; End is durably queued for next-launch delivery",
    );
  }
  rebuildTrayMenu();
  return { success: true };
}

async function pauseTracking(
  options?: string | { requestedMinutes?: number; reason?: string; source?: ManualPauseSource },
) {
  if (!runtimeStatus.enrolled || !hasTrackingSession()) {
    return {
      success: false,
      message: "Start your shift before using Pause.",
    };
  }
  if (unpaidPauseActive || runtimeStatus.trackingPaused) {
    return { success: true, message: "Pause is already active." };
  }

  recalculateWorkedTime();
  unpaidPauseActive = true;
  manualPauseReminder.reset();
  runtimeStatus.trackingPaused = true;
  invalidateInFlightScreenshotCaptures();
  idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
  eligibleIdleSecondsBeforeCurrentIdle = runtimeStatus.eligibleIdleSeconds;
  idleWallClockStartedAt = trackingNowMs();
  saveTrackingPreferences();
  // Pause is local-first. The employee must never wait for API latency before
  // the timer stops; sendStateEvent persists failed delivery in the local queue.
  void dispatchManualPauseTransition(
    "manual_pause_started", "idle", manualPauseEventDetails(options),
  );
  rebuildTrayMenu();
  return {
    success: true,
    message: "Paused. Tracking and screenshots stop until you resume.",
  };
}

async function resumeTracking() {
  if (!runtimeStatus.enrolled) {
    return {
      success: false,
      message: "Enroll this device before starting tracking.",
    };
  }
  // A sign-out or quit in progress owns the lifecycle. Admitting a Resume here
  // would create a new local session and restart accrual while final delivery is
  // still draining, orphaning work the teardown then clears (F3). Reject at this
  // main-process entry point rather than relying on the UI to disable the control.
  if (isSigningOut || isQuitting) {
    return {
      success: false,
      message: "Signing out. Try again once sign-out finishes.",
    };
  }
  const isPaidPause =
    Boolean(currentSessionId) &&
    runtimeStatus.trackingPaused &&
    Boolean(runtimeStatus.paidPauseEndsAt);
  if (isPaidPause && currentSessionId) {
    const requestSessionId = currentSessionId;
    const requestGeneration = enrollmentGeneration;
    try {
      const result = await resumePaidPause(requestSessionId);
      if (
        currentSessionId !== requestSessionId ||
        enrollmentGeneration !== requestGeneration ||
        !runtimeStatus.enrolled ||
        isSigningOut ||
        isQuitting
      ) {
        return {
          success: false,
          message: "The tracking session changed while resuming.",
        };
      }
      syncRuntimeFromSession(result.session);
      applyWorkdayState(result.workday, result.session.active_seconds);
      applyPauseState(result.pause);
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? (error.response?.data as { message?: string } | undefined)?.message
        : undefined;
      return {
        success: false,
        message:
          message ??
          "Pause could not be resumed. Check the connection and try again.",
      };
    }
    rebuildTrayMenu();
    return { success: true, message: "Tracking resumed." };
  }

  if (unpaidPauseActive && hasTrackingSession()) {
    recalculateWorkedTime();
    unpaidPauseActive = false;
    manualPauseReminder.reset();
    if (runtimeStatus.lastIdleAlert?.kind === "manual_pause_reminder") {
      setIdleAlertAttention(false);
    }
    runtimeStatus.trackingPaused = false;
    idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
    eligibleIdleSecondsBeforeCurrentIdle = runtimeStatus.eligibleIdleSeconds;
    idleWallClockStartedAt = null;
    saveTrackingPreferences();
    // Resume counting locally immediately. Delivery remains ordered behind a
    // still-in-flight/queued pause transition and syncs in the background.
    void dispatchManualPauseTransition("manual_pause_ended", "active", {
      source: "employee_resume",
    });
    rebuildTrayMenu();
    return {
      success: true,
      message: "Tracking resumed.",
    };
  }

  trackingPausedByUser = false;
  waitingForInputAfterIdleSessionClose = false;
  freshSessionStartPromptActive = false;
  if (!hasTrackingSession()) {
    // Pressing Resume is an explicit employee confirmation to start a new
    // work session, whether it is inside or outside the scheduled shift.
    freshSessionStartConfirmed = true;
  }
  runtimeStatus.lastIdleAlert = null;
  idleResumedAt = trackingNowMs();
  runtimeStatus.trackingPaused = false;
  runtimeStatus.paidPauseEndsAt = null;
  runtimeStatus.paidPauseRemainingSeconds = 0;
  clearPaidPauseTimer();
  beginLocalTrackingSession();
  runtimeStatus.trackingStatus = hasTrackingSession() ? "active" : "starting";
  saveTrackingPreferences();
  // Local tracking and five-second checkpoints are already active. API
  // recovery (including historical queue promotion) must not hold the UI.
  void startTrackingAutomatically();
  const success = hasTrackingSession();
  return {
    success,
    message: success
      ? undefined
      : "Khaliduo could not start tracking. Check the backend connection and try again.",
  };
}

async function logoutDevice() {
  // Idempotent: a second sign-out request while one is already draining must not
  // start another Stop or re-run the reset (D6).
  if (isSigningOut) {
    return { success: true };
  }
  const wasEnrolled = runtimeStatus.enrolled;

  // Local-first, synchronous intent change: before ANY network await, stop new
  // accrual and screenshot acquisition. invalidateInFlightScreenshotCaptures()
  // aborts an in-progress capture, and isSigningOut blocks scheduling a new one
  // even though enrollment is briefly still true while final delivery drains.
  // This is why screenshotCaptureBlockReason() short-circuits on isSigningOut:
  // the enrolled-but-stopped screenshot policy must not keep capturing here (D6).
  // Bank the pre-intent interval once before isSigningOut freezes accrual (G3).
  recalculateWorkedTime({ finalCheckpoint: true });
  isSigningOut = true;
  closeManagerView();
  invalidateInFlightScreenshotCaptures();
  trackingPausedByUser = true;
  unpaidPauseActive = false;
  runtimeStatus.trackingPaused = true;

  try {
    if (wasEnrolled) {
      if (runtimeStatus.activeMeeting) {
        await endMeeting();
      }
      // Stop the session locally and durably record its End first, then make a
      // bounded best-effort attempt to flush already-durable evidence. The local
      // teardown below runs regardless of whether the network flush succeeds, so
      // sign-out never waits on network progress to take effect locally.
      await stopTrackingSession("Employee signed out from this device");
      try {
        await syncPendingQueues(true);
      } catch (error) {
        log.warn("Final sync before sign-out failed", safeErrorForLog(error));
      }
    }
  } finally {
    clearRuntimeTimers();
    inputIntegrityMonitor.stop();
    clearEnrollmentIdentity();
    enrollmentGeneration += 1;
    configureAutoStart(false);
    trackingPausedByUser = false;
    unpaidPauseActive = false;
    manualPauseTransitionPromise = null;
    saveTrackingPreferences();
    currentSessionId = null;
    waitingForInputAfterIdleSessionClose = false;
    freshSessionStartConfirmed = false;
    freshSessionStartPromptActive = false;
    workedTodayBaseSeconds = 0;
    activeCounterDate = null;
    idleSecondsBeforeCurrentIdle = 0;
    eligibleIdleSecondsBeforeCurrentIdle = 0;
    idleWallClockStartedAt = null;
    automaticIdleStartPromise = null;
    automaticIdleFinishPromise = null;
    isFinishingAutomaticIdle = false;
    screenshotQueue = [];
    screenshotWindowEndsAt = null;
    saveScreenshotSchedule(null);
    Object.assign(runtimeStatus, clearedPersonalRuntimeStatus());
    resetExamState();
    // Enrollment identity is now fully cleared, so the enrolled guard alone keeps
    // capture blocked; release the sign-out gate for the next enrollment.
    isSigningOut = false;
    tray?.setImage(createTrayImage("#b7791f"));
    rebuildTrayMenu();
    showMainWindow();
  }
  return { success: true };
}

async function syncNow() {
  await refreshTrackingConfig();
  await promotePendingLocalTrackingSessions({ activeLocalOnly: true });
  await syncPendingQueues();
  await syncMeetings();
  await refreshMeetingsList();
  if (currentSessionId && !trackingPausedByUser) {
    await heartbeatTick();
  }
}

async function createMainWindow() {
  // Opens at 1280x820, where the tracker's timer card and timeline fill the
  // window exactly; smaller screens get their whole work area instead.
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.max(980, Math.min(1280, workArea.width - 32)),
    height: Math.max(640, Math.min(820, workArea.height - 32)),
    minWidth: 980,
    minHeight: 640,
    show: false,
    frame: false,
    autoHideMenuBar: true,
    title: "Khaliduo Status",
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload is an ESM bundle; Electron sandboxed preloads cannot load
      // ESM imports. Context isolation and disabled Node integration still
      // keep application APIs behind the narrow contextBridge surface.
      sandbox: false,
      // Spec 023: only for the managers' screens; electron/managerView.ts refuses every other guest.
      webviewTag: true,
    },
  });
  allowManagerView(mainWindow, {
    portalUrl: employeePortalUrl, signedIn: () => runtimeStatus.enrolled && !isSigningOut,
    refused: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agent:auction-manage-refused"); } });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      event.preventDefault();
    }
  });

  mainWindow.on("minimize", () => {
    mainWindow?.hide();
    rebuildTrayMenu();
    if (process.platform === "win32" && !hasShownMinimizeBalloon) {
      hasShownMinimizeBalloon = true;
      tray?.displayBalloon({
        title: "Khaliduo is running in the background",
        content:
          "Open it from the Khaliduo icon beside the Wi-Fi and sound icons.",
        iconType: "info",
      });
    }
  });

  mainWindow.on("close", (event) => {
    if (isQuitting) {
      return;
    }
    if (!runtimeStatus.enrolled || !hasTrackingSession()) {
      event.preventDefault();
      app.quit();
      return;
    }
    event.preventDefault();
    if (isHandlingWindowClose) {
      return;
    }
    isHandlingWindowClose = true;
    void dialog
      .showMessageBox(mainWindow!, {
        type: "question",
        title: "Close Khaliduo",
        message: trackingPausedByUser
          ? "Khaliduo is currently paused."
          : unpaidPauseActive
            ? "Khaliduo is currently paused."
            : runtimeStatus.trackingPaused
              ? "Khaliduo is currently paused."
              : "Tracking and screenshots are currently active.",
        detail:
          "Choose whether Khaliduo should keep tracking, hide, or quit completely.",
        buttons: trackingPausedByUser
          ? ["Hide (Keep Paused)", "Resume Tracking & Hide", "Quit Khaliduo"]
          : runtimeStatus.trackingPaused
            ? ["Hide (Keep Paused)", "Resume Tracking & Hide", "Quit Khaliduo"]
            : ["Hide & Keep Tracking", "Pause & Hide", "Quit Khaliduo"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(async ({ response }) => {
        if (response === 1) {
          if (trackingPausedByUser || runtimeStatus.trackingPaused) {
            await resumeTracking();
          } else {
            await pauseTracking({
              source: "window_close", reason: "Paused while closing the status window",
            });
          }
          mainWindow?.hide();
        } else if (response === 2) {
          app.quit();
        } else {
          mainWindow?.hide();
          if (process.platform === "win32") {
            tray?.displayBalloon({
              title: "Khaliduo is still running",
              content:
                "Tracking continues in the notification area. Right-click the Khaliduo icon to pause or reopen it.",
              iconType: "info",
            });
          }
        }
      })
      .finally(() => {
        isHandlingWindowClose = false;
      });
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    await mainWindow.loadFile(
      path.join(__dirname, "..", "dist-khaliduo", "index.html"),
    );
  }
}

function showMainWindow(
  options: {
    forceForeground?: boolean;
    centerOnPointerDisplay?: boolean;
  } = {},
) {
  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    return;
  }

  if (window.isMinimized()) {
    window.restore();
  }

  if (options.centerOnPointerDisplay) {
    const { workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    const bounds = window.getBounds();
    window.setPosition(
      Math.round(workArea.x + Math.max(0, (workArea.width - bounds.width) / 2)),
      Math.round(
        workArea.y + Math.max(0, (workArea.height - bounds.height) / 2),
      ),
    );
  }

  const useTransientForeground =
    options.forceForeground &&
    !idleAlertAttentionActive &&
    !updateAttentionActive;
  if (useTransientForeground) {
    window.setAlwaysOnTop(true, "screen-saver");
  }

  window.show();
  window.moveTop();
  window.focus();

  if (useTransientForeground) {
    if (idleAttentionTimer) {
      clearTimeout(idleAttentionTimer);
    }
    idleAttentionTimer = setTimeout(() => {
      idleAttentionTimer = null;
      if (!window.isDestroyed()) {
        window.setAlwaysOnTop(false);
      }
    }, 1500);
  }
}

function setIdleAlertAttention(active: boolean) {
  if (active && attentionDecision(examAttentionHeld()) === "hold") {
    // Spec 022 (R03/R09): the prompt waits for the end of the exam hold.
    if (runtimeStatus.lastIdleAlert) heldIdleAlertId = runtimeStatus.lastIdleAlert.id;
    return;
  }
  if (active && !idleAlertFocusEventId && examFocusReportable()) {
    idleAlertFocusEventId = focusEvents.shown(idleAlertFocusKind(runtimeStatus.lastIdleAlert?.kind));
  } else if (!active && idleAlertFocusEventId) {
    focusEvents.hidden(idleAlertFocusEventId);
    idleAlertFocusEventId = null;
  }
  idleAlertAttentionActive = active;
  if (!active) {
    runtimeStatus.lastIdleAlert = null;
  }
  if (idleAttentionTimer) {
    clearTimeout(idleAttentionTimer);
    idleAttentionTimer = null;
  }

  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    return;
  }
  window.setAlwaysOnTop(active, "screen-saver");
  window.setMinimizable(!active);
  window.setClosable(!active);
  window.flashFrame(active);
  if (active) {
    window.show();
    window.moveTop();
    window.focus();
  }
}

function setUpdateAttention(active: boolean) {
  if (active && attentionDecision(examAttentionHeld()) === "hold") {
    // Spec 022: update attention waits for the end of the exam hold.
    updateAttentionHeld = true;
    return;
  }
  if (!active) updateAttentionHeld = false;
  if (active && !updateFocusEventId && examFocusReportable()) {
    updateFocusEventId = focusEvents.shown("update");
  } else if (!active && updateFocusEventId) {
    focusEvents.hidden(updateFocusEventId);
    updateFocusEventId = null;
  }
  updateAttentionActive = active;
  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    return;
  }
  window.setAlwaysOnTop(active || idleAlertAttentionActive, "screen-saver");
  window.setMinimizable(!active && !idleAlertAttentionActive);
  window.setClosable(!active && !idleAlertAttentionActive);
  window.flashFrame(active);
  if (active) {
    showMainWindow({ forceForeground: true, centerOnPointerDisplay: true });
  }
}

const trackingHealthMonitor = new TrackingHealthMonitor();

function currentTrackingHealth() {
  return trackingHealthMonitor.sample({
    identityKey: `${enrollmentGeneration}:${runtimeStatus.deviceId ?? ""}`,
    enrolled: runtimeStatus.enrolled,
    trackingExpected: automaticTrackingIsExpected() && !isSigningOut && !isInstallingUpdate,
    trackingPaused: runtimeStatus.trackingPaused,
    trackingStatus: runtimeStatus.trackingStatus,
    trackingMovedToDevice: runtimeStatus.trackingMovedToDevice,
    hasTrackingSession: hasTrackingSession(),
    lastTrackingTickAgeMs: lastDurationTickAt === null
      ? null
      : Math.max(0, trackingElapsedMs() - lastDurationTickAt),
    connectionStatus: runtimeStatus.connectionStatus,
    lastSuccessfulSyncAt: runtimeStatus.lastSuccessfulSyncAt,
    sync: trackingSyncSnapshot(runtimeStatus.deviceId, localTrackingSessionId),
    storage: currentStorageHealth(),
  }, trackingNowMs(), trackingElapsedMs());
}

function startTrackingHealthMonitoring() {
  // Independent of tracking timers: notices must still work when the timer is
  // stopped, and while the window is hidden in the tray. One notice per issue
  // until it recovers; opening the window never changes tracking intent.
  const timer = setInterval(() => {
    if (isQuitting || isSigningOut) return;
    const health = currentTrackingHealth();
    const alert = trackingHealthMonitor.takeNotification(health);
    if (!alert) return;
    try {
      if (Notification.isSupported()) {
        const notification = new Notification({
          title: alert.title,
          body: alert.body,
          icon: getAppIconPath(),
          silent: true,
        });
        notification.on("click", () => showMainWindow());
        notification.show();
      } else if (process.platform === "win32") {
        tray?.displayBalloon({ title: alert.title, content: alert.body, iconType: "warning" });
      }
    } catch (error) {
      log.warn("Could not show recording health notification", safeErrorForLog(error));
    }
  }, 15_000);
  app.once("will-quit", () => clearInterval(timer));
}

function runtimeStatusPayload() {
  const screenshotBlockReason = screenshotCaptureBlockReason();
  const nowMs = trackingNowMs();
  const breakWindows = todaysBreakWindows(nowMs);
  const runningBreak = breakWindowAt(nowMs, breakWindows);
  const idleDurationSeconds =
    runtimeStatus.trackingStatus === "idle" &&
    !runtimeStatus.trackingPaused &&
    !unpaidPauseActive
      ? idleDurationAfterThreshold(
          observedIdleSeconds(),
          automaticIdleStartedDuringBreak,
          trackingConfig.idle_threshold_minutes,
        )
      : 0;
  // Idle inside a scheduled break is paid break time, not idle: only count the
  // part of the current idle episode that falls outside break windows.
  const currentIdleSeconds =
    idleDurationSeconds > 0
      ? idleSecondsOutsideBreaks(
          nowMs - idleDurationSeconds * 1000,
          nowMs,
          breakWindows,
        )
      : 0;
  return {
    ...runtimeStatus,
    // Spec 022: a prompt held during an exam is not shown by the renderer yet.
    lastIdleAlert:
      runtimeStatus.lastIdleAlert && runtimeStatus.lastIdleAlert.id === heldIdleAlertId
        ? null
        : runtimeStatus.lastIdleAlert,
    examHoldActive: examHold.isHeld(),
    trackingHealth: currentTrackingHealth(),
    serverTime: trackingClockSynchronized() ? trackingNowDate().toISOString() : undefined,
    currentIdleSeconds,
    scheduledBreak: runningBreak
      ? { name: runningBreak.name, endsAt: new Date(runningBreak.endMs).toISOString() }
      : null,
    savedBreakCover:
      savedBreakCover && runtimeStatus.trackingStatus === "idle"
        ? {
            startedAt: new Date(savedBreakCover.startedAtMs).toISOString(),
            endsAt: new Date(savedBreakCover.endsAtMs).toISOString(),
          }
        : null,
    screenshotMonitoringEnabled:
      runtimeStatus.enrolled && trackingConfig.screenshot_enabled,
    screenshotCaptureActive: screenshotBlockReason === null,
    powerSource: onAcPower ? "ac" : "battery",
    privacyNotice,
    diagnostics: runtimeDiagnostics(),
    platformLabel,
    screenshotIntervalMinutes: trackingConfig.screenshot_interval_minutes,
  };
}

function notifyRendererStatus() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send("agent:status-changed", runtimeStatusPayload());
}

function configureAutoStart(enabled = runtimeStatus.enrolled) {
  if (process.platform !== "win32" || !app.isPackaged) {
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: enabled,
    name: "Khaliduo",
    path: process.execPath,
    args: ["--autostart"],
  });

  if (!enabled) {
    log.info("Windows automatic startup is disabled until enrollment is completed");
    return;
  }
  // getLoginItemSettings cannot look an entry up by name, so it always reported
  // "disabled". Verify (and repair) the real Run value instead.
  void ensureStartupEntryPointsHere("app startup");
}

async function readStartupCommand(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "reg",
      ["query", RUN_KEY, "/v", STARTUP_VALUE_NAME],
      { windowsHide: true },
    );
    return parseRunValue(stdout);
  } catch {
    return null;
  }
}

/**
 * Keep the Windows startup entry pointing at THIS executable. A leftover
 * all-users install (C:\Program Files\Khaliduo) rewrites the same entry to
 * itself whenever it is launched; at the next sign-in that old build starts,
 * re-downloads the update and installs it again, forever.
 */
async function ensureStartupEntryPointsHere(reason: string) {
  if (process.platform !== "win32" || !app.isPackaged || !runtimeStatus.enrolled) {
    return;
  }
  await reenableStartupDisabledInTaskManager(reason);
  const current = await readStartupCommand();
  if (!startupEntryNeedsRepair(current, process.execPath)) {
    return;
  }
  try {
    await execFileAsync(
      "reg",
      [
        "add",
        RUN_KEY,
        "/v",
        STARTUP_VALUE_NAME,
        "/t",
        "REG_SZ",
        "/d",
        desiredStartupCommand(process.execPath),
        "/f",
      ],
      { windowsHide: true },
    );
    log.info("Windows automatic startup now points to this Khaliduo", {
      reason,
      previous: current,
    });
  } catch (error) {
    log.warn("Could not repair the Windows startup entry", safeErrorForLog(error));
  }
}

/**
 * Task Manager > Startup "Disable" leaves the Run value in place, so the check
 * above saw nothing wrong while Windows silently skipped Khaliduo at sign-in.
 * Removing the StartupApproved flag restores the default (enabled).
 */
async function reenableStartupDisabledInTaskManager(reason: string) {
  let approval = "";
  try {
    ({ stdout: approval } = await execFileAsync(
      "reg",
      ["query", STARTUP_APPROVED_KEY, "/v", STARTUP_VALUE_NAME],
      { windowsHide: true },
    ));
  } catch {
    return; // No flag recorded: startup is enabled.
  }
  if (!startupApprovalDisabled(approval)) {
    return;
  }
  try {
    await execFileAsync(
      "reg",
      ["delete", STARTUP_APPROVED_KEY, "/v", STARTUP_VALUE_NAME, "/f"],
      { windowsHide: true },
    );
    log.info("Re-enabled Khaliduo automatic startup that was disabled in Task Manager", {
      reason,
    });
  } catch (error) {
    log.warn("Could not re-enable Khaliduo automatic startup", safeErrorForLog(error));
  }
}

function getLegacyCleanupStatePath() {
  return path.join(app.getPath("userData"), "legacy-install.json");
}

const LEGACY_CLEANUP_PROMPT_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Offer (at most once a day) to remove a leftover all-users Khaliduo. Removal
 * needs administrator rights, so Windows shows its own permission prompt; the
 * helper script relaunches this per-user Khaliduo if the old uninstaller
 * closed it.
 */
type LegacyCleanupState = { lastPromptedAt?: number; cleanupStartedAt?: number };

function readLegacyCleanupState(): LegacyCleanupState {
  try {
    return JSON.parse(fs.readFileSync(getLegacyCleanupStatePath(), "utf-8"));
  } catch {
    return {};
  }
}

function writeLegacyCleanupState(state: LegacyCleanupState) {
  try {
    fs.writeFileSync(getLegacyCleanupStatePath(), JSON.stringify(state));
  } catch (error) {
    log.warn("Could not record the legacy cleanup state", safeErrorForLog(error));
  }
}

function currentLegacyInstall() {
  return findLegacyInstall(
    process.execPath,
    legacyInstallDirectories(process.env),
    (filePath) => fs.existsSync(filePath),
  );
}

/**
 * After a confirmed removal, the old all-users desktop icon is gone with it.
 * Give this employee a desktop icon for the current install, once.
 */
function finishLegacyCleanupIfDone() {
  const state = readLegacyCleanupState();
  if (!state.cleanupStartedAt || currentLegacyInstall()) {
    return false;
  }
  const shortcutPath = path.join(app.getPath("desktop"), "Khaliduo.lnk");
  if (!fs.existsSync(shortcutPath)) {
    const created = shell.writeShortcutLink(shortcutPath, "create", {
      target: process.execPath,
      description: "Khaliduo",
      icon: process.execPath,
      iconIndex: 0,
    });
    log.info("Old all-users Khaliduo removed; desktop icon restored", { created });
  } else {
    log.info("Old all-users Khaliduo removed");
  }
  writeLegacyCleanupState({ lastPromptedAt: state.lastPromptedAt });
  void ensureStartupEntryPointsHere("old all-users copy removed");
  return true;
}

async function maybeOfferLegacyCleanup() {
  if (process.platform !== "win32" || !app.isPackaged || isQuitting) {
    return;
  }
  if (finishLegacyCleanupIfDone()) {
    return;
  }
  const legacy = currentLegacyInstall();
  if (!legacy) {
    return;
  }
  log.warn("An old all-users Khaliduo install was found; it blocks updates", {
    directory: legacy.directory,
  });
  const state = readLegacyCleanupState();
  if (trackingNowMs() - Number(state.lastPromptedAt ?? 0) < LEGACY_CLEANUP_PROMPT_INTERVAL_MS) {
    return;
  }
  writeLegacyCleanupState({ ...state, lastPromptedAt: trackingNowMs() });
  const choice = await showUpdateMessage({
    type: "warning",
    title: "Khaliduo",
    message: "An old version of Khaliduo is blocking updates",
    detail:
      "An older copy of Khaliduo installed for all users on this computer keeps starting instead of this one, so updates download again and again. " +
      "Remove the old copy now? Windows will ask for administrator permission. Your tracking and data are not affected.",
    buttons: ["Remove old version", "Later"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (choice.response !== 0) {
    log.info("Employee postponed removing the old all-users Khaliduo");
    return;
  }
  const script = legacyCleanupScript(legacy, process.execPath);
  try {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { detached: true, stdio: "ignore", windowsHide: true },
    );
    child.unref();
    writeLegacyCleanupState({ ...readLegacyCleanupState(), cleanupStartedAt: trackingNowMs() });
    log.info("Started removal of the old all-users Khaliduo", {
      directory: legacy.directory,
    });
    // If this process survives the old uninstaller, finish up here; otherwise
    // the relaunched Khaliduo finishes it at startup.
    let checks = 0;
    const poll = setInterval(() => {
      checks += 1;
      if (finishLegacyCleanupIfDone() || checks >= 60) clearInterval(poll);
    }, 10_000);
  } catch (error) {
    log.error("Could not start removal of the old Khaliduo", safeErrorForLog(error));
  }
}

function startCrashRecoveryWatchdog(attempt: number) {
  if (process.platform !== "win32" || !app.isPackaged || isQuitting) {
    return;
  }
  if (crashRecoveryWatchdog && !crashRecoveryWatchdog.killed) {
    return;
  }

  const watchdogPath = path.join(__dirname, "watchdog.js");
  const child = fork(
    watchdogPath,
    [process.execPath, String(process.pid), String(attempt)],
    {
      execPath: process.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  crashRecoveryWatchdog = child;
  child.unref();
  child.on("error", (error) => {
    log.warn("Crash recovery watchdog failed", safeErrorForLog(error));
  });
  child.once("exit", (code) => {
    if (crashRecoveryWatchdog !== child) return;
    crashRecoveryWatchdog = null;
    if (crashRecoveryStableTimer) {
      clearTimeout(crashRecoveryStableTimer);
      crashRecoveryStableTimer = null;
    }
    if (!isQuitting) {
      log.warn("Crash recovery watchdog exited unexpectedly", { code });
      crashRecoveryRestartTimer = setTimeout(() => {
        crashRecoveryRestartTimer = null;
        startCrashRecoveryWatchdog(attempt);
      }, 60_000);
    }
  });
  crashRecoveryStableTimer = setTimeout(() => {
    crashRecoveryStableTimer = null;
    if (crashRecoveryWatchdog === child && child.connected) {
      child.send({ type: "stable" });
    }
  }, CRASH_RECOVERY_STABLE_MS);
  crashRecoveryStableTimer.unref?.();
  log.info("Crash recovery watchdog started", { attempt });
}

function stopCrashRecoveryWatchdog(options: { terminate?: boolean } = {}) {
  if (crashRecoveryStableTimer) {
    clearTimeout(crashRecoveryStableTimer);
    crashRecoveryStableTimer = null;
  }
  if (crashRecoveryRestartTimer) {
    clearTimeout(crashRecoveryRestartTimer);
    crashRecoveryRestartTimer = null;
  }
  const child = crashRecoveryWatchdog;
  crashRecoveryWatchdog = null;
  if (!child || child.killed) return;
  if (child.connected && !options.terminate) {
    child.send({ type: "stop" });
  } else {
    child.kill();
  }
}

function setUpdateStatus(
  status: AgentRuntimeStatus["updateStatus"],
  options: { version?: string | null; percent?: number | null } = {},
) {
  runtimeStatus.updateStatus = status;
  if ("version" in options) {
    runtimeStatus.updateVersion = options.version ?? null;
  }
  if ("percent" in options) {
    runtimeStatus.updatePercent = options.percent ?? null;
  }
  rebuildTrayMenu();
}

async function showUpdateMessage(options: Electron.MessageBoxOptions) {
  if (mainWindow) {
    showMainWindow();
    return dialog.showMessageBox(mainWindow, options);
  }
  return dialog.showMessageBox(options);
}

type UpdateActionResult = { success: boolean; message?: string };

/**
 * Re-arms the updater after a failure. Without this a single network blip or a
 * locked installer file parked the app on the old build until the next 15-minute
 * tick, and a failure during installation stopped retrying altogether.
 */
function scheduleUpdateRetry(reason: string) {
  if (!app.isPackaged || isInstallingUpdate) {
    return;
  }
  if (updateRetryTimer) clearTimeout(updateRetryTimer);
  consecutiveUpdateFailures += 1;
  // 2, 4, 8, 16 minutes, then a 30-minute floor so a permanently failing
  // machine keeps trying without hammering the update feed.
  const delayMinutes = Math.min(
    30,
    2 ** Math.min(consecutiveUpdateFailures, 4),
  );
  log.info(
    `Khaliduo will retry the update in ${delayMinutes} minute(s) after: ${reason}`,
  );
  updateRetryTimer = setTimeout(
    () => {
      updateRetryTimer = null;
      if (runtimeStatus.updateStatus === "ready") {
        // The download survived; only the installation needs another attempt.
        void installDownloadedUpdate();
        return;
      }
      void checkForUpdates();
    },
    delayMinutes * 60 * 1000,
  );
}

async function checkForUpdates(
  manual = false,
  showErrorDialog = manual,
): Promise<UpdateActionResult> {
  if (!app.isPackaged) {
    const message = "Updates are only available in the installed Khaliduo app.";
    if (manual) {
      await dialog.showMessageBox({
        type: "info",
        title: "Khaliduo Updates",
        message: "Automatic updates run in the installed Khaliduo app.",
        detail: "The development preview does not install updates.",
      });
    }
    return { success: false, message };
  }
  if (isUpdateCheckRunning) {
    return { success: true, message: "An update check is already running." };
  }
  if (
    runtimeStatus.updateStatus === "available" ||
    runtimeStatus.updateStatus === "downloading"
  ) {
    return { success: true, message: "The update is already downloading." };
  }
  if (runtimeStatus.updateStatus === "ready") {
    return { success: true, message: "The update is ready to install." };
  }
  if (runtimeStatus.updateStatus === "installing" || isInstallingUpdate) {
    return { success: true, message: "The update installation has started." };
  }

  manualUpdateCheckRequested = manual;
  isUpdateCheckRunning = true;
  setUpdateStatus("checking", { percent: null });
  try {
    await autoUpdater.checkForUpdates();
    return { success: true };
  } catch (error) {
    setUpdateStatus("error", { percent: null });
    scheduleUpdateRetry("the update check failed");
    log.error("Khaliduo update check failed", safeErrorForLog(error));
    const message = getUserFacingError(
      error,
      "Khaliduo could not check for updates. Check the internet connection and try again.",
    );
    if (manual && showErrorDialog) {
      await showUpdateMessage({
        type: "error",
        title: "Khaliduo Updates",
        message: "Khaliduo could not check for updates.",
        detail:
          "Check the internet connection and try again from the notification-area icon.",
      });
    }
    return { success: false, message };
  } finally {
    isUpdateCheckRunning = false;
    rebuildTrayMenu();
  }
}

async function preserveTrackingBeforeUpdate() {
  try {
    recalculateWorkedTime();
    checkpointActiveLocalTrackingSession(true);
    await flushForegroundActivitySegment();
  } catch (error) {
    log.warn(
      "Could not persist foreground activity before installing the update",
      safeErrorForLog(error),
    );
  }
  if (hasTrackingSession() && runtimeStatus.enrolled) {
    try {
      // Persist the latest counters without ending the work session. After the
      // updater restarts Khaliduo, automatic startup reconnects to this same
      // open session instead of creating a sign-out/sign-in break.
      await heartbeatTick({ refreshMetadata: false });
    } catch (error) {
      log.warn(
        "Could not persist the active session before installing the update",
        safeErrorForLog(error),
      );
    }
  }
  // Keep heartbeat, duration, screenshot, and queue timers alive until Electron
  // actually begins quitting. Some older installers returned from
  // quitAndInstall without closing the app, which left a visible employee app
  // running but silently stopped all tracking.
}

function clearUpdateInstallRecoveryTimer() {
  if (!updateInstallRecoveryTimer) return;
  clearTimeout(updateInstallRecoveryTimer);
  updateInstallRecoveryTimer = null;
}

function recoverFromFailedUpdateInstall(reason: string) {
  clearUpdateInstallRecoveryTimer();
  recordFailedUpdateInstall(runtimeStatus.updateVersion);
  isInstallingUpdate = false;
  isQuitting = false;
  quitNotificationSent = false;
  setUpdateStatus("ready", {
    version: runtimeStatus.updateVersion,
    percent: 100,
  });
  if (hasTrackingSession() && runtimeStatus.enrolled) {
    startTimers();
  }
  updateDisplaySleepBlocker();
  startCrashRecoveryWatchdog(crashRecoveryAttempt(process.argv));
  startUpdateCheckSchedule();
  scheduleUpdateRetry(reason);
}

function getUpdateInstallAttemptPath() {
  return path.join(app.getPath("userData"), "update-install-attempt.json");
}

function readUpdateInstallAttempt(): UpdateInstallAttempt | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(getUpdateInstallAttemptPath(), "utf-8"),
    ) as Partial<UpdateInstallAttempt>;
    if (typeof parsed.version !== "string") return null;
    return {
      version: parsed.version,
      failedAttempts: Number(parsed.failedAttempts) || 0,
      attemptedAt: String(parsed.attemptedAt ?? ""),
    };
  } catch {
    return null;
  }
}

function writeUpdateInstallAttempt(attempt: UpdateInstallAttempt | null) {
  try {
    if (!attempt) {
      fs.rmSync(getUpdateInstallAttemptPath(), { force: true });
      return;
    }
    fs.writeFileSync(
      getUpdateInstallAttemptPath(),
      JSON.stringify(attempt, null, 2),
      "utf-8",
    );
  } catch (error) {
    log.warn(
      "Could not record the update install attempt",
      safeErrorForLog(error),
    );
  }
}

/** Counts an install that failed while Khaliduo kept running. */
function recordFailedUpdateInstall(version: string | null) {
  if (!version) return;
  const previous = readUpdateInstallAttempt();
  writeUpdateInstallAttempt({
    version,
    failedAttempts:
      (previous?.version === version ? previous.failedAttempts : 0) + 1,
    // Empty: this failure is already counted (see reconcileUpdateInstallAttempt).
    attemptedAt: "",
  });
}

/**
 * Runs once at startup. An install started before this launch either left the
 * new version running (done) or the old one (the installer quit silently, e.g.
 * because a Khaliduo process could not be closed). Count the failure so later
 * attempts switch to the visible installer.
 */
function reconcileUpdateInstallAttempt() {
  const attempt = readUpdateInstallAttempt();
  if (!attempt) return;
  if (installAttemptOutcome(attempt, app.getVersion()) === "installed") {
    log.info(`Khaliduo update ${attempt.version} installed successfully`);
    writeUpdateInstallAttempt(null);
    return;
  }
  if (attempt.attemptedAt === "") return;
  const failedAttempts = attempt.failedAttempts + 1;
  log.error(
    `Khaliduo update ${attempt.version} did not install (still on ${app.getVersion()}, failed attempt ${failedAttempts})`,
  );
  // Clearing attemptedAt keeps a later ordinary launch of the old build from
  // counting the same failure again.
  writeUpdateInstallAttempt({ ...attempt, failedAttempts, attemptedAt: "" });
}

/**
 * The heartbeat says whether this build is below the supported version. When it
 * is, look for the update now and keep looking every couple of minutes instead
 * of every 15; a downloaded update installs straight away as usual.
 */
function applyUpdateRequired(required: boolean) {
  if (!app.isPackaged || runtimeStatus.updateRequired === required) return;
  runtimeStatus.updateRequired = required;
  startUpdateCheckSchedule();
  notifyRendererStatus();
  if (!required) return;
  log.warn(
    `Khaliduo ${app.getVersion()} is no longer supported by the server; updating now`,
  );
  mainWindow?.webContents.send("agent:update-required", {
    version: runtimeStatus.updateVersion,
  });
  // Every device learns about a release from its next heartbeat. Spread the
  // first check over a few minutes so they do not all start the large download
  // from the server at the same moment.
  if (initialUpdateCheckTimer) clearTimeout(initialUpdateCheckTimer);
  initialUpdateCheckTimer = setTimeout(
    runScheduledUpdatePass,
    Math.floor(Math.random() * 3 * 60_000),
  );
}

function notifyUpdateDownloading(version: string | null) {
  if (!version || updateDownloadNotifiedVersion === version) return;
  updateDownloadNotifiedVersion = version;
  if (!Notification.isSupported()) return;
  new Notification({
    title: `Khaliduo update ${version}`,
    body: "Downloading now. It installs automatically and Khaliduo restarts by itself; your tracked time is kept.",
    icon: getAppIconPath(),
  }).show();
}

async function installDownloadedUpdate(): Promise<UpdateActionResult> {
  if (isInstallingUpdate || runtimeStatus.updateStatus === "installing") {
    return { success: true, message: "The update installation has started." };
  }
  if ((isExamWindowOpen() || examHold.serverHoldActive()) && runtimeStatus.updateStatus === "ready") {
    // Spec 022: installing restarts Khaliduo and would close the exam window or
    // interrupt an exam in progress (server hold, bounded by hold_until; a
    // failed poll means no hold, so this never waits without bound).
    updateInstallDeferredForExam = true;
    log.info("Update installation waits until the exam ends");
    return {
      success: false,
      message: "The update will install after your exam ends.",
    };
  }
  if (runtimeStatus.updateStatus !== "ready") {
    return {
      success: false,
      message:
        runtimeStatus.updateStatus === "downloading" ||
        runtimeStatus.updateStatus === "available"
          ? "The update is still downloading."
          : "No downloaded update is ready to install.",
    };
  }
  isInstallingUpdate = true;
  setUpdateStatus("installing", {
    version: runtimeStatus.updateVersion,
    percent: 100,
  });
  setUpdateAttention(false);
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (initialUpdateCheckTimer) clearTimeout(initialUpdateCheckTimer);
  if (updateRetryTimer) {
    clearTimeout(updateRetryTimer);
    updateRetryTimer = null;
  }
  log.info(
    `Installing Khaliduo update ${runtimeStatus.updateVersion ?? ""} automatically`,
  );
  await preserveTrackingBeforeUpdate();
  const installVersion = runtimeStatus.updateVersion;
  const previousAttempt = readUpdateInstallAttempt();
  const silent = silentInstallAllowed(previousAttempt, installVersion);
  if (installVersion) {
    writeUpdateInstallAttempt({
      version: installVersion,
      failedAttempts:
        previousAttempt?.version === installVersion
          ? previousAttempt.failedAttempts
          : 0,
      attemptedAt: trackingNowDate().toISOString(),
    });
  }
  if (!silent) {
    log.warn(
      `Silent installs of ${installVersion} failed before; using the visible installer`,
    );
  }
  // The installer quits silently when a process from the install folder is
  // still running. The input probe is a separate executable there, and the
  // crash watchdog relaunches the old app if Khaliduo exits before its "stop"
  // message arrives, so end both before the installer starts.
  inputIntegrityMonitor.stop();
  stopCrashRecoveryWatchdog({ terminate: true });
  isQuitting = true;
  quitNotificationSent = true;
  // Arm recovery before quitAndInstall. Electron can emit before-quit inside
  // that call, and clearing this watchdog there left the still-visible app on
  // "Installing update" forever when NSIS failed to take over.
  clearUpdateInstallRecoveryTimer();
  updateInstallRecoveryTimer = setTimeout(() => {
    if (!isInstallingUpdate || !isQuitting) return;
    log.error(
      "The downloaded update did not close Khaliduo; tracking has been restored",
    );
    recoverFromFailedUpdateInstall(
      "the downloaded update did not close the application",
    );
  }, UPDATE_INSTALL_RECOVERY_MS);
  try {
    autoUpdater.quitAndInstall(silent, true);
    return { success: true };
  } catch (error) {
    recoverFromFailedUpdateInstall(
      "the downloaded update could not be installed",
    );
    log.error(
      "Could not launch the downloaded update installer",
      safeErrorForLog(error),
    );
    return {
      success: false,
      message: getUserFacingError(error, "Could not install the update."),
    };
  }
}

/**
 * One scheduled pass of the updater. An installer that finished downloading but
 * failed to launch must be retried on the next tick, otherwise the app sits on
 * "ready" forever and every later check short-circuits on that same status.
 */
function runScheduledUpdatePass() {
  if (
    updateDownloadStalled({
      status: runtimeStatus.updateStatus,
      lastProgressAt: lastUpdateProgressAt,
      now: trackingNowMs(),
    })
  ) {
    log.warn(
      "The update download made no progress for 10 minutes; starting it again",
    );
    lastUpdateProgressAt = null;
    setUpdateStatus("error", { percent: null });
  }
  if (runtimeStatus.updateStatus === "ready" && !isInstallingUpdate) {
    void installDownloadedUpdate();
    return;
  }
  void checkForUpdates();
}

function configureAutoUpdater() {
  if (!app.isPackaged) {
    return;
  }

  reconcileUpdateInstallAttempt();
  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.allowPrerelease = false;
  // Every release publishes the same KhaliduoSetup.exe file name, so the old and
  // new block maps live at one URL and a differential download compares a build
  // against itself. Always fetch the full installer instead.
  autoUpdater.disableDifferentialDownload = true;

  autoUpdater.on("checking-for-update", () => {
    setUpdateStatus("checking", { percent: null });
  });
  autoUpdater.on("update-available", (info) => {
    setUpdateStatus("available", { version: info.version, percent: 0 });
    void (async () => {
      try {
        const installerBytes = Math.max(0, ...info.files.map((file) => file.size ?? 0));
        // Download cache, installer temp and installation may be on different disks.
        for (const directory of [app.getPath("userData"), app.getPath("temp"), path.dirname(app.getPath("exe"))]) {
          if (!updateDownloadFits(await freeDiskBytes(directory), installerBytes)) {
            throw new Error("Free at least 1 GB of disk space before downloading the update.");
          }
        }
        lastUpdateProgressAt = trackingNowMs();
        notifyUpdateDownloading(info.version);
        await autoUpdater.downloadUpdate();
      } catch (error) {
        setUpdateStatus("error", { percent: null });
        scheduleUpdateRetry("update download needs disk space or connectivity");
        log.warn("Update download deferred; tracking continues", safeErrorForLog(error));
      }
    })();
  });
  autoUpdater.on("download-progress", (progress) => {
    lastUpdateProgressAt = trackingNowMs();
    setUpdateStatus("downloading", {
      version: runtimeStatus.updateVersion,
      percent: progress.percent,
    });
  });
  autoUpdater.on("update-not-available", async () => {
    setUpdateStatus("up-to-date", { version: null, percent: null });
    consecutiveUpdateFailures = 0;
    if (manualUpdateCheckRequested) {
      manualUpdateCheckRequested = false;
      await showUpdateMessage({
        type: "info",
        title: "Khaliduo Updates",
        message: "Khaliduo is up to date.",
        detail: `You are using version ${app.getVersion()}.`,
      });
    }
  });
  autoUpdater.on("update-downloaded", (event) => {
    lastUpdateProgressAt = null;
    setUpdateStatus("ready", { version: event.version, percent: 100 });
    consecutiveUpdateFailures = 0;
    log.info(
      `Khaliduo update ${event.version} is ready; automatic installation is starting now`,
    );
    void installDownloadedUpdate().then((result) => {
      if (!result.success) {
        log.error(
          "Automatic update installation could not start",
          result.message,
        );
      }
    });
  });
  autoUpdater.on("error", (error) => {
    const failedDuringInstall = isInstallingUpdate || isQuitting;
    if (failedDuringInstall) {
      recoverFromFailedUpdateInstall(
        "the updater reported an installation error",
      );
    } else {
      isInstallingUpdate = false;
      setUpdateStatus("error", { percent: null });
      scheduleUpdateRetry("the updater reported an error");
    }
    manualUpdateCheckRequested = false;
    log.error("Khaliduo automatic update error", safeErrorForLog(error));
  });

  initialUpdateCheckTimer = setTimeout(runScheduledUpdatePass, 1_000);
  startUpdateCheckSchedule();
}

/**
 * (Re)arms the periodic update pass. Starting an installation clears it because
 * the app is about to exit; if that installation never happens the schedule has
 * to come back, or the device silently stops looking for updates.
 */
function startUpdateCheckSchedule() {
  if (!app.isPackaged) {
    return;
  }
  const configuredInterval = Number.parseInt(
    process.env.UPDATE_CHECK_INTERVAL_MINUTES ?? "15",
    10,
  );
  const updateCheckIntervalMinutes = runtimeStatus.updateRequired
    ? REQUIRED_UPDATE_CHECK_INTERVAL_MINUTES
    : Number.isFinite(configuredInterval)
      ? Math.max(5, Math.min(1_440, configuredInterval))
      : 15;
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  updateCheckTimer = setInterval(
    runScheduledUpdatePass,
    updateCheckIntervalMinutes * 60 * 1000,
  );
  log.info(
    `Khaliduo will check for updates every ${updateCheckIntervalMinutes} minutes`,
  );
}

function wireSystemEvents() {
  // Startup can happen while Windows is already locked, without a new lock
  // event for this process. Initialize the physical fact before any heartbeat.
  screenLocked = powerMonitor.getSystemIdleState?.(1) === "locked";
  onAcPower = !powerMonitor.isOnBatteryPower();
  powerMonitor.on("on-ac", () => {
    onAcPower = true;
    log.info("AC power detected");
  });
  powerMonitor.on("on-battery", () => {
    onAcPower = false;
    log.info("Battery power detected; screenshot capture continues");
  });
  powerMonitor.on("lock-screen", () => {
    // Physical lock state is always recorded, independent of work intent (D5).
    recalculateWorkedTime();
    screenLocked = true;
    invalidateInFlightScreenshotCaptures();
    if (waitingForInputAfterIdleSessionClose) {
      runtimeStatus.trackingStatus = "locked";
    } else {
      void sendStateEvent("screen_locked", "locked");
    }
    log.info("Windows lock detected");
  });

  powerMonitor.on("unlock-screen", () => {
    // Always clear the physical lock flag first — even when work stays stopped —
    // so screenshot eligibility and displayed state stop reporting "locked" after
    // the machine is physically unlocked (D5).
    screenLocked = false;
    lastDurationTickAt = trackingElapsedMs();
    idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
    if (
      !physicalResumeShouldResumeWork({
        manualPauseActive: unpaidPauseActive,
        trackingStoppedByUser: trackingPausedByUser,
      })
    ) {
      // The employee explicitly paused/stopped. Unlocking the machine must not
      // post an active transition or resume accrual — the pause intent outlives
      // the physical lock state. Restore the resting work-intent status so the UI
      // no longer shows "locked", then let the employee resume work from the UI.
      runtimeStatus.trackingStatus = trackingPausedByUser ? "paused" : "idle";
      notifyRendererStatus();
      rebuildTrayMenu();
      log.info("Windows unlock detected while paused; tracking stays paused");
      return;
    }
    if (!resumeAfterIdleSessionClose()) {
      void sendStateEvent("screen_unlocked", "active");
    }
    log.info("Windows unlock detected");
  });

  powerMonitor.on("suspend", () => {
    // Physical sleep state is always recorded, independent of work intent (D5).
    recalculateWorkedTime();
    systemSleeping = true;
    invalidateInFlightScreenshotCaptures();
    if (waitingForInputAfterIdleSessionClose) {
      runtimeStatus.trackingStatus = "sleeping";
    } else {
      void sendStateEvent("system_suspended", "sleeping");
    }
    log.info("System suspend detected");
  });

  powerMonitor.on("resume", () => {
    // Always clear the physical sleep flag first, even when work stays stopped, so
    // eligibility and displayed state recover after the machine wakes (D5).
    systemSleeping = false;
    lastDurationTickAt = trackingElapsedMs();
    idleSecondsBeforeCurrentIdle = runtimeStatus.idleSeconds;
    if (
      !physicalResumeShouldResumeWork({
        manualPauseActive: unpaidPauseActive,
        trackingStoppedByUser: trackingPausedByUser,
      })
    ) {
      // Resuming from sleep must not undo an explicit pause/stop; keep the
      // paused intent but restore the resting status so the UI stops showing
      // "sleeping", and let the employee resume work from the UI.
      runtimeStatus.trackingStatus = trackingPausedByUser ? "paused" : "idle";
      notifyRendererStatus();
      rebuildTrayMenu();
      log.info("System resume detected while paused; tracking stays paused");
      return;
    }
    if (!resumeAfterIdleSessionClose()) {
      void sendStateEvent("system_resumed", "active");
    }
    log.info("System resume detected");
  });
}

// Last-resort visibility: without these, an unhandled rejection during startup
// leaves the process alive but broken — no tray, no tracking — while still
// holding the single-instance lock, so relaunching silently fails. Log it so
// the failure is diagnosable instead of invisible.
process.on("uncaughtException", (error) => {
  log.error("Uncaught exception in the main process", safeErrorForLog(error));
});
process.on("unhandledRejection", (reason) => {
  log.error(
    "Unhandled promise rejection in the main process",
    safeErrorForLog(reason),
  );
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

app.on("second-instance", (_event, commandLine) => {
  if (!isCrashRecoveryLaunch(commandLine)) {
    showMainWindow();
  }
  // Another copy was just launched; if it was the old all-users install it may
  // point the startup entry back at itself before exiting. Re-claim it.
  void ensureStartupEntryPointsHere("another Khaliduo was launched");
  setTimeout(
    () => void ensureStartupEntryPointsHere("after another Khaliduo launched"),
    15_000,
  );
});

app.on("before-quit", (event) => {
  // Spec 022: quitting with the exam window open asks the same question as
  // closing it. An update install never reaches here with the window open
  // (it waits for the exam), so it is not asked.
  if (!quitNotificationSent && !isInstallingUpdate && !examQuitConfirmed && isExamWindowOpen()) {
    event.preventDefault();
    void confirmQuitWithExamWindow().then((close) => {
      if (!close) return;
      examQuitConfirmed = true;
      app.quit();
    });
    return;
  }
  isQuitting = true;
  stopCrashRecoveryWatchdog();
  updateDisplaySleepBlocker();
  if (shouldClearInstallRecoveryOnBeforeQuit(isInstallingUpdate)) {
    clearUpdateInstallRecoveryTimer();
  }
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (initialUpdateCheckTimer) clearTimeout(initialUpdateCheckTimer);

  if (quitNotificationSent) {
    clearRuntimeTimers();
    return;
  }

  event.preventDefault();
  quitNotificationSent = true;
  // Bank the pre-intent interval once before isQuitting freezes accrual (G3).
  recalculateWorkedTime({ finalCheckpoint: true });
  const sessionId = currentSessionId;
  const eventId = randomUUID();
  const endedAt = trackingNowDate().toISOString();
  closeActiveLocalTrackingSession(endedAt, "app_quit");
  inputIntegrityMonitor.stop();
  const activeSeconds = runtimeStatus.activeSeconds;
  const idleSeconds = runtimeStatus.idleSeconds;
  // Snapshot the in-flight transition predecessors BEFORE clearRuntimeTimers so
  // Quit can serialize End behind them (clearRuntimeTimers does not touch these,
  // but capturing first keeps the ordering intent explicit).
  const quitPredecessors = [
    manualPauseTransitionPromise,
    automaticIdleStartPromise,
    automaticIdleFinishPromise,
  ].filter((promise): promise is Promise<boolean> => Boolean(promise));
  clearRuntimeTimers();
  // clearRuntimeTimers initiates the buffered foreground-activity flush. That
  // upload posts a foreground_activity event to the SAME /events endpoint as End,
  // so End must be ordered behind it too — otherwise a closed session drops the
  // foreground evidence. Capture the promise the teardown just started (F1).
  const foregroundFlush = pendingForegroundActivityFlush;
  pendingForegroundActivityFlush = null;
  currentSessionId = null;
  runtimeStatus.sessionStartedAt = null;
  runtimeStatus.trackingStatus = "offline";

  // Durability BEFORE the predecessor/foreground waits: persist End to the
  // durable outbox now, so a process kill during those awaits still closes the
  // session on next launch (O1). The sentinel created_at makes it sort LAST in
  // this session's group, so a predecessor's failure row (enqueued later, with a
  // real timestamp) still delivers first — durability without order inversion.
  if (sessionId) {
    enqueuePendingEvent({
      id: eventId,
      method: "POST",
      endpoint: `/agent/sessions/${sessionId}/end`,
      payload: {
        event_id: eventId,
        ended_at: endedAt,
        active_seconds: activeSeconds,
        idle_seconds: idleSeconds,
        reason: "Khaliduo quit",
      },
      idempotencyKey: eventId,
      createdAt: FINALIZATION_ORDER_SENTINEL,
    });
  }

  // Quit shares the ordered-finalization contract with Stop/sign-out: End must
  // never reach the backend ahead of an earlier manual-pause / automatic-idle
  // transition or a queued predecessor for this session. The End is already
  // durable (above); after the predecessors and foreground upload settle, it is
  // either sent directly (removing the now-redundant durable row) or left in the
  // queue for ordered replay behind a still-pending predecessor (D1).
  const deliverEnd = sessionId
    ? (async () => {
        let predecessorsDelivered = true;
        for (const predecessor of quitPredecessors) {
          if (!(await predecessor)) {
            predecessorsDelivered = false;
          }
        }
        // Await the in-flight foreground-activity upload before End. It resolves
        // once the event is delivered (now durable server-side, ordered before
        // End) or, on failure, once it has enqueued its own durable row — which
        // hasPendingEventsForSession then detects so End is queued behind it.
        if (foregroundFlush) {
          try {
            await foregroundFlush;
          } catch (error) {
            log.warn(
              "Foreground flush during quit failed",
              safeErrorForLog(error),
            );
          }
        }
        // `hasPendingEventsForSession(sessionId, eventId)` excludes our own
        // durable End row, so it reports only genuine predecessors (e.g. a failed
        // Pause that queued behind us).
        if (
          !predecessorsDelivered ||
          hasPendingEventsForSession(sessionId, eventId)
        ) {
          // A predecessor is queued: leave the durable End in place — it is
          // already ordered last — and flush the queue in causal order.
          try {
            await syncPendingQueues(true);
          } catch (error) {
            log.warn(
              "Final ordered flush during quit failed; End remains durably queued",
              safeErrorForLog(error),
            );
          }
          return;
        }
        try {
          await endSession({
            sessionId,
            activeSeconds,
            idleSeconds,
            reason: "Khaliduo quit",
            endedAt,
            eventId,
          });
          // Delivered directly; drop the now-redundant durable row so it is not
          // re-sent on next launch (the server would dedupe by event_id anyway).
          markPendingEventUploaded(eventId);
        } catch (error) {
          // Direct send failed, but End is already durably queued (with correct
          // ordering) — leave it for retry rather than enqueuing a duplicate.
          log.warn(
            "Failed to close the work session before quitting; End remains durably queued",
            safeErrorForLog(error),
          );
        }
      })()
    : Promise.resolve();

  // Bound the whole finalization: the End is already durable, so if predecessors
  // or the queue flush hang past the deadline we still exit and let next launch
  // deliver in order, rather than blocking quit indefinitely. Promise.race cannot
  // cancel the losing wait, but the process exits immediately after, so the
  // abandoned continuation has no lasting effect.
  const finishSession = (async () => {
    let deadlineHandle: ReturnType<typeof setTimeout> | null = null;
    const deadlineReached = new Promise<"deadline">((resolve) => {
      deadlineHandle = setTimeout(
        () => resolve("deadline"),
        SHUTDOWN_FINALIZATION_DEADLINE_MS,
      );
    });
    const outcome = await Promise.race([
      deliverEnd.then(() => "done" as const),
      deadlineReached,
    ]);
    if (deadlineHandle) clearTimeout(deadlineHandle);
    if (outcome === "deadline") {
      log.warn(
        "Shutdown finalization exceeded its deadline; End is durably queued for next-launch delivery",
      );
    }
  })();

  void finishSession.finally(() => {
    app.quit();
  });
});

app.whenReady().then(async () => {
  if (process.platform === "win32") {
    app.setAppUserModelId("com.kentconsultancy.khaliduo");
  }
  log.initialize();
  log.info("Khaliduo agent starting");
  capturePause.start();
  assessmentNotices.start();
  try {
    const recoveryAttempt = crashRecoveryAttempt(process.argv);
    const launchedForCrashRecovery = isCrashRecoveryLaunch(process.argv);
    startCrashRecoveryWatchdog(recoveryAttempt);
    await initializeLocalDatabase();
    await refreshStorageBudget();
    // clearCache does not clear cookies, localStorage, identity or the outbox.
    const clearDisposableCache = () => session.defaultSession.clearCache().catch(
      (error) => log.warn("Disposable cache cleanup failed", safeErrorForLog(error)),
    );
    void clearDisposableCache();
    setInterval(() => void clearDisposableCache(), 6 * 60 * 60 * 1000).unref();
    setInterval(() => void refreshStorageBudget().then(() => notifyRendererStatus()), 60_000).unref();
    setInterval(() => void maintainScreenshotRetention(), 60_000).unref();
    void maintainScreenshotRetention();
    setPendingSyncListener(() => requestImmediateQueueSync());
    setTransportRecoveryListener(() => requestImmediateQueueSync(true));
    hydrateIdentityStatus();
    // Spec 022: an exam may be in progress (tracker restarted during it); check
    // once before any prompt takes focus. Bounded; a failed check = no hold.
    startExamHoldStartupCheck();
    // Restart-safe cleanup: if a previous run crashed after marking a screenshot
    // terminal but before deleting its file, remove the orphan now.
    cleanupTerminalScreenshotFiles();
    const launchedByWindowsStartup =
      process.argv.includes("--autostart") || process.argv.includes("--hidden");
    const launchedAfterSilentUpdate =
      process.argv.includes("--updated") || process.argv.includes("--force-run");
    const launchedInBackground =
      launchedByWindowsStartup || launchedAfterSilentUpdate || launchedForCrashRecovery;
    // Load persisted intent and decide whether a crash-recovery relaunch has
    // anything to recover. A Windows-login launch resets a saved pause; a crash
    // recovery relaunch preserves the employee's saved Stop/Pause so the watchdog
    // never silently resumes work that was intentionally ended.
    const crashRecoveryHasWork = loadLaunchTrackingPreferences({
      launchedByWindowsStartup,
      launchedForCrashRecovery,
    });
    // Restore the durable meeting store: active meetings, ended meetings still
    // waiting to sync, and any failed start/end awaiting reconciliation. If a
    // restored meeting's expected end has passed, close it at that bound.
    loadMeetings();
    maybeAutoEndMeeting();
    startTrackingHealthMonitoring();
    // Meeting auto-end and delivery run for the whole app lifetime, even while
    // tracking is stopped (clearRuntimeTimers never touches this timer).
    setInterval(() => void meetingMaintenanceTick(), 15_000);
    // Like meeting maintenance, the new-workday watcher runs even while tracking
    // is stopped, which is exactly when an overnight Stop must be cleared.
    newWorkdayStartTick();
    setInterval(newWorkdayStartTick, 15_000);
    if (launchedForCrashRecovery && !crashRecoveryHasWork) {
      // Not enrolled (e.g. after logout) or explicitly stopped: nothing to
      // recover, and resuming would be wrong. Exit so no hidden process lingers.
      log.info(
        "Crash recovery found nothing to recover (not enrolled or intentionally stopped)",
      );
      stopCrashRecoveryWatchdog();
      app.exit(0);
      return;
    }
    // Otherwise continue into normal startup, which consults the server and
    // recovers BOTH interrupted online sessions (no open local row) and offline
    // local-only sessions — instead of exiting before the server is queried.
    configureAutoStart();
    // The old all-users copy can re-point the startup entry at any time.
    setInterval(
      () => void ensureStartupEntryPointsHere("periodic check"),
      5 * 60 * 1000,
    );
    setTimeout(() => void maybeOfferLegacyCleanup(), 20_000);
    wireSystemEvents();

    tray = new Tray(
      createTrayImage(runtimeStatus.enrolled ? "#1f7a4d" : "#b7791f"),
    );
    tray.on("click", () => showMainWindow());
    tray.on("double-click", () => showMainWindow());
    rebuildTrayMenu();

    await createMainWindow();
    configureAutoUpdater();
    if (!launchedInBackground) {
      showMainWindow();
    }
    if (runtimeStatus.enrolled) {
      // Screenshot monitoring is an independent company policy and always runs
      // for an enrolled device. Work tracking only auto-starts when it is
      // genuinely expected — this respects a preserved Pause (unpaidPauseActive)
      // on crash recovery, not just an explicit Stop.
      startScreenshotMonitoring();
      if (automaticTrackingIsExpected()) {
        await startTrackingAutomatically();
      }
    }
    rebuildTrayMenu();
  } catch (error) {
    // Never linger as an invisible, lock-holding zombie. Exit non-zero so the
    // single-instance lock is released and the crash-recovery watchdog can
    // relaunch the agent instead of the user seeing a silently dead process.
    log.error("Khaliduo agent failed to start", safeErrorForLog(error));
    app.exit(1);
  }
});

app.on("window-all-closed", () => undefined);

ipcMain.handle("agent:get-status", () => runtimeStatusPayload());

ipcMain.handle("agent:sync-now", async () => {
  await syncNow();
  notifyRendererStatus();
  return { success: runtimeStatus.connectionStatus === "online" };
});

// --- Developer diagnostics panel (audit-logged support tool) ---

// The renderer needs the trigger word to match keystrokes; it never receives
// the passcode. When the feature is off, report an empty trigger so the
// renderer wires up nothing.
ipcMain.handle("diag:config", () => ({
  enabled: diagnosticsEnabled,
  trigger: diagnosticsEnabled ? DIAGNOSTICS_TRIGGER : "",
}));

ipcMain.handle("diag:unlock", async (_event, passcode: unknown) => {
  if (!diagnosticsEnabled) return { ok: false };
  const ok =
    typeof passcode === "string" && passcode === DIAGNOSTICS_PASSCODE;
  if (!ok) {
    log.warn("Diagnostics unlock attempt rejected");
    return { ok: false };
  }
  diagnosticsUnlocked = true;
  const snapshot = diagnosticsSnapshot();
  log.info("Diagnostics panel opened", {
    device: snapshot.deviceName,
    employee: snapshot.employeeName,
  });
  // Record the open in the company audit log (best-effort; still useful offline).
  try {
    await recordDiagnosticsOpen({
      appVersion: snapshot.appVersion,
      network: snapshot.network,
      unsynced: snapshot.unsynced as unknown as Record<string, number>,
    });
  } catch (error) {
    log.warn("Could not record diagnostics-open to the audit log", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return { ok: true, snapshot };
});

ipcMain.handle("diag:snapshot", () => {
  if (!diagnosticsEnabled || !diagnosticsUnlocked) return null;
  return diagnosticsSnapshot();
});

ipcMain.handle("diag:resync", async () => {
  if (!diagnosticsEnabled || !diagnosticsUnlocked) return { success: false };
  await syncNow();
  notifyRendererStatus();
  return {
    success: runtimeStatus.connectionStatus === "online",
    snapshot: diagnosticsSnapshot(),
  };
});

ipcMain.handle("diag:export-logs", async () => {
  if (!diagnosticsEnabled || !diagnosticsUnlocked) return { saved: false };
  const snapshot = diagnosticsSnapshot();
  const stamp = snapshot.capturedAt.replace(/[:.]/g, "-");
  const suggested = `khaliduo-diagnostics-${snapshot.deviceName}-${stamp}.txt`.replace(
    /[^\w.-]/g,
    "_",
  );
  const saveOptions = {
    title: "Export diagnostics and logs",
    defaultPath: suggested,
    filters: [{ name: "Text", extensions: ["txt"] }],
  };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, saveOptions)
    : await dialog.showSaveDialog(saveOptions);
  if (result.canceled || !result.filePath) return { saved: false };

  const { current, previous } = diagnosticsLogPaths();
  const readTail = (file: string, maxBytes: number) => {
    try {
      const data = fs.readFileSync(file);
      return data.length > maxBytes
        ? data.subarray(data.length - maxBytes).toString("utf-8")
        : data.toString("utf-8");
    } catch {
      return "";
    }
  };
  const parts = [
    "=== Khaliduo diagnostics ===",
    JSON.stringify(snapshot, null, 2),
    "",
    "=== Previous log (tail) ===",
    readTail(previous, 512 * 1024),
    "",
    "=== Current log (tail) ===",
    readTail(current, 1024 * 1024),
    "",
  ];
  try {
    fs.writeFileSync(result.filePath, parts.join("\n"), "utf-8");
    log.info("Diagnostics exported", { path: result.filePath });
    return { saved: true, path: result.filePath };
  } catch (error) {
    log.warn("Diagnostics export failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { saved: false };
  }
});

ipcMain.on("agent:set-idle-alert-attention", (_, active: boolean) => {
  setIdleAlertAttention(Boolean(active));
});

ipcMain.on("agent:set-update-attention", (_, active: boolean) => {
  setUpdateAttention(Boolean(active));
});

ipcMain.handle("agent:check-for-updates", async () => {
  try {
    return await checkForUpdates(true, false);
  } catch (error) {
    log.error("Manual update check failed", safeErrorForLog(error));
    return {
      success: false,
      message: getUserFacingError(error, "Could not check for updates."),
    };
  }
});

ipcMain.handle("agent:install-update", async () => {
  try {
    return await installDownloadedUpdate();
  } catch (error) {
    log.error("Update installation failed", safeErrorForLog(error));
    setUpdateAttention(true);
    return {
      success: false,
      message: getUserFacingError(error, "Could not install the update."),
    };
  }
});

ipcMain.handle(
  "agent:enroll-with-credentials",
  async (_, email: string, password: string) => {
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return { success: false, message: "Email and password are required." };
    }

    // Admission control: a sign-out that is still draining its final End/queue
    // owns the identity teardown. Persisting a NEW enrollment now would be
    // erased by that logout's cleanup finally (G2). Reject before any network
    // call can persist credentials; the user can retry once sign-out finishes.
    if (isSigningOut) {
      return {
        success: false,
        message:
          "Signing out of the previous account. Try again once sign-out finishes.",
      };
    }

    // Exclusive-ownership admission (I1): only one enrollment operation may be in
    // flight. A second overlapping request is rejected here — before it makes any
    // network call or can persist credentials — rather than being allowed to race
    // the first to persistence. `enrollmentGeneration` alone is insufficient: it
    // is shared by every request until activation, so two requests could both
    // pass a generation-only check and both write. The reservation below is the
    // exclusive gate; the generation check remains for identity-change detection.
    if (activeEnrollmentToken !== null) {
      return {
        success: false,
        message: "A sign-in is already in progress. Please wait for it to finish.",
      };
    }
    const enrollmentToken = ++enrollmentOperationSeq;
    activeEnrollmentToken = enrollmentToken;
    const enrollmentIdentityGeneration = enrollmentGeneration;
    // Ownership holds only while THIS operation is the reserved one, the identity
    // generation it began under is unchanged, and no sign-out/quit has started.
    // Enforced inside the API helper right before it writes credentials (H1),
    // again before activation, and on every error path (I2).
    const stillOwnsEnrollment = () =>
      activeEnrollmentToken === enrollmentToken &&
      enrollmentGeneration === enrollmentIdentityGeneration &&
      !isSigningOut &&
      !isQuitting;

    try {
      let identity: StoredIdentity;
      try {
        identity = await enrollDeviceWithCredentials(
          email,
          password,
          app.getVersion(),
          stillOwnsEnrollment,
        );
      } catch (error) {
        if ((error as { code?: string })?.code === "ENROLLMENT_SUPERSEDED") {
          // Not a failure of the enrollment itself — a concurrent sign-out or
          // newer enrollment invalidated it. Report a benign, retryable result
          // without flipping the tray/status into the error state.
          return {
            success: false,
            message:
              "Sign-in was interrupted by a sign-out. Try again once it finishes.",
          };
        }
        throw error;
      }

      // Persistence happened, but a logout/quit may have started in the narrow
      // window between the ownership check and here. Do not adopt a stale
      // identity, and do not report success the teardown would then erase.
      if (!stillOwnsEnrollment()) {
        return {
          success: false,
          message:
            "Sign-in was interrupted by a sign-out. Try again once it finishes.",
        };
      }
      await activateEnrolledDevice(identity);
      return { success: true };
    } catch (error) {
      // Ownership check on the error path too (I2): an obsolete HTTP failure from
      // a request a later logout/quit/enrollment invalidated must not mutate the
      // current (e.g. signed-out) runtime/tray. Return a benign cancellation and
      // leave current state untouched; only a failure of the operation that still
      // owns enrollment surfaces the ordinary error UI.
      if (!stillOwnsEnrollment()) {
        return {
          success: false,
          message:
            "Sign-in was interrupted before it completed. Try again.",
        };
      }
      runtimeStatus.trackingStatus = "error";
      tray?.setImage(createTrayImage("#b42318"));
      rebuildTrayMenu();
      log.error("Credential device enrollment failed", {
        message: error instanceof Error ? error.message : "Unknown error",
        code: axios.isAxiosError(error) ? error.code : undefined,
        status: axios.isAxiosError(error) ? error.response?.status : undefined,
      });
      const unavailable =
        axios.isAxiosError(error) &&
        [404, 405, 501].includes(error.response?.status ?? 0);
      return {
        success: false,
        message: unavailable
          ? "Automatic device linking is not enabled on the server yet. Ask an administrator to activate this device, then try again."
          : getUserFacingError(error, "Sign-in and device setup failed."),
      };
    } finally {
      // Release exclusive ownership so the next enrollment can proceed. Only the
      // reserving operation clears it, so a superseding operation's token is left
      // intact.
      if (activeEnrollmentToken === enrollmentToken) {
        activeEnrollmentToken = null;
      }
    }
  },
);

ipcMain.handle("agent:pause-tracking", (_event, options) =>
  pauseTracking(options),
);

ipcMain.handle("agent:resume-tracking", () => resumeTracking());

ipcMain.handle("agent:resume-automatic-idle", () => resumeAutomaticIdle());

ipcMain.handle(
  "agent:start-meeting",
  (
    _event,
    input: {
      title: string;
      reason: string;
      expectedEndMinutes: number;
      projectId?: string | null;
      taskId?: string | null;
    },
  ) => startMeeting(input),
);

ipcMain.handle("agent:end-meeting", () => endMeeting());

ipcMain.handle("agent:refresh-meetings", async () => {
  await syncMeetings();
  await refreshMeetingsList();
  return runtimeStatus.meetings;
});

ipcMain.handle("agent:retry-meeting-sync", () => retryMeetingSync());

ipcMain.handle("agent:confirm-tracking-start", () =>
  confirmFreshSessionStart(),
);

ipcMain.handle("agent:decline-tracking-start", () =>
  declineFreshSessionStart(),
);

ipcMain.handle("agent:logout", () => logoutDevice());

ipcMain.handle("window:minimize", () => {
  mainWindow?.minimize();
});

ipcMain.handle("window:toggle-maximize", () => {
  if (!mainWindow) {
    return;
  }

  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});

ipcMain.handle("window:close", () => {
  mainWindow?.close();
});

function employeePortalUrl() {
  return process.env.KHALIDUO_EMPLOYEE_PORTAL_URL ?? "http://localhost:5174/employee";
}

async function openEmployeePortal(section?: string, taskId?: string, notificationId?: string) {
  try {
    const context = captureSyncContext();
    const { handoff_token: handoffToken } = await createEmployeePortalHandoff();
    if (!context || !syncContextIsCurrent(context)) throw new Error("The employee account changed while opening the portal.");
    const portalUrl = new URL(employeePortalUrl());
    portalUrl.searchParams.set("handoff", handoffToken);
    if (section && ["screenshots", "fingerprints", "assessments", "tasks", "auctions", "task-history", "request-task"].includes(section)) {
      portalUrl.searchParams.set("view", section);
    }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (taskId && uuid.test(taskId)) portalUrl.searchParams.set("task_id", taskId);
    if (notificationId && uuid.test(notificationId)) portalUrl.searchParams.set("notification_id", notificationId);
    await shell.openExternal(portalUrl.toString());
    return { success: true };
  } catch (error) {
    log.error("Employee dashboard handoff failed", safeErrorForLog(error));
    return {
      success: false,
      message: getUserFacingError(
        error,
        "The employee dashboard could not be opened.",
      ),
    };
  }
}

ipcMain.handle("agent:open-employee-dashboard", async (_, section?: string, taskId?: string) => openEmployeePortal(section, taskId));

// ---- Spec 022: Assessments, exam window, Profile and job description -------
// Every call runs here with the device token; the renderer only sees results.
// Input is validated before it reaches the API (agentInputValidation.ts).

type Spec022Result = { success: boolean; data?: unknown; message?: string; code?: string };

function fromMainWindow(event: Electron.IpcMainInvokeEvent): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function spec022ErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError(error)) return undefined;
  if (!error.response) return "NETWORK";
  const code = apiErrorCode(error);
  return typeof code === "string" ? code : undefined;
}

async function spec022Call(
  event: Electron.IpcMainInvokeEvent,
  label: string,
  fallback: string,
  call: () => Promise<unknown>,
): Promise<Spec022Result> {
  if (!fromMainWindow(event)) return { success: false, code: "FORBIDDEN", message: fallback };
  if (!runtimeStatus.enrolled) return { success: false, code: "NOT_SIGNED_IN", message: "Sign in first." };
  try {
    return { success: true, data: await call() };
  } catch (error) {
    log.warn(`${label} failed`, safeErrorForLog(error));
    return { success: false, code: spec022ErrorCode(error), message: getUserFacingError(error, fallback) };
  }
}

const invalidInput = (code: string): Spec022Result => ({ success: false, code, message: "Check the details and try again." });

ipcMain.handle("agent:assessments-summary", (event) =>
  spec022Call(event, "Assessments summary", "Could not load your assessments.", getMyAssessmentsSummary),
);
ipcMain.handle("agent:assessments-catalogue", (event) =>
  spec022Call(event, "Exam catalogue", "Could not load the exam list.", getMyAssessmentCatalogue),
);
ipcMain.handle("agent:assessments-request-exam", (event, input: unknown) => {
  const checked = checkExamRequest(input);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Exam request", "Could not send the request.", () => createMyExamRequest(checked.value));
});
ipcMain.handle("agent:assessments-cancel-request", (event, input: unknown) => {
  const checked = checkCancelRequest(input);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Exam request cancel", "Could not cancel the request.", () =>
    cancelMyExamRequest(checked.value.requestId, checked.value.expectedRevision),
  );
});
ipcMain.handle("agent:open-portal-assessments", async (event) => {
  if (!fromMainWindow(event)) return { success: false };
  return openEmployeePortal("assessments");
});

function examWindowState() {
  return { open: isExamWindowOpen(), opening: isExamWindowOpening() };
}

function notifyExamWindowState() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agent:exam-window-state", examWindowState());
}

ipcMain.handle("agent:exam-window-state-get", (event) => {
  if (!fromMainWindow(event)) return { open: false, opening: false };
  return examWindowState();
});

ipcMain.handle("agent:open-exam-window", async (event, input: unknown) => {
  if (!fromMainWindow(event)) return { success: false, code: "FORBIDDEN" };
  const options = (input && typeof input === "object" ? input : {}) as { language?: unknown; mode?: unknown };
  const language = checkLanguage(options.language);
  const examOrigin = examOriginFrom(process.env.KHALIDUO_EMPLOYEE_PORTAL_URL);
  if (!examOrigin) return { success: false, code: "UNKNOWN" };
  if (options.mode === "link") {
    // The HR-code route: the plain exam link in the default browser.
    await shell.openExternal(buildExamLinkUrl(examOrigin));
    return { success: true };
  }
  if (!runtimeStatus.enrolled) return { success: false, code: "NOT_SIGNED_IN" };
  const wasOpening = isExamWindowOpening();
  try {
    const opened = openExamWindow({
      examOrigin,
      apiOrigin: originOf(getApiBaseUrl()),
      requestTicket: (windowKey) => createExamTicket(windowKey, app.getVersion()),
      language,
      iconPath: getAppIconPath(),
      isQuitting: () => isQuitting,
      onStateChange: (open) => {
        examHold.examWindowChanged();
        notifyExamWindowState();
        if (!open) installUpdateDeferredForExam();
      },
      log: (message, details) => log.info(message, details ?? {}),
    });
    if (!wasOpening) notifyExamWindowState();
    const result = await opened;
    // A Start while an earlier one still waits for its ticket: say so.
    if (result.opening) return { success: false, code: "OPENING" };
    return { success: true, alreadyOpen: result.alreadyOpen };
  } catch (error) {
    const code = classifyTicketError(error);
    log.warn("Exam window could not open", { code });
    return { success: false, code };
  } finally {
    // The opening state settled (opened, refused or failed): tell the screen.
    if (!wasOpening) notifyExamWindowState();
  }
});

ipcMain.handle("agent:profile", (event) =>
  spec022Call(event, "Profile", "Could not load your profile.", getMyProfile),
);
ipcMain.handle("agent:profile-update", (event, input: unknown) => {
  const checked = checkAboutMe((input as { aboutMe?: unknown } | null)?.aboutMe);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Profile update", "Could not save your profile.", () =>
    updateMyProfile({ about_me: checked.value }),
  );
});
ipcMain.handle("agent:profile-correction", (event, input: unknown) => {
  const checked = checkCorrection(input);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Profile correction", "Could not send the correction.", () =>
    createMyProfileCorrection(checked.value),
  );
});
ipcMain.handle("agent:jd-get", (event) =>
  spec022Call(event, "Job description", "Could not load your job description.", getMyJobDescription),
);
ipcMain.handle("agent:jd-approve", (event, versionId: unknown, contentHash: unknown) => {
  const checked = checkUuid(versionId);
  if (!checked.ok) return invalidInput(checked.error);
  // The hash of the text the employee read (optional; anything else is ignored).
  const hash = typeof contentHash === "string" && /^[0-9a-f]{64}$/.test(contentHash) ? contentHash : null;
  return spec022Call(event, "Job description approval", "Could not approve the job description.", () =>
    approveMyJobDescription(checked.value, hash),
  );
});
ipcMain.handle("agent:jd-request-changes", (event, input: unknown) => {
  const id = checkUuid((input as { versionId?: unknown } | null)?.versionId);
  if (!id.ok) return invalidInput(id.error);
  const checked = checkJdComment(input);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Job description change request", "Could not send your request.", () =>
    requestMyJobDescriptionChanges(id.value, checked.value),
  );
});
ipcMain.handle("agent:jd-request-edit", (event, input: unknown) => {
  const checked = checkJdComment(input);
  if (!checked.ok) return invalidInput(checked.error);
  return spec022Call(event, "Job description edit request", "Could not send your request.", () =>
    requestMyJobDescriptionEdit(checked.value),
  );
});
ipcMain.handle("agent:jd-save-pdf", async (event, input: unknown) => {
  const options = (input && typeof input === "object" ? input : {}) as { versionId?: unknown; number?: unknown; title?: unknown };
  const id = checkUuid(options.versionId);
  if (!id.ok) return invalidInput(id.error);
  const loaded = await spec022Call(event, "Job description PDF", "Could not download the PDF.", () =>
    downloadMyJobDescriptionPdf(id.value),
  );
  if (!loaded.success) return loaded;
  const bytes = loaded.data as Buffer;
  if (!looksLikePdf(bytes)) return { success: false, code: "NOT_PDF", message: "The PDF is not ready yet. Try again later." };
  const owner = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const saveOptions = {
    title: "Save job description",
    defaultPath: path.join(app.getPath("documents"), jdPdfFileName({ number: options.number, title: options.title })),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  };
  const choice = owner ? await dialog.showSaveDialog(owner, saveOptions) : await dialog.showSaveDialog(saveOptions);
  if (choice.canceled || !choice.filePath) return { success: true, data: { saved: false } };
  try {
    await fs.promises.writeFile(choice.filePath, bytes);
    return { success: true, data: { saved: true } };
  } catch (error) {
    log.warn("Job description PDF could not be written", safeErrorForLog(error));
    return { success: false, code: "WRITE_FAILED", message: "The file could not be saved there. Choose another folder." };
  }
});

// ---- Spec 023: auction houses. The renderer names a call; the token stays here. ----

async function auctionCall(
  event: Electron.IpcMainInvokeEvent,
  label: string,
  fallback: string,
  call: ((context: NonNullable<ReturnType<typeof captureSyncContext>>) => Promise<unknown>) | null,
): Promise<AuctionResult> {
  const refused = (code: string, message: string): AuctionResult => ({ success: false, code, message, details: {} });
  if (!fromMainWindow(event)) return refused("FORBIDDEN", fallback);
  if (!call) return refused("INVALID_REQUEST", "Check the details and try again.");
  const context = captureSyncContext();
  if (!runtimeStatus.enrolled || !context) return refused("NOT_SIGNED_IN", "Sign in first.");
  try {
    const data = await call(context);
    if (!syncContextIsCurrent(context)) return refused("NOT_SIGNED_IN", "Sign in first.");
    return { success: true, data };
  } catch (error) {
    log.warn(`${label} failed`, safeErrorForLog(error));
    return auctionFailure(error, fallback);
  }
}

ipcMain.handle("agent:auction-call", async (event, input: unknown) => {
  const call = checkAuctionCall(input);
  const result = await auctionCall(event, "Auction houses", "The request could not be completed.",
    call && ((context) => callAuctions(context, call)));
  // A moved card, a share just accepted or an answered request may have become or stopped being a task the timer can name.
  if (result.success && call?.method === "POST" && /\/move$|^\/(offers|requests)\//.test(call.path)) void refreshTasks();
  return result;
});

ipcMain.handle("agent:auction-upload", (event, input: unknown) => {
  const file = checkAuctionUpload(input);
  return auctionCall(event, "Auction file upload", "The file could not be sent.",
    file && ((context) => uploadAuctionFile(context, file)));
});

ipcMain.handle("agent:auction-send-bid", (event, input: unknown) => {
  const bid = checkAuctionBid(input);
  return auctionCall(event, "Auction bid", "The bid could not be sent.",
    bid && ((context) => sendAuctionBid(context, bid)));
});

ipcMain.handle("agent:auction-ask", async (event, input: unknown) => {
  const asked = checkAuctionAsk(input);
  const result = await auctionCall(event, "Task request", "The request could not be sent.",
    asked && ((context) => askForAuctionTask(context, asked)));
  // The house may let them track time on it while it waits.
  if (result.success) void refreshTasks();
  return result;
});

/** The managers' screens inside this window. The sign-in link is the one the portal is opened with. */
ipcMain.handle("agent:auction-manage", async (event, input: unknown) => {
  const asked = checkManagerViewAsk(input);
  const result = await auctionCall(event, "House manager screens", "The managers' screens could not be opened.",
    asked && (async (context) => {
      const { handoff_token: handoff } = await createEmployeePortalHandoff();
      if (!syncContextIsCurrent(context)) return false;
      return loadManagerView(employeePortalUrl(), handoff, asked,
        (errno) => log.warn("House manager screens did not load", { errno }));
    }));
  // Nothing about the link or its failure goes to the page.
  return { success: result.success && result.data === true };
});

ipcMain.handle("agent:auction-hand-in", async (event, input: unknown) => {
  const work = checkAuctionHandIn(input);
  const result = await auctionCall(event, "Auction hand-in", "The work could not be handed in.",
    work && ((context) => handInAuctionWork(context, work)));
  if (result.success) void refreshTasks();
  return result;
});

ipcMain.handle("agent:auction-screenshot", (event, input: unknown) => {
  const shot = checkAuctionShot(input);
  return auctionCall(event, "Auction screenshot", "The screenshot could not be loaded.",
    shot && ((context) => downloadAuctionShot(context, shot)));
});

ipcMain.handle("agent:auction-save-file", async (event, input: unknown): Promise<AuctionResult> => {
  const file = checkAuctionFile(input);
  const loaded = await auctionCall(event, "Auction file download", "The file could not be downloaded.",
    file && ((context) => downloadAuctionFile(context, file)));
  if (!loaded.success || !file || !mainWindow || mainWindow.isDestroyed()) return loaded.success ? { success: true, data: null } : loaded;
  const choice = await dialog.showSaveDialog(mainWindow, {
    title: "Save attachment",
    defaultPath: path.join(app.getPath("downloads"), file.name),
  });
  if (choice.canceled || !choice.filePath) return { success: true, data: null };
  try {
    await fs.promises.writeFile(choice.filePath, loaded.data as Buffer);
    return { success: true, data: null };
  } catch (error) {
    log.warn("Auction file could not be written", safeErrorForLog(error));
    return { success: false, code: "WRITE_FAILED", message: "The file could not be saved there. Choose another folder.", details: {} };
  }
});

const openWork = new OpenWorkRequest();
const liveNotices = new LiveNotices<Electron.Notification>();
let noticeLanguage: NoticeLanguage = "en";

/** The request waits here until the window asks for it, so a page still loading misses nothing. */
function openWorkView(taskId: string | null, type?: string) {
  openWork.ask(syncOwnerKey(activeSyncOwner()) ?? "", taskId, Date.now(), type);
  showMainWindow({ forceForeground: true });
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agent:open-work");
}

ipcMain.handle("agent:take-open-work", (event) =>
  fromMainWindow(event) ? openWork.take(syncOwnerKey(activeSyncOwner())) : null);
ipcMain.on("agent:set-notice-language", (_event, language: unknown) => {
  noticeLanguage = language === "ar" ? "ar" : "en";
});

function showTaskNotice(notice: TaskNotice, context: NonNullable<ReturnType<typeof captureSyncContext>>) {
  if (!Notification.isSupported() || !syncContextIsCurrent(context)) return;
  const notification = new Notification(noticeText(notice, noticeLanguage));
  liveNotices.keep(notification);
  notification.on("click", () => {
    liveNotices.drop(notification);
    if (!syncContextIsCurrent(context)) return;
    if (isHouseNotice(notice)) {
      const seen = checkAuctionCall({ method: "POST", path: "/notices/seen", body: seenBody(notice) });
      // Reading it here is a courtesy; opening the task marks it as well.
      if (seen) void callAuctions(context, seen).catch((error) => log.warn("House notice could not be marked as read", safeErrorForLog(error)));
      openWorkView(notice.task_id, notice.type);
    } else void openEmployeePortal(notice.type === "auction_invited" ? "auctions" : "tasks", notice.task_id ?? undefined, notice.id);
  });
  notification.show();
}

const taskNoticeMonitor = new TaskNotificationMonitor({
  capture: captureSyncContext,
  current: syncContextIsCurrent,
  ownerKey: (context) => syncOwnerKey(context.owner) ?? "",
  load: getTaskNoticeFeed,
  now: () => Date.now(),
  update: (feed) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agent:task-notifications", feed);
  },
  notify: showTaskNotice,
});
const houseNoticeMonitor = new TaskNotificationMonitor({
  capture: captureSyncContext,
  current: syncContextIsCurrent,
  ownerKey: (context) => syncOwnerKey(context.owner) ?? "",
  load: getHouseNotices,
  now: () => Date.now(),
  update: () => undefined,
  pick: pickHouseNotices,
  notify: showTaskNotice,
});
const taskNoticeTimer = setInterval(() => {
  void taskNoticeMonitor.poll();
  if (!runtimeStatus.auctionHouses) return;
  void houseNoticeMonitor.poll();
  void syncTaskChoice();
}, 30_000);
taskNoticeTimer.unref();
// A new session, task or day is looked at soon after it happens. Nothing is asked while all is as it was.
setInterval(() => {
  try {
    watchTaskChoice();
  } catch (error) {
    log.warn("The task choice could not be checked", safeErrorForLog(error));
  }
}, 2_000).unref();
ipcMain.handle("agent:get-task-notifications", () => taskNoticeMonitor.poll());
ipcMain.handle("agent:get-task-board", async (_, view: unknown, page: unknown) => {
  const context = captureSyncContext();
  if (!context) throw new Error("Sign in before loading tasks.");
  if (view !== "tasks" && view !== "auctions") throw new Error("Unsupported task view.");
  if (!Number.isInteger(page) || Number(page) < 1 || Number(page) > 10000) throw new Error("Invalid task page.");
  return getTaskBoard(context, view, Number(page));
});

ipcMain.handle("agent:get-recent-screenshots", async () => {
  try {
    const screenshots = await listAgentRecentScreenshots(4);
    const data = [];
    for (const screenshot of screenshots) {
      try {
        const image = await downloadAgentScreenshot(screenshot.id);
        data.push({
          id: screenshot.id,
          capturedAt: screenshot.captured_at,
          displayName: screenshot.display_name,
          dataUrl: `data:${image.mimeType};base64,${image.content.toString("base64")}`,
        });
        // The home panel renders only the latest capture. Avoid downloading
        // three full images that it never displays.
        break;
      } catch (error) {
        // A legacy database row may outlive its local image. Try the next
        // recent capture instead of failing the entire panel.
        if (apiResponseStatus(error) === 404) continue;
        throw error;
      }
    }
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    notifyRendererStatus();
    rebuildTrayMenu();
    return { success: true, screenshots: data };
  } catch (error) {
    runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
      apiResponseStatus(error),
    );
    notifyRendererStatus();
    rebuildTrayMenu();
    log.error("Recent screenshots could not be loaded", safeErrorForLog(error));
    return {
      success: false,
      message: getUserFacingError(
        error,
        "Recent screenshots could not be loaded.",
      ),
      screenshots: [],
    };
  }
});

// Counts choices made on this computer; a newer one wins over the portal's.
let taskChoices = 0;
let taskSync: Promise<void> | null = null;
const taskMemory = new TaskMemory();
let taskSituation = "";
let taskSwitchTriedAt = Number.NEGATIVE_INFINITY;

/** Only while the timer is counting: switching at any other time would start it again. */
function canApplyPortalFocus() {
  return runtimeStatus.enrolled && Boolean(currentSessionId) &&
    runtimeStatus.trackingStatus === "active" && !runtimeStatus.trackingPaused && !unpaidPauseActive;
}

/** One sign-in of one person: signing out and in again is a new one. */
function taskOwner() {
  return runtimeStatus.enrolled ? `${enrollmentGeneration}|${runtimeStatus.deviceId ?? ""}` : null;
}

function taskMoment(): TaskMoment {
  const startedAt = Date.parse(runtimeStatus.sessionStartedAt ?? "");
  return {
    owner: taskOwner(),
    day: localDateKey(),
    session: canApplyPortalFocus()
      ? {
          taskId: runtimeStatus.sessionTaskId,
          startedBeforeLaunch: startedAt < trackingNowMs() - process.uptime() * 1000,
        }
      : null,
    openTaskIds: runtimeStatus.tasks.map((task) => task.id),
  };
}

function watchTaskChoice() {
  if (!runtimeStatus.auctionHouses) return;
  const moment = taskMoment();
  const due = taskMemory.next(moment) !== null &&
    trackingElapsedMs() - taskSwitchTriedAt >= 30_000;
  const situation = [moment.owner, moment.day, moment.session && currentSessionId, runtimeStatus.sessionTaskId].join("|");
  if (taskSync || !moment.session || (situation === taskSituation && !due)) return;
  taskSituation = situation;
  void syncTaskChoice();
}

/** What the session should name: the portal's new choice first, then what this run remembers. */
function syncTaskChoice(): Promise<void> {
  if (taskSync) return taskSync;
  const context = captureSyncContext();
  if (!context || !canApplyPortalFocus()) return Promise.resolve();
  const choices = taskChoices;
  const allowed = () => choices === taskChoices && syncContextIsCurrent(context) && canApplyPortalFocus();
  taskSync = (async () => {
    try {
      const { pending, last_task: lastTask } = await getTrackerFocus(context);
      if (!allowed()) return;
      if (pending) {
        if (!(await setCurrentTask(pending.task_id, allowed)).success) return;
        taskMemory.chosen(taskOwner(), localDateKey(), pending.task_id);
        offerLastTask(null);
        notifyRendererStatus();
        return;
      }
      const wanted = taskMemory.next(taskMoment());
      if (!wanted) {
        if (offerLastTask(lastTask ?? null)) notifyRendererStatus();
        return;
      }
      taskSwitchTriedAt = trackingElapsedMs();
      // Asked again right before the switch: switching would spend a portal choice made meanwhile.
      const stillWanted = async () => allowed() && !(await getTrackerFocus(context)).pending && allowed();
      if ((await setCurrentTask(wanted.taskId, stillWanted)).success) notifyRendererStatus();
    } catch (error) {
      log.warn("The task choice could not be brought up to date", safeErrorForLog(error));
    } finally {
      taskSync = null;
    }
  })();
  return taskSync;
}

/** Says whether what is offered changed. */
function offerLastTask(task: LastTask | null) {
  const offered = task && taskMemory.offersLastTask(taskOwner(), localDateKey()) ? task : null;
  const changed = offered?.id !== runtimeStatus.continueTask?.id;
  runtimeStatus.continueTask = offered;
  return changed;
}

ipcMain.handle("agent:set-current-task", async (_, taskId: string | null) => {
  taskChoices += 1;
  if (taskSync) await taskSync;
  const owner = taskOwner();
  runtimeStatus.continueTask = null;
  const result = await setCurrentTask(taskId);
  // "No task" is remembered even when it could not be sent, so nothing puts the old one back.
  if ((result.success || taskId === null) && owner === taskOwner())
    taskMemory.chosen(owner, localDateKey(), taskId);
  return result;
});

async function setCurrentTask(taskId: string | null, allowed?: () => boolean | Promise<boolean>) {
  try {
    if (!currentSessionId || !runtimeStatus.enrolled) {
      return { success: false, message: "No active session is available." };
    }
    recalculateWorkedTime();
    await heartbeatTick();
    if (allowed && !(await allowed())) return { success: false, message: "The timer is not running." };
    const result = await updateSessionTask(currentSessionId, taskId);
    await refreshTasks();
    syncRuntimeFromSession(result.session);
    applyWorkdayState(result.workday, result.session.active_seconds);
    runtimeStatus.connectionStatus = "online";
    runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
    rebuildTrayMenu();
    return { success: true, status: runtimeStatusPayload() };
  } catch (error) {
    runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
      apiResponseStatus(error),
    );
    rebuildTrayMenu();
    log.error("Task selection failed", safeErrorForLog(error));
    return {
      success: false,
      message: getUserFacingError(error, "Task selection failed."),
    };
  }
}

ipcMain.handle(
  "agent:create-task",
  async (_, options: Parameters<typeof createAgentTask>[0]) => {
    try {
      if (!runtimeStatus.enrolled || !currentSessionId) {
        return {
          success: false,
          message: "Start tracking before creating a task.",
        };
      }
      const task = await createAgentTask(options);
      const runtimeTask = mapTask(task);
      runtimeStatus.tasks = [
        runtimeTask,
        ...runtimeStatus.tasks.filter((item) => item.id !== task.id),
      ];
      runtimeStatus.recentTasks = [
        runtimeTask,
        ...runtimeStatus.recentTasks.filter((item) => item.id !== task.id),
      ].slice(0, 3);
      void refreshTasks();
      rebuildTrayMenu();
      return {
        success: true,
        message: `${task.name} was submitted for manager approval.`,
        status: runtimeStatusPayload(),
      };
    } catch (error) {
      log.error("Task creation failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Task creation failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:update-task-stage",
  async (_, taskId: string, stage: string, note?: string) => {
    try {
      const task = runtimeStatus.tasks.find((item) => item.id === taskId);
      if (!task?.canUpdateStage) {
        return {
          success: false,
          message: "Only the primary assignee can change this task's status.",
        };
      }
      await updateAgentTaskStage(taskId, stage, note);
      await refreshTasks();
      rebuildTrayMenu();
      return { success: true, status: runtimeStatusPayload() };
    } catch (error) {
      log.error("Task stage update failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Task stage update failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:create-task-checklist-item",
  async (_, taskId: string, title: string) => {
    try {
      const task = runtimeStatus.tasks.find((item) => item.id === taskId);
      if (!task?.canUpdateStage) {
        return {
          success: false,
          message: "Only the primary assignee can edit this task checklist.",
        };
      }
      await createAgentTaskChecklistItem(taskId, title);
      await refreshTasks();
      return { success: true, status: runtimeStatusPayload() };
    } catch (error) {
      log.error("Task checklist creation failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Checklist update failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:update-task-checklist-item",
  async (_, taskId: string, itemId: string, completed: boolean) => {
    try {
      const task = runtimeStatus.tasks.find((item) => item.id === taskId);
      if (!task?.canUpdateStage) {
        return {
          success: false,
          message: "Only the primary assignee can edit this task checklist.",
        };
      }
      await updateAgentTaskChecklistItem(taskId, itemId, completed);
      await refreshTasks();
      return { success: true, status: runtimeStatusPayload() };
    } catch (error) {
      log.error("Task checklist update failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Checklist update failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:delete-task-checklist-items",
  async (_, taskId: string, itemIds: string[]) => {
    try {
      const task = runtimeStatus.tasks.find((item) => item.id === taskId);
      if (!task?.canUpdateStage) {
        return {
          success: false,
          message: "Only the primary assignee can edit this task checklist.",
        };
      }
      const uniqueItemIds = [...new Set(itemIds)].filter((itemId) =>
        task.checklist.some((item) => item.id === itemId),
      );
      if (uniqueItemIds.length === 0) {
        return {
          success: false,
          message: "Select at least one checklist item.",
        };
      }
      for (const itemId of uniqueItemIds) {
        await deleteAgentTaskChecklistItem(taskId, itemId);
      }
      await refreshTasks();
      return { success: true, status: runtimeStatusPayload() };
    } catch (error) {
      log.error("Task checklist deletion failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Checklist deletion failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:create-time-adjustment-request",
  async (
    _,
    input: {
      requestedMinutes: number;
      reason: string;
      requestType?: "idle_time" | "early_leave" | "manual_time" | "delayed_break";
      requestedDate?: string;
      workSessionId?: string;
      sourceStartAt?: string;
      sourceEndAt?: string;
      requestedLeaveTime?: string;
    },
  ) => {
    try {
      const request = await createTimeAdjustmentRequest(input);
      runtimeStatus.timeAdjustmentRequests = [
        request,
        ...runtimeStatus.timeAdjustmentRequests.filter(
          (existing) => existing.id !== request.id,
        ),
      ].slice(0, 10);
      if (
        (request.request_type === "idle_time" ||
          request.request_type === "delayed_break") &&
        request.work_session_id &&
        request.source_start_at &&
        request.source_end_at
      ) {
        const requestedSeconds = Math.max(0, request.requested_minutes * 60);
        runtimeStatus.idleRequestPeriods = runtimeStatus.idleRequestPeriods
          .map((period) =>
            period.work_session_id === request.work_session_id &&
            period.started_at === request.source_start_at &&
            period.ended_at === request.source_end_at
              ? {
                  ...period,
                  available_seconds: Math.max(
                    0,
                    period.available_seconds - requestedSeconds,
                  ),
                }
              : period,
          )
          .filter((period) => period.available_seconds >= 60);
      }
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      rebuildTrayMenu();
      const status = runtimeStatusPayload();
      void Promise.all([
        refreshTimeAdjustmentRequests(),
        refreshTrackingConfig(),
        refreshWorkedTodayTotal(),
      ]).then(() => {
        rebuildTrayMenu();
        notifyRendererStatus();
      });
      return { success: true, request, status };
    } catch (error) {
      runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
        apiResponseStatus(error),
      );
      rebuildTrayMenu();
      log.error("Time adjustment request failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Time adjustment request failed."),
      };
    }
  },
);

// Shift reschedule requests are fetched on demand by the Requests view and
// never cached in runtimeStatus, so nothing personal outlives the view.
ipcMain.handle("agent:list-shift-reschedules", async () => {
  try {
    const data = await listShiftReschedules();
    return { success: true, data };
  } catch (error) {
    log.warn("Failed to load shift reschedules", safeErrorForLog(error));
    return {
      success: false,
      message: getUserFacingError(error, "Could not load shift reschedules."),
    };
  }
});

ipcMain.handle(
  "agent:get-shift-reschedule-day",
  async (_, workDate: string) => {
    try {
      if (typeof workDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
        return { success: false, message: "Choose a valid date." };
      }
      const data = await getShiftRescheduleDay(workDate);
      return { success: true, data };
    } catch (error) {
      log.warn("Failed to load shift for date", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Could not load your shift for that day."),
      };
    }
  },
);

ipcMain.handle(
  "agent:create-shift-reschedule",
  async (
    _,
    input: {
      workDate: string;
      requestedStart: string;
      requestedEnd: string;
      reason: string;
    },
  ) => {
    try {
      const request = await createShiftReschedule({
        workDate: input.workDate,
        requestedStart: input.requestedStart,
        requestedEnd: input.requestedEnd,
        reason: input.reason,
      });
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      return { success: true, request };
    } catch (error) {
      runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
        apiResponseStatus(error),
      );
      rebuildTrayMenu();
      log.error("Shift reschedule request failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Shift reschedule request failed."),
      };
    }
  },
);

ipcMain.handle(
  "agent:cancel-shift-reschedule",
  async (_, requestId: string) => {
    try {
      const request = await cancelShiftReschedule(String(requestId));
      return { success: true, request };
    } catch (error) {
      log.error("Shift reschedule cancel failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Could not cancel the request."),
      };
    }
  },
);

ipcMain.handle(
  "agent:create-leave-request",
  async (
    _,
    input: {
      startDate: string;
      endDate: string;
      leaveType?: "annual" | "sick" | "unpaid";
      reason?: string;
    },
  ) => {
    try {
      const request = await createLeaveRequest({
        startDate: input.startDate,
        endDate: input.endDate,
        leaveType: input.leaveType ?? "annual",
        reason: input.reason,
      });
      await refreshLeaveRequests();
      runtimeStatus.connectionStatus = "online";
      runtimeStatus.lastSuccessfulSyncAt = trackingNowDate().toISOString();
      rebuildTrayMenu();
      return { success: true, request, status: runtimeStatusPayload() };
    } catch (error) {
      runtimeStatus.connectionStatus = connectionStatusAfterApiFailure(
        apiResponseStatus(error),
      );
      rebuildTrayMenu();
      log.error("Holiday request failed", safeErrorForLog(error));
      return {
        success: false,
        message: getUserFacingError(error, "Holiday request failed."),
      };
    }
  },
);
