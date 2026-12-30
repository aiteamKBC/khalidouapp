export type Role = "general_admin" | "team_owner" | "hr";
export type PermissionMode = "role" | "custom";
export type DataScope = "company" | "assigned_teams";

export type EmployeeStatus =
  "active" | "idle" | "locked" | "sleeping" | "on_break" | "break_work" | "off_shift" | "offline";
export type EmployeeAccountStatus = "invited" | "app_pending" | "active" | "inactive";
export type DeviceStatus = "online" | "offline" | "revoked";
export type TeamStatus = "active" | "archived";
export type UserStatus = "invited" | "active" | "inactive" | "archived";
export type TeamMemberRole = "team_manager" | "team_lead" | "senior" | "member" | "trainee";

export interface User {
  id: string;
  employeeId?: string;
  name: string;
  email: string;
  jobTitle?: string;
  role: Role;
  isSuperAdmin: boolean;
  permissions: string[];
  assignedTeamIds: string[];
  permissionMode: PermissionMode;
  dataScope: DataScope;
  teamLeadTeamIds: string[];
  trackAsEmployee: boolean;
  trackedEmployeeId?: string;
  status: UserStatus;
  lastLogin?: string;
  avatarUrl?: string;
}

export interface TeamOwnerSummary {
  id: string;
  name: string;
  email: string;
}

export interface Team {
  id: string;
  name: string;
  description?: string;
  status: TeamStatus;
  ownerIds: string[];
  /** Owner names ship with the team so they render without the user directory. */
  owners: TeamOwnerSummary[];
  employeeIds: string[];
  createdAt: string;
}

export interface Project {
  id: string;
  teamId: string;
  teamName?: string;
  name: string;
  description?: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  rewardPoints?: number | null;
  deliveryMode?: string | null;
  auctionState?: string | null;
  id: string;
  projectId: string;
  projectName: string;
  teamId: string;
  teamName: string;
  assigneeEmployeeId?: string;
  collaboratorEmployeeIds: string[];
  position: number;
  completedAt?: string;
  startDate?: string;
  deadline?: string;
  estimatedMinutes?: number;
  labels: string[];
  recurrenceRule?: string;
  priority: "low" | "medium" | "high" | "urgent";
  createdByEmployeeId?: string;
  blockedReason?: string;
  blockedAt?: string;
  blockedByEmployeeId?: string;
  blockedByAdminUserId?: string;
  blockResolutionNote?: string;
  reviewNote?: string;
  completionNote?: string;
  reviewedAt?: string;
  isSystemDefault?: boolean;
  checklist: TaskChecklistItem[];
  name: string;
  description?: string;
  status: "active" | "archived";
  stage: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskChecklistItem {
  id: string;
  title: string;
  completed: boolean;
  position: number;
  assigneeEmployeeId?: string;
}

export interface Employee {
  terminalNumber?: string;
  id: string;
  name: string;
  code: string;
  email: string;
  jobTitle: string;
  timezone: string;
  startDate?: string;
  annualLeaveDays: number;
  teamRole?: TeamMemberRole;
  teamIds: string[];
  status: EmployeeStatus;
  sessionStart?: string;
  workedTodayMinutes: number;
  activeMinutes: number;
  idleMinutes: number;
  lastHeartbeat?: string;
  lastScreenshotAt?: string;
  currentDeviceId?: string;
  currentDeviceName?: string;
  currentTeamId?: string;
  currentProjectId?: string;
  currentTaskId?: string;
  /** Spec 023: only for a house task, or "No task"; absent while auction houses are off. */
  currentTaskName?: string;
  currentHouseName?: string;
  inputIntegrity?: {
    state: "unknown" | "clear" | "review" | "suspicious" | "unavailable";
    confidence: number;
    injectedEvents: number;
    suspiciousReports: number;
    observedAt?: string;
  };
  active: boolean;
  accountStatus: EmployeeAccountStatus;
  invitation?: {
    id: string;
    status: "pending" | "accepted" | "expired" | "revoked";
    expiresAt: string;
  };
  portalAccessEnabled: boolean;
  portalLastLoginAt?: string;
  portalLastLoginIp?: string;
  portalLastUserAgent?: string;
  weeklyCapacityMinutes: number;
  /** Archived (fired/resigned): hidden from current views, paid through lastWorkingDay. */
  archived?: boolean;
  archivedAt?: string;
  archiveReason?: "fired" | "resigned";
  lastWorkingDay?: string;
  managers: Array<{
    id: string;
    name: string;
    email: string;
    teams: Array<{ id: string; name: string }>;
  }>;
}

export interface Device {
  id: string;
  name: string;
  employeeId: string;
  os: string;
  agentVersion: string;
  /** Below the published Khaliduo release; the app is updating or stuck. */
  updateRequired: boolean;
  status: DeviceStatus;
  lastSeen?: string;
  registeredAt: string;
  tokenStatus: "valid" | "revoked";
  windowsUsername?: string;
  lastIpAddress?: string;
  macAddress?: string;
  /** Spec 022: the server's "active, not revoked" (the only computers that can be the exam device). */
  active?: boolean;
  /** Spec 022: HR marked this computer as its employee's exam device. */
  examDeviceMarked?: boolean;
  /** Spec 022: how the employee's exam device is decided. */
  employeeExamDevice?: { state: EmployeeExamDeviceState; activeDevices: number };
}

/** Spec 022: chosen = HR marked one; only = his only active computer; unchosen = several, none marked. */
export type EmployeeExamDeviceState = "chosen" | "only" | "unchosen" | "none";

export interface WorkSession {
  id: string;
  employeeId: string;
  deviceId: string;
  teamId?: string;
  projectId?: string;
  taskId?: string;
  startedAt: string;
  endedAt?: string;
  activeMinutes: number;
  idleMinutes: number;
  screenshotCount: number;
}

export interface ActivityEvent {
  id: string;
  employeeId: string;
  type: string;
  at: string;
  meta?: Record<string, string>;
}

export type WorkdayIntervalType =
  "worked" | "idle" | "locked" | "sleeping" | "untracked" | "break" | "manual";

export interface WorkdayInterval {
  type: WorkdayIntervalType;
  startedAt: string;
  endedAt?: string;
  durationSeconds: number;
  sessionId?: string;
  projectId?: string;
  taskId?: string;
  projectName?: string;
  taskName?: string;
  isCurrent: boolean;
  workCategory?: "extra" | "break_work" | null;
  /** Idle paid from the employee's saved break minutes. */
  savedBreakCover?: boolean;
  breakPaid?: boolean;
  paidRest?: boolean;
}

export interface WorkdayTimeline {
  date: string;
  timezone: string;
  dayStartedAt?: string;
  dayEndedAt?: string;
  evidenceIssueCount?: number;
  firstStartedAt?: string;
  lastEndedAt?: string;
  lastActivityAt?: string;
  isRunning: boolean;
  continuedFromPreviousDay: boolean;
  continuedSessionStartedAt?: string;
  workedSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
  sleepingSeconds: number;
  untrackedSeconds: number;
  breakSeconds: number;
  manualSeconds: number;
  approvedLeave: boolean;
  leaveSeconds: number;
  intervals: WorkdayInterval[];
}

export interface Screenshot {
  id: string;
  employeeId: string;
  teamId: string;
  projectId?: string;
  taskId?: string;
  /** Spec 023: only for a house task, or "No task"; absent while auction houses are off. */
  taskName?: string;
  houseName?: string;
  sessionId?: string;
  deviceId: string;
  capturedAt: string;
  thumbnailUrl: string;
  fullUrl: string;
  isIdle: boolean;
  displayId?: string;
  displayName?: string;
  workCategory: "scheduled_shift" | "off_shift" | "unknown";
  powerSource: "ac" | "battery" | "unknown";
}

export interface Timesheet {
  id: string;
  employeeId: string;
  employeeName?: string;
  teamId: string;
  date: string;
  startTime?: string;
  endTime?: string;
  lastSignalAt?: string;
  leaveStatus?: "approved";
  leaveType?: string;
  sessionCount: number;
  totalMinutes: number;
  totalSeconds?: number;
  activeSeconds?: number;
  idleSeconds?: number;
  overtimeSeconds?: number;
  untrackedSeconds?: number;
  observedSpanSeconds?: number;
  observedSpanMinutes: number;
  untrackedMinutes: number;
  activeMinutes: number;
  idleMinutes: number;
  accountableIdleMinutes: number;
  overtimeMinutes: number;
  adjustmentMinutes: number;
  payableMinutes: number;
  paidBreakMinutes: number;
  paidLateAllowanceMinutes: number;
  delayedBreakMinutes: number;
  approvedMeetingMinutes: number;
  pendingMeetingMinutes: number;
  financialPolicyActive: boolean;
  deductedMinutes: number;
  points: number;
  screenshotCount: number;
  status:
    "complete" | "in_progress" | "idle" | "locked" | "sleeping" | "missing" | "approved_leave";
}

export interface TrackingSettings {
  screenshotsEnabled: boolean;
  screenshotIntervalMinutes: 5 | 10 | 15 | 20 | 30;
  screenshotsPerInterval: number;
  idleThresholdMinutes: number;
  captureDuringIdle: boolean;
  offlineThresholdMinutes: number;
  screenshotRetentionDays: number;
}

export interface DashboardSummary {
  totalEmployees: number;
  onlineEmployees: number;
  activeEmployees: number;
  idleEmployees: number;
  onBreakEmployees: number;
  offShiftEmployees: number;
  offlineEmployees: number;
  teams: number;
  hoursTrackedToday: number;
  screenshotsToday: number;
}

export interface AuditLogEntry {
  id: string;
  at: string;
  userId: string;
  userName: string;
  action: string;
  entityType: string;
  entityName: string;
  ip: string;
  details?: string;
}

export type TimeAdjustmentStatus = "pending" | "approved" | "rejected";

export interface TimeAdjustmentRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  deviceId?: string;
  workSessionId?: string;
  requestType?: string;
  requestedDate: string;
  sourceStartAt?: string;
  sourceEndAt?: string;
  requestedMinutes: number;
  approvedMinutes?: number;
  reason: string;
  status: TimeAdjustmentStatus;
  reviewedByName?: string;
  reviewedAt?: string;
  adminNote?: string;
  createdAt: string;
}
