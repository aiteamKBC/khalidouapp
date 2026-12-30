import electronRenderer from "electron/renderer";

const { contextBridge, ipcRenderer } = electronRenderer;

contextBridge.exposeInMainWorld("khaliduo", {
  getAgentStatus: () => ipcRenderer.invoke("agent:get-status"),
  syncNow: () => ipcRenderer.invoke("agent:sync-now"),
  onStatusChanged: (callback: (status: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: unknown) =>
      callback(status);
    ipcRenderer.on("agent:status-changed", listener);
    return () => ipcRenderer.removeListener("agent:status-changed", listener);
  },
  enrollWithCredentials: (email: string, password: string) =>
    ipcRenderer.invoke("agent:enroll-with-credentials", email, password),
  pauseTracking: (options?: { requestedMinutes?: number; reason?: string }) =>
    ipcRenderer.invoke("agent:pause-tracking", options),
  resumeTracking: () => ipcRenderer.invoke("agent:resume-tracking"),
  resumeAutomaticIdle: () => ipcRenderer.invoke("agent:resume-automatic-idle"),
  startMeeting: (input: {
    title: string;
    reason: string;
    expectedEndMinutes: number;
    projectId?: string | null;
    taskId?: string | null;
  }) => ipcRenderer.invoke("agent:start-meeting", input),
  endMeeting: () => ipcRenderer.invoke("agent:end-meeting"),
  refreshMeetings: () => ipcRenderer.invoke("agent:refresh-meetings"),
  retryMeetingSync: () => ipcRenderer.invoke("agent:retry-meeting-sync"),
  confirmTrackingStart: () =>
    ipcRenderer.invoke("agent:confirm-tracking-start"),
  declineTrackingStart: () =>
    ipcRenderer.invoke("agent:decline-tracking-start"),
  logout: () => ipcRenderer.invoke("agent:logout"),
  openEmployeeDashboard: (section?: "screenshots" | "fingerprints" | "tasks" | "auctions" | "task-history" | "request-task", taskId?: string) =>
    ipcRenderer.invoke("agent:open-employee-dashboard", section, taskId),
  getTaskNotifications: () => ipcRenderer.invoke("agent:get-task-notifications"),
  getTaskBoard: (view: "tasks" | "auctions", page: number) => ipcRenderer.invoke("agent:get-task-board", view, page),
  onTaskNotifications: (callback: (feed: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, feed: unknown) => callback(feed);
    ipcRenderer.on("agent:task-notifications", listener);
    return () => ipcRenderer.removeListener("agent:task-notifications", listener);
  },
  auctionCall: (call: unknown) => ipcRenderer.invoke("agent:auction-call", call),
  auctionUpload: (file: unknown) => ipcRenderer.invoke("agent:auction-upload", file),
  auctionSendBid: (bid: unknown) => ipcRenderer.invoke("agent:auction-send-bid", bid),
  auctionAsk: (asked: unknown) => ipcRenderer.invoke("agent:auction-ask", asked),
  auctionSaveFile: (file: unknown) => ipcRenderer.invoke("agent:auction-save-file", file),
  auctionHandIn: (work: unknown) => ipcRenderer.invoke("agent:auction-hand-in", work),
  auctionScreenshot: (shot: unknown) => ipcRenderer.invoke("agent:auction-screenshot", shot),
  auctionManage: (asked: unknown) => ipcRenderer.invoke("agent:auction-manage", asked),
  onAuctionManageRefused: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("agent:auction-manage-refused", listener);
    return () => ipcRenderer.removeListener("agent:auction-manage-refused", listener);
  },
  takeOpenWork: () => ipcRenderer.invoke("agent:take-open-work"),
  setNoticeLanguage: (language: "en" | "ar") => ipcRenderer.send("agent:set-notice-language", language),
  onOpenWork: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("agent:open-work", listener);
    return () => ipcRenderer.removeListener("agent:open-work", listener);
  },
  getRecentScreenshots: () =>
    ipcRenderer.invoke("agent:get-recent-screenshots"),
  setCurrentTask: (taskId: string | null) =>
    ipcRenderer.invoke("agent:set-current-task", taskId),
  createTask: (options: {
    name: string;
    projectId?: string;
    description?: string;
    stage?: "assigned";
    startDate?: string;
    deadline?: string;
    estimatedMinutes?: number;
  }) => ipcRenderer.invoke("agent:create-task", options),
  updateTaskStage: (taskId: string, stage: string, note?: string) =>
    ipcRenderer.invoke("agent:update-task-stage", taskId, stage, note),
  createTaskChecklistItem: (taskId: string, title: string) =>
    ipcRenderer.invoke("agent:create-task-checklist-item", taskId, title),
  updateTaskChecklistItem: (
    taskId: string,
    itemId: string,
    completed: boolean,
  ) =>
    ipcRenderer.invoke(
      "agent:update-task-checklist-item",
      taskId,
      itemId,
      completed,
    ),
  deleteTaskChecklistItems: (taskId: string, itemIds: string[]) =>
    ipcRenderer.invoke("agent:delete-task-checklist-items", taskId, itemIds),
  createTimeAdjustmentRequest: (input: {
    requestedMinutes: number;
    reason: string;
    requestType?: "idle_time" | "early_leave" | "manual_time" | "delayed_break";
    requestedDate?: string;
    workSessionId?: string;
    sourceStartAt?: string;
    sourceEndAt?: string;
    requestedLeaveTime?: string;
  }) => ipcRenderer.invoke("agent:create-time-adjustment-request", input),
  createLeaveRequest: (input: {
    startDate: string;
    endDate: string;
    leaveType?: "annual" | "sick" | "unpaid";
    reason?: string;
  }) => ipcRenderer.invoke("agent:create-leave-request", input),
  listShiftReschedules: () => ipcRenderer.invoke("agent:list-shift-reschedules"),
  getShiftRescheduleDay: (workDate: string) =>
    ipcRenderer.invoke("agent:get-shift-reschedule-day", workDate),
  createShiftReschedule: (input: {
    workDate: string;
    requestedStart: string;
    requestedEnd: string;
    reason: string;
  }) => ipcRenderer.invoke("agent:create-shift-reschedule", input),
  cancelShiftReschedule: (requestId: string) =>
    ipcRenderer.invoke("agent:cancel-shift-reschedule", requestId),
  // Spec 022: Assessments, exam window, Profile and job description.
  assessmentsSummary: () => ipcRenderer.invoke("agent:assessments-summary"),
  assessmentsCatalogue: () => ipcRenderer.invoke("agent:assessments-catalogue"),
  requestExam: (input: { instrumentId: string; note: string; requestKey: string }) =>
    ipcRenderer.invoke("agent:assessments-request-exam", input),
  cancelExamRequest: (input: { requestId: string; expectedRevision: number }) =>
    ipcRenderer.invoke("agent:assessments-cancel-request", input),
  openExamWindow: (input: { language: "en" | "ar"; mode?: "tracker" | "link" }) =>
    ipcRenderer.invoke("agent:open-exam-window", input),
  openPortalAssessments: () => ipcRenderer.invoke("agent:open-portal-assessments"),
  getExamWindowState: () => ipcRenderer.invoke("agent:exam-window-state-get"),
  onExamWindowState: (callback: (state: { open: boolean; opening?: boolean }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: { open: boolean; opening?: boolean }) =>
      callback(state);
    ipcRenderer.on("agent:exam-window-state", listener);
    return () => ipcRenderer.removeListener("agent:exam-window-state", listener);
  },
  getProfile: () => ipcRenderer.invoke("agent:profile"),
  updateProfile: (input: { aboutMe: string }) => ipcRenderer.invoke("agent:profile-update", input),
  requestProfileCorrection: (input: { field: string; requestedValue: string; comment?: string }) =>
    ipcRenderer.invoke("agent:profile-correction", input),
  getJobDescription: () => ipcRenderer.invoke("agent:jd-get"),
  approveJobDescription: (versionId: string, contentHash?: string | null) =>
    ipcRenderer.invoke("agent:jd-approve", versionId, contentHash ?? null),
  requestJobDescriptionChanges: (input: { versionId: string; comment: string; section?: string | null }) =>
    ipcRenderer.invoke("agent:jd-request-changes", input),
  requestJobDescriptionEdit: (input: { comment: string; section?: string | null }) =>
    ipcRenderer.invoke("agent:jd-request-edit", input),
  saveJobDescriptionPdf: (input: { versionId: string; number?: number; title?: string }) =>
    ipcRenderer.invoke("agent:jd-save-pdf", input),
  setIdleAlertAttention: (active: boolean) =>
    ipcRenderer.send("agent:set-idle-alert-attention", active),
  setUpdateAttention: (active: boolean) =>
    ipcRenderer.send("agent:set-update-attention", active),
  // Developer diagnostics panel (support tool, audit-logged on open).
  diagnosticsConfig: () => ipcRenderer.invoke("diag:config"),
  diagnosticsUnlock: (passcode: string) =>
    ipcRenderer.invoke("diag:unlock", passcode),
  diagnosticsSnapshot: () => ipcRenderer.invoke("diag:snapshot"),
  diagnosticsResync: () => ipcRenderer.invoke("diag:resync"),
  diagnosticsExportLogs: () => ipcRenderer.invoke("diag:export-logs"),
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("window:toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  checkForUpdates: () => ipcRenderer.invoke("agent:check-for-updates"),
  installUpdate: () => ipcRenderer.invoke("agent:install-update"),
  onRequiredUpdate: (
    callback: (update: { version: string | null }) => void,
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      update: { version: string | null },
    ) => callback(update);
    ipcRenderer.on("agent:update-required", listener);
    return () => ipcRenderer.removeListener("agent:update-required", listener);
  },
  onIdleAlert: (
    callback: (alert: {
      id: string;
      kind: "idle_return" | "tracking_start" | "idle_started";
      lostSeconds: number;
      eligibleLostSeconds: number;
      outsideScheduledShift: boolean;
      endedAt: string;
    }) => void,
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      alert: {
        id: string;
        kind: "idle_return" | "tracking_start" | "idle_started";
        lostSeconds: number;
        eligibleLostSeconds: number;
        outsideScheduledShift: boolean;
        endedAt: string;
      },
    ) => callback(alert);
    ipcRenderer.on("agent:idle-alert", listener);
    return () => ipcRenderer.removeListener("agent:idle-alert", listener);
  },
});
