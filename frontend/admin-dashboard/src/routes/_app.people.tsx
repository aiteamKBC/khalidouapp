import { useAdminText } from "@/i18n/admin-text";
import { AdminPagination } from "@/components/admin/pagination";
import { useAdminPagination } from "@/components/admin/useAdminPagination";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FocusEvent, type FormEvent } from "react";
import {
  Plus,
  Search,
  UserPlus,
  UserCircle,
  ShieldCheck,
  KeyRound,
  ArrowLeft,
  Activity,
  UsersRound,
  Mail,
  RefreshCw,
  Archive,
  ArchiveRestore,
  Trash2,
  MoreHorizontal,
  LayoutDashboard,
  CalendarCheck,
  Banknote,
  BarChart3,
  Settings,
  ClipboardList,
  Users,
  Clock3,
  Eye,
  EyeOff,
  UserSearch,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/admin/alert-dialog";
import { Card } from "@/components/admin/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Button } from "@/components/admin/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/admin/status-badge";
import { cn } from "@/lib/utils";
import {
  getEmployee,
  getWorkProfile,
  listEmployees,
  updateEmployee,
  updateWorkProfile,
  type WorkProfile,
} from "@/api/employees";
import { listUsers, updateUser } from "@/api/users";
import { addTeamMember, listTeams, removeTeamMember, updateTeamMemberRole } from "@/api/teams";
import {
  archivePerson,
  deletePerson,
  invitePerson,
  resendPersonInvitation,
  restorePerson,
  updatePersonRole,
  type PersonArchiveInput,
  type PersonInvitationSummary,
  type PersonRole,
} from "@/api/people";
import {
  getAdminAccess,
  getPermissionCatalog,
  updateAdminAccess,
  type PermissionDefinition,
} from "@/api/access";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";
import { formatDateTime, formatDisplayDate, formatTimeOfDay } from "@/lib/format";
import { toast } from "sonner";
import type {
  DataScope,
  Employee,
  PermissionMode,
  Role,
  Team,
  TeamMemberRole,
  User,
} from "@/types";
import { LiveActivityPage } from "./_app.live-activity";
import { ArchiveEmployeeDialog } from "@/components/people/archive-employee-dialog";
import { canArchiveEmployees } from "@/lib/employee-archive";
import { AddCandidateButton } from "@/features/assessments/components/candidates/AddCandidateDialog";
import { PeopleCandidatesTab } from "@/features/assessments/components/candidates/PeopleCandidatesTab";
import { useCandidatesTab } from "@/features/assessments/queries/candidates";
import { AssignTestsBar } from "@/features/assessments/components/admin/AssignTestsBar";
import { canAssignTests } from "@/features/assessments/model/assignments";
import { useAssessmentAccess } from "@/features/assessments/queries/access";

import { invitationBreakRules, type FixedBreak } from "@/lib/break-rules";
import { useCompanyBreaks } from "@/features/breaks/queries/company-breaks";
import { BreakDefaultsStatus } from "@/features/breaks/components/BreakDefaultsStatus";

export const Route = createFileRoute("/_app/people")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab:
      search.tab === "directory"
        ? "directory"
        : search.tab === "archived"
          ? "archived"
          : search.tab === "live" || search.tab === "employees"
            ? "live"
            : search.tab === "candidates"
              ? "candidates"
              : "directory",
  }),
  component: PeopleHubPage,
});

// A person is either a tracked Employee (no dashboard login — uses a desktop
// email invitation + password) or an admin User (dashboard login with a password
// + role). This hub is the single place to create and manage both.
type PersonKind = "employee" | "team_owner" | "general_admin" | "hr";
type EditableRole = PersonRole;
type TypeFilter = "all" | "employees" | "admins";
type RoleFilter = "all" | "employee" | Role;
type StatusFilter = "all" | "active" | "app_pending" | "invited" | "archived";
type AccessPreset = EditableRole | "custom";

const WORK_DAYS = [
  { value: 0, label: "Mon" },
  { value: 1, label: "Tue" },
  { value: 2, label: "Wed" },
  { value: 3, label: "Thu" },
  { value: 4, label: "Fri" },
  { value: 5, label: "Sat" },
  { value: 6, label: "Sun" },
];
const DEFAULT_WORKING_DAYS = [0, 1, 2, 3, 5, 6];
const DEFAULT_WEEKLY_OFF_DAYS = [4];
// Leave for the calendar year the employee completes six months of service.
const FIRST_YEAR_ANNUAL_LEAVE_DAYS = 15;

function todayIsoDate() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function shiftMinutes(start: string, end: string) {
  const [startHour = 0, startMinute = 0] = start.split(":").map(Number);
  const [endHour = 0, endMinute = 0] = end.split(":").map(Number);
  const startTotal = startHour * 60 + startMinute;
  const endTotal = endHour * 60 + endMinute;
  return endTotal - startTotal;
}

function addClockMinutes(value: string, minutes: number) {
  const [hour = 0, minute = 0] = value.split(":").map(Number);
  const total = (hour * 60 + minute + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function selectZeroOnFocus(event: FocusEvent<HTMLInputElement>) {
  if (event.currentTarget.value && Number(event.currentTarget.value) === 0) {
    const input = event.currentTarget;
    requestAnimationFrame(() => input.select());
  }
}

type PersonRow = {
  id: string;
  kind: "employee" | "admin";
  name: string;
  email: string;
  roleLabel: string;
  detail: string;
  managerNames: string[];
  /** Teams this person is the manager (team owner) of. */
  managedTeamNames: string[];
  status: "active" | "app_pending" | "invited" | "expired" | "archived";
  teamIds: string[];
  dashboardEmployeeId?: string;
  isCurrentUser: boolean;
  isSuperAdmin?: boolean;
  employee?: Employee;
  user?: User;
};

function adminRank(user?: User | null) {
  if (!user) return 0;
  if (user.isSuperAdmin) return 4;
  return roleRankValue(user.role);
}

function roleRankValue(role: Role) {
  if (role === "general_admin") return 3;
  if (role === "hr") return 2;
  return 1;
}

function canManageAdminUser(actor?: User | null, target?: User | null) {
  if (!actor || !target) return false;
  if (target.isSuperAdmin) return false;
  if (actor.isSuperAdmin) return actor.id !== target.id;
  return actor.id !== target.id && actor.permissions.includes(permissions.accessManage);
}

function canAssignRole(actor: User | null | undefined, role: EditableRole) {
  if (!actor) return false;
  if (actor.isSuperAdmin) return true;
  return actor.permissions.includes(permissions.accessManage);
}

function assignableRoles(actor?: User | null): EditableRole[] {
  if (!actor?.permissions.includes(permissions.accessManage) && !actor?.isSuperAdmin) return [];
  return ["employee", "team_owner", "hr", "general_admin"];
}

function employeeDirectoryStatus(employee: Employee): PersonRow["status"] {
  if (employee.accountStatus === "invited") {
    return employee.invitation?.status === "expired" ? "expired" : "invited";
  }
  if (employee.accountStatus === "app_pending") return "app_pending";
  return employee.active ? "active" : "archived";
}

function PeopleHubPage() {
  const tx = useAdminText();
  const { can } = useAuth();
  const navigate = useNavigate();
  const search = Route.useSearch();
  // Spec 014: HR only, and only while the candidates switch is on.
  const candidatesTab = useCandidatesTab();
  const tab =
    (search.tab === "live" && !can(permissions.liveActivityView)) ||
    (search.tab === "candidates" && !candidatesTab)
      ? "directory"
      : search.tab;

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("People")}
        description={tx(
          "Manage people, employee tracking, and live workforce activity from one place.",
        )}
      />
      <div className="admin-directory-tabs studio-card mb-5 flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl border bg-card p-1">
        <Button
          variant="ghost"
          aria-pressed={tab === "directory"}
          className={`rounded-lg border-0 px-4 ${tab === "directory" ? "bg-[#fce3ec] text-[#e5185d] dark:bg-[#38142b] dark:text-[#f0538b]" : "text-muted-foreground"}`}
          onClick={() => navigate({ to: "/people", search: { tab: "directory" }, replace: true })}
        >
          <UsersRound className="mr-2 h-4 w-4" /> {tx("Directory & access")}
        </Button>
        <Button
          variant="ghost"
          aria-pressed={tab === "archived"}
          className={`rounded-lg border-0 px-4 ${tab === "archived" ? "bg-[#fce3ec] text-[#e5185d] dark:bg-[#38142b] dark:text-[#f0538b]" : "text-muted-foreground"}`}
          onClick={() => navigate({ to: "/people", search: { tab: "archived" }, replace: true })}
        >
          <Archive className="mr-2 h-4 w-4" /> {tx("Archived")}
        </Button>
        {can(permissions.liveActivityView) && (
          <Button
            variant="ghost"
            aria-pressed={tab === "live"}
            className={`rounded-lg border-0 px-4 ${tab === "live" ? "bg-[#fce3ec] text-[#e5185d] dark:bg-[#38142b] dark:text-[#f0538b]" : "text-muted-foreground"}`}
            onClick={() => navigate({ to: "/people", search: { tab: "live" }, replace: true })}
          >
            <Activity className="mr-2 h-4 w-4" /> {tx("Live activity")}
          </Button>
        )}
        {candidatesTab && (
          <Button
            variant="ghost"
            aria-pressed={tab === "candidates"}
            className={`rounded-lg border-0 px-4 ${tab === "candidates" ? "bg-[#fce3ec] text-[#e5185d] dark:bg-[#38142b] dark:text-[#f0538b]" : "text-muted-foreground"}`}
            onClick={() =>
              navigate({ to: "/people", search: { tab: "candidates" }, replace: true })
            }
          >
            <UserSearch className="mr-2 h-4 w-4" /> {tx("Candidates")}
          </Button>
        )}
      </div>
      {tab === "directory" ? (
        <PeopleDirectory embedded />
      ) : tab === "archived" ? (
        <PeopleDirectory embedded archiveOnly />
      ) : tab === "candidates" ? (
        <PeopleCandidatesTab />
      ) : (
        <LiveActivityPage embedded />
      )}
    </div>
  );
}

function PeopleDirectory({
  embedded = false,
  archiveOnly = false,
}: {
  embedded?: boolean;
  archiveOnly?: boolean;
}) {
  const tx = useAdminText();
  const { can, user: currentUser, refreshUser, scopedTeamIds } = useAuth();
  const scope = scopedTeamIds();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const users = useQuery({
    queryKey: ["users", scope],
    queryFn: ({ signal }) => listUsers(signal),
    enabled: can(permissions.accessManage),
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
  const employees = useQuery({
    // The directory also owns the Archived tab, so it is the one roster that
    // asks the backend for archived (fired/resigned) employees.
    queryKey: ["employees", scope, "with-archived"],
    queryFn: ({ signal }) => listEmployees(scope, signal, { includeArchived: true }),
    staleTime: 20_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    placeholderData: (previous) => previous,
  });
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [teamFilter, setTeamFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<PersonRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PersonRow | null>(null);
  // Assessments part C: tick employees (or use the filters) to assign a test.
  const assessmentAccess = useAssessmentAccess();
  const canAssignAssessments = !archiveOnly && canAssignTests(assessmentAccess.data);
  const [assignIds, setAssignIds] = useState<string[]>([]);

  // Admin edit ("manage access") state.
  const [editPersonRow, setEditPersonRow] = useState<PersonRow | null>(null);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editJobTitle, setEditJobTitle] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editRole, setEditRole] = useState<EditableRole>("employee");
  const [editPreset, setEditPreset] = useState<AccessPreset>("team_owner");
  const [editPermissionMode, setEditPermissionMode] = useState<PermissionMode>("role");
  const [editDataScope, setEditDataScope] = useState<DataScope>("assigned_teams");
  const [editTeamIds, setEditTeamIds] = useState<string[]>([]);
  const [editEmployeeTeamIds, setEditEmployeeTeamIds] = useState<string[]>([]);
  const [editEmployeeTeamRole, setEditEmployeeTeamRole] = useState<TeamMemberRole>("member");
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [editShiftStart, setEditShiftStart] = useState("10:00");
  const [editShiftEnd, setEditShiftEnd] = useState("18:00");
  const [editStartDate, setEditStartDate] = useState("");
  const [editTimezone, setEditTimezone] = useState("Africa/Cairo");
  const [editWorkingDays, setEditWorkingDays] = useState<number[]>(DEFAULT_WORKING_DAYS);
  const [editLateGraceMinutes, setEditLateGraceMinutes] = useState(15);
  const [editOvertimeEnabled, setEditOvertimeEnabled] = useState(false);
  const [editOvertimeMultiplier, setEditOvertimeMultiplier] = useState(1);
  const [editSalaryAmount, setEditSalaryAmount] = useState(0);
  const [editSalaryCurrency, setEditSalaryCurrency] = useState<
    "EGP" | "GBP" | "USD" | "EUR" | "SAR" | "AED"
  >("EGP");
  const [editSalaryType, setEditSalaryType] = useState<"monthly" | "hourly">("monthly");
  const [showEditSalary, setShowEditSalary] = useState(false);
  const [editBreakRules, setEditBreakRules] = useState<NonNullable<WorkProfile["breakRules"]>>([]);
  const [showFullPermissions, setShowFullPermissions] = useState(false);
  const canManageAccess = can(permissions.accessManage);
  const canManageTeams = can(permissions.teamsManage);
  const canManagePayroll = can(permissions.payrollManage);
  const editingSelf = Boolean(
    (editUser && currentUser?.id === editUser.id) ||
    (editPersonRow?.employee &&
      (currentUser?.employeeId === editPersonRow.employee.id ||
        currentUser?.trackedEmployeeId === editPersonRow.employee.id)),
  );
  const isProtectedOwner = Boolean(editPersonRow?.isSuperAdmin);
  const canChangeRoles =
    canManageAccess && Boolean(editPersonRow) && !editingSelf && !isProtectedOwner;
  const allowedRoleOptions = useMemo(() => assignableRoles(currentUser), [currentUser]);
  const managedEmployeeId = isProtectedOwner
    ? null
    : (editPersonRow?.dashboardEmployeeId ?? editPersonRow?.employee?.id ?? null);

  const managedWorkProfile = useQuery({
    queryKey: ["employee-work-profile", scope, managedEmployeeId],
    queryFn: ({ signal }) => getWorkProfile(managedEmployeeId!, signal),
    enabled: Boolean(managedEmployeeId && editPersonRow),
  });

  useEffect(() => {
    const profile = managedWorkProfile.data;
    if (!profile) return;
    setEditShiftStart(profile.shiftStart ?? "10:00");
    setEditShiftEnd(profile.shiftEnd ?? "18:00");
    setEditWorkingDays(profile.workingDays ?? DEFAULT_WORKING_DAYS);
    setEditLateGraceMinutes(profile.lateGraceMinutes ?? 15);
    setEditOvertimeEnabled(profile.overtimeEnabled);
    setEditOvertimeMultiplier(profile.overtimeRateMultiplier ?? 1);
    setEditSalaryAmount(profile.salaryAmount ?? 0);
    setEditSalaryCurrency(profile.salaryCurrency ?? "EGP");
    setEditSalaryType(profile.salaryType ?? "monthly");
    setEditBreakRules(profile.breakRules ?? []);
    setShowEditSalary(false);
  }, [managedWorkProfile.data]);

  const catalog = useQuery({
    queryKey: ["permission-catalog"],
    queryFn: ({ signal }) => getPermissionCatalog(signal),
    enabled: Boolean(editUser) && canManageAccess,
    staleTime: 5 * 60_000,
  });

  const access = useQuery({
    queryKey: ["admin-access", editUser?.id],
    queryFn: ({ signal }) => getAdminAccess(editUser!.id, signal),
    enabled: Boolean(editUser) && can(permissions.accessManage),
  });

  useEffect(() => {
    if (!access.data) return;
    setEditRole(access.data.role);
    setEditPreset(access.data.permissionMode === "custom" ? "custom" : access.data.role);
    setEditPermissionMode(access.data.permissionMode);
    setEditDataScope(access.data.dataScope);
    setEditTeamIds(access.data.teamLeadTeamIds);
    setEditPermissions(access.data.effectivePermissions);
  }, [access.data]);

  const teamNames = useMemo(
    () => new Map((teams.data ?? []).map((team) => [team.id, team.name])),
    [teams.data],
  );
  const activeTeams = useMemo(
    () => (teams.data ?? []).filter((team) => team.status === "active"),
    [teams.data],
  );
  // Teams each admin account manages, so the directory shows accountability the
  // same way the team page does instead of only listing a person's own managers.
  const managedTeamNamesByUserId = useMemo(() => {
    const managed = new Map<string, string[]>();
    for (const team of teams.data ?? []) {
      if (team.status !== "active") continue;
      for (const ownerId of team.ownerIds) {
        const names = managed.get(ownerId);
        if (names) names.push(team.name);
        else managed.set(ownerId, [team.name]);
      }
    }
    return managed;
  }, [teams.data]);
  const directoryLoading =
    employees.isPending || teams.isPending || (canManageAccess && users.isPending);
  const directoryRefreshing =
    !directoryLoading &&
    (employees.isFetching || teams.isFetching || (canManageAccess && users.isFetching));

  const rows = useMemo<PersonRow[]>(() => {
    const employeeRows: PersonRow[] = (employees.data ?? []).map((employee) => ({
      id: employee.id,
      kind: "employee",
      name: employee.name,
      email: employee.email,
      roleLabel: "Employee",
      detail: employee.jobTitle || "—",
      managerNames: employee.managers.map((manager) => manager.name),
      managedTeamNames: [],
      status: employeeDirectoryStatus(employee),
      teamIds: employee.teamIds,
      dashboardEmployeeId: employee.id,
      isCurrentUser:
        currentUser?.employeeId === employee.id || currentUser?.trackedEmployeeId === employee.id,
      employee,
    }));
    const employeeById = new Map((employees.data ?? []).map((employee) => [employee.id, employee]));
    const employeeByEmail = new Map(
      (employees.data ?? []).map((employee) => [employee.email.toLowerCase(), employee]),
    );
    const adminRows: PersonRow[] = (users.data ?? []).map((user) => {
      const linkedEmployee =
        employeeById.get(user.trackedEmployeeId ?? user.employeeId ?? "") ??
        employeeByEmail.get(user.email.toLowerCase());
      return {
        id: user.id,
        kind: "admin",
        name: user.name,
        email: user.email,
        roleLabel: user.isSuperAdmin
          ? "Super admin · General admin"
          : user.role === "hr"
            ? "HR"
            : user.role === "general_admin"
              ? user.teamLeadTeamIds.length
                ? "General admin · Team lead"
                : "General admin"
              : "Team lead",
        detail:
          adminJobTitle(user) ||
          (user.dataScope === "company"
            ? "All teams"
            : user.teamLeadTeamIds
                .map((id) => teamNames.get(id))
                .filter(Boolean)
                .join(", ") || "—"),
        managerNames: linkedEmployee?.managers.map((manager) => manager.name) ?? [],
        managedTeamNames: managedTeamNamesByUserId.get(user.id) ?? [],
        status:
          linkedEmployee && user.status !== "archived" && user.status !== "inactive"
            ? employeeDirectoryStatus(linkedEmployee)
            : user.status === "active"
              ? "active"
              : "archived",
        teamIds:
          user.dataScope === "company" ? activeTeams.map((team) => team.id) : user.teamLeadTeamIds,
        dashboardEmployeeId: user.trackedEmployeeId,
        isCurrentUser: currentUser?.id === user.id,
        isSuperAdmin: user.isSuperAdmin,
        employee: linkedEmployee,
        user,
      };
    });
    const adminEmployeeIds = new Set(
      (users.data ?? []).map((user) => user.trackedEmployeeId ?? user.employeeId).filter(Boolean),
    );
    const adminEmails = new Set((users.data ?? []).map((user) => user.email.toLowerCase()));
    const unlinkedEmployeeRows = employeeRows.filter(
      (row) => !adminEmployeeIds.has(row.id) && !adminEmails.has(row.email.toLowerCase()),
    );
    const all = [...adminRows, ...unlinkedEmployeeRows];
    return all.filter((row) => {
      if (archiveOnly && row.status !== "archived") return false;
      if (!archiveOnly && statusFilter === "all" && row.status === "archived") return false;
      if (typeFilter === "employees" && row.kind !== "employee") return false;
      if (typeFilter === "admins" && row.kind !== "admin") return false;
      if (roleFilter === "employee" && row.kind !== "employee") return false;
      if (roleFilter !== "all" && roleFilter !== "employee" && row.user?.role !== roleFilter)
        return false;
      if (teamFilter !== "all" && !row.teamIds.includes(teamFilter)) return false;
      if (!archiveOnly) {
        if (statusFilter === "active" && row.status !== "active") return false;
        if (statusFilter === "app_pending" && row.status !== "app_pending") return false;
        if (statusFilter === "invited" && row.status !== "invited" && row.status !== "expired")
          return false;
        if (statusFilter === "archived" && row.status !== "archived") return false;
      }
      if (q && !`${row.name} ${row.email}`.toLowerCase().includes(q.toLowerCase())) return false;
      return true;
    });
  }, [
    employees.data,
    users.data,
    teamNames,
    activeTeams,
    managedTeamNamesByUserId,
    currentUser?.id,
    currentUser?.employeeId,
    currentUser?.trackedEmployeeId,
    typeFilter,
    roleFilter,
    teamFilter,
    statusFilter,
    archiveOnly,
    q,
  ]);

  const assignableIds = useMemo(
    () => [
      ...new Set(
        rows
          .filter((row) => row.dashboardEmployeeId && row.status !== "archived")
          .map((row) => row.dashboardEmployeeId!),
      ),
    ],
    [rows],
  );

  const directoryPage = useAdminPagination(
    rows,
    JSON.stringify([q, typeFilter, roleFilter, teamFilter, statusFilter, archiveOnly]),
  );

  const editScheduleProblems = useMemo(() => {
    const messages: string[] = [];
    const breakIndexes = new Set<number>();
    if (!managedEmployeeId || !managedWorkProfile.data) {
      return { messages, breakIndexes };
    }

    const scheduledMinutes = shiftMinutes(editShiftStart, editShiftEnd);
    const validShift = Boolean(editShiftStart && editShiftEnd && scheduledMinutes > 0);
    if (!validShift) {
      messages.push(tx("Shift end must be later than shift start on the same day."));
    }

    editBreakRules.forEach((rule, index) => {
      const label = rule.name?.trim() || `Break ${index + 1}`;
      const start = rule.start_time?.slice(0, 5) ?? "";
      const end = rule.end_time?.slice(0, 5) ?? "";
      const duration = shiftMinutes(start, end);
      if (!start || !end || duration <= 0) {
        messages.push(tx("{0} must end after it starts.", label));
        breakIndexes.add(index);
        return;
      }
      if (validShift && (start < editShiftStart || end > editShiftEnd)) {
        messages.push(
          tx("{0} must stay inside the {1}–{2} shift.", label, editShiftStart, editShiftEnd),
        );
        breakIndexes.add(index);
      }
    });

    const orderedBreaks = editBreakRules
      .map((rule, index) => ({
        index,
        name: rule.name?.trim() || `Break ${index + 1}`,
        start: rule.start_time?.slice(0, 5) ?? "",
        end: rule.end_time?.slice(0, 5) ?? "",
      }))
      .filter((rule) => rule.start && rule.end && shiftMinutes(rule.start, rule.end) > 0)
      .sort((left, right) => left.start.localeCompare(right.start));
    for (let index = 1; index < orderedBreaks.length; index += 1) {
      const previous = orderedBreaks[index - 1];
      const current = orderedBreaks[index];
      if (previous.end > current.start) {
        messages.push(tx("{0} overlaps with {1}.", previous.name, current.name));
        breakIndexes.add(previous.index);
        breakIndexes.add(current.index);
      }
    }

    return { messages: [...new Set(messages)], breakIndexes };
  }, [
    tx,
    editBreakRules,
    editShiftEnd,
    editShiftStart,
    managedEmployeeId,
    managedWorkProfile.data,
  ]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editPersonRow) throw new Error("Choose a person to manage.");
      if (editScheduleProblems.messages.length > 0) {
        throw new Error(editScheduleProblems.messages[0]);
      }
      const currentRole: EditableRole =
        editPersonRow.kind === "admin" ? editPersonRow.user!.role : "employee";
      if (editPersonRow.kind === "admin" && editUser) {
        await updateUser(editUser.id, {
          name: editName,
          email: editUser.isSuperAdmin ? undefined : editEmail,
          jobTitle: editJobTitle,
          password: editPassword || undefined,
        });
        if (managedEmployeeId) {
          await updateEmployee(managedEmployeeId, {
            timezone: editTimezone,
            startDate: editStartDate || undefined,
          });
        }
      } else if (editPersonRow.employee) {
        await updateEmployee(editPersonRow.employee.id, {
          name: editName,
          email: editEmail,
          jobTitle: editJobTitle,
          timezone: editTimezone,
          startDate: editStartDate || undefined,
        });
      }
      if (managedEmployeeId && managedWorkProfile.data) {
        await updateWorkProfile(managedEmployeeId, {
          shiftStart: editShiftStart,
          shiftEnd: editShiftEnd,
          workingDays: editWorkingDays,
          weeklyOffDays: WORK_DAYS.map((day) => day.value).filter(
            (day) => !editWorkingDays.includes(day),
          ),
          requiredDailyMinutes: shiftMinutes(editShiftStart, editShiftEnd),
          lateGraceMinutes: editLateGraceMinutes,
          breakRules: editBreakRules,
          ...(canManagePayroll
            ? {
                overtimeEnabled: editOvertimeEnabled,
                overtimeBasis: editOvertimeEnabled
                  ? (managedWorkProfile.data.overtimeBasis ?? "outside_shift")
                  : undefined,
                overtimeRateMultiplier: editOvertimeMultiplier,
                salaryAmount: editSalaryAmount,
                salaryCurrency: editSalaryCurrency,
                salaryType: editSalaryType,
              }
            : {}),
        });
        if (canManageTeams) {
          const originalTeamIds = new Set(
            (employees.data ?? []).find((employee) => employee.id === managedEmployeeId)?.teamIds ??
              [],
          );
          const nextTeamIds = new Set(editEmployeeTeamIds);
          await Promise.all([
            ...[...nextTeamIds]
              .filter((teamId) => !originalTeamIds.has(teamId))
              .map((teamId) => addTeamMember(teamId, managedEmployeeId, editEmployeeTeamRole)),
            ...[...originalTeamIds]
              .filter((teamId) => !nextTeamIds.has(teamId))
              .map((teamId) => removeTeamMember(teamId, managedEmployeeId)),
            ...[...nextTeamIds]
              .filter((teamId) => originalTeamIds.has(teamId))
              .map((teamId) =>
                updateTeamMemberRole(teamId, managedEmployeeId, editEmployeeTeamRole),
              ),
          ]);
        }
      }
      if (canChangeRoles || editPersonRow.kind === "employee") {
        const roleChanged = editRole !== currentRole;
        if (roleChanged || (editPersonRow.kind === "employee" && editPassword)) {
          await updatePersonRole(editPersonRow.kind, editPersonRow.id, {
            role: editRole,
            teamIds: editRole === "team_owner" ? editTeamIds : [],
            password: editPassword || undefined,
          });
        }
      }
      if (!canChangeRoles || editRole === "employee") return null;
      if (!editUser) return null;
      const base = new Set(
        editPermissionMode === "role" ? (catalog.data?.rolePresets?.[editRole] ?? []) : [],
      );
      const selected = new Set(editPermissions);
      const overrides = Object.fromEntries(
        (catalog.data?.permissions ?? [])
          .filter((permission) =>
            editPermissionMode === "custom"
              ? selected.has(permission.key)
              : selected.has(permission.key) !== base.has(permission.key),
          )
          .map((permission) => [permission.key, selected.has(permission.key)]),
      );
      return updateAdminAccess(editUser.id, {
        role: editRole,
        permissionMode: editPermissionMode,
        dataScope: editRole === "team_owner" ? "assigned_teams" : "company",
        permissionOverrides: overrides,
        teamLeadTeamIds: editRole === "team_owner" ? editTeamIds : [],
        trackAsEmployee: true,
      });
    },
    onSuccess: async () => {
      toast.success(tx("Access updated"));
      setEditPersonRow(null);
      setEditUser(null);
      setEditPassword("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["users"] }),
        queryClient.invalidateQueries({ queryKey: ["teams"] }),
        queryClient.invalidateQueries({ queryKey: ["employees"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-access"] }),
        queryClient.invalidateQueries({ queryKey: ["employee-work-profile"] }),
      ]);
      if (editUser?.id === currentUser?.id) await refreshUser();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to update access")),
  });

  const archiveMutation = useMutation({
    mutationFn: ({
      row,
      archived,
      details,
    }: {
      row: PersonRow;
      archived: boolean;
      details?: PersonArchiveInput;
    }) =>
      archived && details
        ? archivePerson(row.kind, row.id, details)
        : restorePerson(row.kind, row.id),
    onSuccess: async (result) => {
      toast.success(result.archived ? tx("Person archived") : tx("Person restored"));
      setArchiveTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["users"] }),
        queryClient.invalidateQueries({ queryKey: ["employees"] }),
        queryClient.invalidateQueries({ queryKey: ["archived-employees"] }),
        queryClient.invalidateQueries({ queryKey: ["teams"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to change archive status")),
  });

  const deleteMutation = useMutation({
    mutationFn: (row: PersonRow) => deletePerson(row.kind, row.id),
    onSuccess: async () => {
      toast.success(tx("Person deleted"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["users"] }),
        queryClient.invalidateQueries({ queryKey: ["employees"] }),
        queryClient.invalidateQueries({ queryKey: ["teams"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to delete person")),
  });

  const resendMutation = useMutation({
    mutationFn: resendPersonInvitation,
    onSuccess: async ({ emailQueued }) => {
      toast.success(
        emailQueued
          ? tx("Invitation sent again")
          : tx("Invitation renewed, but email was not queued"),
      );
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to resend invitation")),
  });

  function openAccess(row: PersonRow) {
    const user = row.user ?? null;
    const trackedEmployee =
      row.employee ??
      (employees.data ?? []).find((employee) => employee.id === row.dashboardEmployeeId);
    setEditPersonRow(row);
    setEditUser(user);
    setEditName(row.name);
    setEditEmail(row.email);
    setEditJobTitle(user?.jobTitle ?? row.employee?.jobTitle ?? "");
    setEditTimezone(trackedEmployee?.timezone ?? "Africa/Cairo");
    setEditStartDate(trackedEmployee?.startDate ?? "");
    setEditPassword("");
    setEditRole(user?.role ?? "employee");
    setEditPreset(user ? (user.permissionMode === "custom" ? "custom" : user.role) : "employee");
    setEditPermissionMode(user?.permissionMode ?? "role");
    setEditDataScope(user?.dataScope ?? "assigned_teams");
    setEditTeamIds(user?.teamLeadTeamIds ?? row.teamIds);
    setEditEmployeeTeamIds(trackedEmployee?.teamIds ?? []);
    setEditEmployeeTeamRole(trackedEmployee?.teamRole ?? "member");
    setEditPermissions(user?.permissions ?? []);
    setShowFullPermissions(false);
  }

  function choosePreset(preset: AccessPreset) {
    if (!canChangeRoles) {
      toast.error(tx("You can only change roles below your own access level."));
      return;
    }
    setEditPreset(preset);
    if (preset === "custom") {
      setEditPermissionMode("custom");
      setShowFullPermissions(true);
      return;
    }
    if (!canAssignRole(currentUser, preset)) {
      toast.error(tx("You can only assign roles below your own access level."));
      return;
    }
    setEditRole(preset);
    setEditPermissionMode("role");
    setEditDataScope(preset === "general_admin" || preset === "hr" ? "company" : "assigned_teams");
    setEditPermissions(preset === "employee" ? [] : (catalog.data?.rolePresets?.[preset] ?? []));
  }

  function changeBaseRole(role: EditableRole) {
    if (!canChangeRoles) {
      toast.error(tx("You can only change roles below your own access level."));
      return;
    }
    if (!canAssignRole(currentUser, role)) {
      toast.error(tx("You can only assign roles below your own access level."));
      return;
    }
    setEditRole(role);
    if (role === "team_owner" || role === "employee") {
      setEditDataScope("assigned_teams");
    } else {
      setEditDataScope("company");
    }
    if (editPermissionMode === "custom" && editPreset !== "custom") {
      setEditPreset("custom");
    }
  }

  function changeDataScope(scope: DataScope) {
    if (editRole !== "team_owner" && scope === "assigned_teams") {
      toast.error(tx("HR and General admin have company-wide visibility."));
      return;
    }
    if (editRole === "team_owner" && scope === "company") {
      toast.error(tx("Team leads can only see assigned teams."));
      return;
    }
    setEditDataScope(scope);
  }

  const visiblePermissionKeys = useMemo(() => {
    if (!catalog.data) return [];
    if (editRole === "employee") return [];
    const keys =
      editPermissionMode === "custom"
        ? editPermissions
        : (catalog.data.rolePresets?.[editRole] ?? []);
    return editRole === "hr" || editRole === "general_admin" || isProtectedOwner
      ? keys
      : keys.filter((key) => !key.startsWith("payroll."));
  }, [catalog.data, editPermissionMode, editPermissions, editRole, isProtectedOwner]);
  const visiblePermissionDefinitions = useMemo(
    () =>
      (catalog.data?.permissions ?? []).filter(
        (permission) =>
          editRole === "hr" ||
          editRole === "general_admin" ||
          isProtectedOwner ||
          !permission.key.startsWith("payroll."),
      ),
    [catalog.data?.permissions, editRole, isProtectedOwner],
  );

  function changeArchiveStatus(row: PersonRow, archived: boolean) {
    if (row.isCurrentUser) {
      toast.error(tx("You cannot archive your own account."));
      return;
    }
    if (archived) {
      setArchiveTarget(row);
      return;
    }
    archiveMutation.mutate({ row, archived });
  }

  function deleteArchivedPerson(row: PersonRow) {
    if (row.isCurrentUser) {
      toast.error(tx("You cannot delete your own account."));
      return;
    }
    if (row.status !== "archived") {
      toast.error(tx("Archive this person before deleting them."));
      return;
    }
    setDeleteTarget(row);
  }

  return (
    <div>
      {!embedded && (
        <PageHeader
          title={tx("People")}
          description={tx(
            "One place to add anyone — employees and admins — set how they sign in, and manage their role.",
          )}
          actions={
            <Button onClick={() => setWizardOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              {tx("Add person")}
            </Button>
          }
        />
      )}
      {embedded && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
          <div>
            <h2 className="text-sm font-semibold">
              {archiveOnly ? tx("Archived people") : tx("People directory & access")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {archiveOnly
                ? tx("Restore archived people here, or delete them to free their email for reuse.")
                : tx(
                    "Add employees, Team Managers, or General Admins and choose their teams and sign-in method.",
                  )}
            </p>
          </div>
          {directoryRefreshing && (
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-bold text-muted-foreground">
              {tx("Refreshing…")}
            </span>
          )}
          {!archiveOnly && (
            <div className="flex flex-wrap gap-2">
              <AddCandidateButton />
              <Button onClick={() => setWizardOpen(true)}>
                <Plus className="mr-2 h-4 w-4" /> {tx("Add person")}
              </Button>
            </div>
          )}
        </div>
      )}

      <Card className="mb-4 p-4">
        <div
          className={`grid gap-3 ${
            archiveOnly
              ? "md:grid-cols-[minmax(260px,2fr)_repeat(3,minmax(150px,1fr))]"
              : "md:grid-cols-[minmax(260px,2fr)_repeat(4,minmax(150px,1fr))]"
          }`}
        >
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={tx("Search by name or email...")}
              value={q}
              onChange={(event) => setQ(event.target.value)}
              className="ps-8"
            />
          </div>
          <Select value={typeFilter} onValueChange={(value) => setTypeFilter(value as TypeFilter)}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Type")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("Everyone")}</SelectItem>
              <SelectItem value="employees">{tx("Employees")}</SelectItem>
              <SelectItem value="admins">{tx("Admins")}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={roleFilter} onValueChange={(value) => setRoleFilter(value as RoleFilter)}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Role")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All roles")}</SelectItem>
              <SelectItem value="employee">{tx("Employee")}</SelectItem>
              <SelectItem value="team_owner">{tx("Team lead")}</SelectItem>
              <SelectItem value="hr">{tx("HR")}</SelectItem>
              <SelectItem value="general_admin">{tx("General admin")}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={teamFilter} onValueChange={setTeamFilter}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Team")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All teams")}</SelectItem>
              {activeTeams.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!archiveOnly && (
            <Select
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as StatusFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder={tx("Account status")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tx("All onboarding/active")}</SelectItem>
                <SelectItem value="active">{tx("Active accounts")}</SelectItem>
                <SelectItem value="app_pending">{tx("App pending")}</SelectItem>
                <SelectItem value="invited">{tx("Invited / expired")}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>
        {(q ||
          typeFilter !== "all" ||
          roleFilter !== "all" ||
          teamFilter !== "all" ||
          (!archiveOnly && statusFilter !== "all")) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <span className="text-xs font-medium text-muted-foreground">
              {tx("Showing")} {rows.length} {archiveOnly ? tx("archived") : ""}{" "}
              {tx("people with current filters.")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setQ("");
                setTypeFilter("all");
                setRoleFilter("all");
                setTeamFilter("all");
                setStatusFilter("all");
              }}
            >
              {tx("Clear filters")}
            </Button>
          </div>
        )}
      </Card>

      {canAssignAssessments && (
        <AssignTestsBar
          selectedIds={assignIds}
          filteredIds={assignableIds}
          filtered={Boolean(
            q ||
            typeFilter !== "all" ||
            roleFilter !== "all" ||
            teamFilter !== "all" ||
            statusFilter !== "all",
          )}
          clear={() => setAssignIds([])}
        />
      )}

      <Card className="admin-people-table overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {canAssignAssessments && (
                <TableHead className="w-10">
                  <Checkbox
                    aria-label={tx("Tick everyone on this page")}
                    checked={(() => {
                      const ids = directoryPage.items
                        .map((row) => row.dashboardEmployeeId)
                        .filter((id): id is string => Boolean(id));
                      return ids.length > 0 && ids.every((id) => assignIds.includes(id));
                    })()}
                    onCheckedChange={(checked) => {
                      const ids = directoryPage.items
                        .filter((row) => row.dashboardEmployeeId && row.status !== "archived")
                        .map((row) => row.dashboardEmployeeId!);
                      setAssignIds((current) =>
                        checked
                          ? [...new Set([...current, ...ids])]
                          : current.filter((id) => !ids.includes(id)),
                      );
                    }}
                  />
                </TableHead>
              )}
              <TableHead>{tx("Name")}</TableHead>
              <TableHead>{tx("Email")}</TableHead>
              <TableHead>{tx("Type / role")}</TableHead>
              <TableHead>{tx("Teams / job title")}</TableHead>
              <TableHead>{tx("Sign-in")}</TableHead>
              <TableHead>{tx("Account status")}</TableHead>
              <TableHead className="text-right">{tx("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {directoryLoading
              ? Array.from({ length: 6 }).map((_, index) => (
                  <TableRow key={`people-loading-${index}`}>
                    {canAssignAssessments && <TableCell />}
                    <TableCell>
                      <Skeleton className="h-4 w-32" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-56" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-28" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-36" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-20" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-6 w-20 rounded-full" />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Skeleton className="h-9 w-36 rounded-full" />
                        <Skeleton className="h-9 w-9 rounded-md" />
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              : directoryPage.items.map((row) => (
                  <TableRow key={`${row.kind}-${row.id}`}>
                    {canAssignAssessments && (
                      <TableCell className="w-10">
                        {row.dashboardEmployeeId && row.status !== "archived" ? (
                          <Checkbox
                            aria-label={tx("Tick {0}", row.name)}
                            checked={assignIds.includes(row.dashboardEmployeeId)}
                            onCheckedChange={(checked) =>
                              setAssignIds((current) =>
                                checked
                                  ? [...new Set([...current, row.dashboardEmployeeId!])]
                                  : current.filter((id) => id !== row.dashboardEmployeeId),
                              )
                            }
                          />
                        ) : null}
                      </TableCell>
                    )}
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{row.email}</TableCell>
                    <TableCell className="text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{tx.label(row.roleLabel)}</span>
                        {row.isSuperAdmin && (
                          <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-700">
                            {tx("Protected")}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>
                        {row.user?.dataScope === "company" && !adminJobTitle(row.user)
                          ? tx("All teams")
                          : row.detail}
                      </div>
                      {row.managedTeamNames.length > 0 && (
                        <div className="mt-1 text-xs font-semibold text-[#e5185d]">
                          {tx("Manages:")} {row.managedTeamNames.join(", ")}
                        </div>
                      )}
                      <div className="mt-1 text-xs text-muted-foreground">
                        {row.managerNames.length
                          ? tx("Managers: {0}", row.managerNames.join(", "))
                          : tx("No manager assigned")}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.status === "invited" || row.status === "expired"
                        ? tx("Email invitation")
                        : row.status === "app_pending"
                          ? tx("Invitation accepted")
                          : tx("Password")}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={row.status}
                        label={row.status === "active" ? tx("Account active") : undefined}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        {row.dashboardEmployeeId && row.status === "active" && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="rounded-full border-[#e5185d]/25 bg-[#fce3ec]/55 text-[#e5185d] hover:bg-[#fce3ec]"
                            onClick={() =>
                              navigate({
                                to: "/monitoring",
                                search: {
                                  employeeId: row.dashboardEmployeeId!,
                                  day: todayIsoDate(),
                                  tab: "attendance",
                                },
                              })
                            }
                          >
                            <Activity className="mr-1.5 h-3.5 w-3.5" />
                            {tx("Monitor")}
                          </Button>
                        )}
                        {row.isCurrentUser && !row.dashboardEmployeeId ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => navigate({ to: "/profile" })}
                          >
                            <UserCircle className="mr-1.5 h-3.5 w-3.5" />
                            {tx("My profile")}
                          </Button>
                        ) : null}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="sm" className="px-2.5">
                              <MoreHorizontal className="h-4 w-4" />
                              <span className="sr-only">{tx("Open actions")}</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            {row.dashboardEmployeeId && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  navigate({
                                    to: "/employees/$employeeId",
                                    params: { employeeId: row.dashboardEmployeeId! },
                                  })
                                }
                              >
                                <UserCircle className="h-4 w-4" />
                                {tx("Employee profile")}
                              </DropdownMenuItem>
                            )}
                            {row.kind === "employee" ? (
                              <>
                                {canManageAccess && row.status !== "archived" && (
                                  <DropdownMenuItem onSelect={() => openAccess(row)}>
                                    <KeyRound className="h-4 w-4" />
                                    {tx("Manage employee")}
                                  </DropdownMenuItem>
                                )}
                              </>
                            ) : (
                              <>
                                {canManageAccess &&
                                  row.user &&
                                  (row.isCurrentUser ||
                                    canManageAdminUser(currentUser, row.user)) && (
                                    <DropdownMenuItem onSelect={() => openAccess(row)}>
                                      <KeyRound className="h-4 w-4" />
                                      {tx("Manage employee")}
                                    </DropdownMenuItem>
                                  )}
                              </>
                            )}
                            {(row.status === "invited" || row.status === "expired") &&
                              row.employee?.invitation && (
                                <DropdownMenuItem
                                  disabled={resendMutation.isPending}
                                  onSelect={() =>
                                    resendMutation.mutate(row.employee!.invitation!.id)
                                  }
                                >
                                  <RefreshCw className="h-4 w-4" />
                                  {tx("Resend invitation")}
                                </DropdownMenuItem>
                              )}
                            {can(permissions.peopleArchive) &&
                              !row.isCurrentUser &&
                              !row.isSuperAdmin && (
                                <>
                                  <DropdownMenuSeparator />
                                  {row.status !== "archived" ? (
                                    canArchiveEmployees(currentUser) && (
                                      <DropdownMenuItem
                                        disabled={archiveMutation.isPending}
                                        className="text-destructive focus:text-destructive"
                                        onSelect={() => changeArchiveStatus(row, true)}
                                      >
                                        <Archive className="h-4 w-4" />
                                        {tx("Archive")}
                                      </DropdownMenuItem>
                                    )
                                  ) : (
                                    <>
                                      {canArchiveEmployees(currentUser) && (
                                        <DropdownMenuItem
                                          disabled={archiveMutation.isPending}
                                          onSelect={() => changeArchiveStatus(row, false)}
                                        >
                                          <ArchiveRestore className="h-4 w-4" />
                                          {tx("Restore")}
                                        </DropdownMenuItem>
                                      )}
                                      {archiveOnly && (
                                        <DropdownMenuItem
                                          disabled={deleteMutation.isPending}
                                          className="text-destructive focus:text-destructive"
                                          onSelect={() => deleteArchivedPerson(row)}
                                        >
                                          <Trash2 className="h-4 w-4" />
                                          {tx("Delete")}
                                        </DropdownMenuItem>
                                      )}
                                    </>
                                  )}
                                </>
                              )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {row.isCurrentUser && (
                          <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
                            {tx("You")}
                          </span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={canAssignAssessments ? 8 : 7}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  {tx("No people match your filters.")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {!directoryLoading && <AdminPagination {...directoryPage} label={tx("People")} />}
      </Card>

      <AddPersonWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        teams={teams.data ?? []}
        employees={employees.data ?? []}
        users={users.data ?? []}
        currentUser={currentUser}
        canManagePayroll={canManagePayroll}
        onCreated={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["users"] }),
            queryClient.invalidateQueries({ queryKey: ["employees"] }),
            queryClient.invalidateQueries({ queryKey: ["teams"] }),
          ]);
        }}
      />

      {/* Manage admin access */}
      <Dialog
        open={!!editPersonRow}
        onOpenChange={(open) => {
          if (!open) {
            setEditPersonRow(null);
            setEditUser(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[88vh] flex-col overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="shrink-0 border-b px-5 py-4">
            <DialogTitle>{tx("Manage employee")}</DialogTitle>
            <DialogDescription>
              {tx(
                "Update identity, password, role, permissions, schedule, breaks, and overtime from one place.",
              )}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              updateMutation.mutate();
            }}
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-6">
              {editUser?.isSuperAdmin && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                  {tx(
                    "Protected owner account: this is the company's primary Super Admin. Role, access scope, archive, delete, and email changes are locked.",
                  )}
                </p>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-name">{tx("Name")}</Label>
                  <Input
                    id="edit-name"
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-email">{tx("Email")}</Label>
                  <Input
                    id="edit-email"
                    type="email"
                    value={editEmail}
                    onChange={(event) => setEditEmail(event.target.value)}
                    disabled={editUser?.isSuperAdmin}
                    required
                  />
                  {editUser?.isSuperAdmin && (
                    <p className="text-xs text-muted-foreground">
                      {tx("Email is locked for the protected owner account.")}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-job-title">{tx("Job title")}</Label>
                  <Input
                    id="edit-job-title"
                    value={editJobTitle}
                    onChange={(event) => setEditJobTitle(event.target.value)}
                    placeholder={tx("e.g. Operations Manager")}
                  />
                </div>
                {managedEmployeeId && (
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-start-date">{tx("Employment start date")}</Label>
                    <DateInput
                      id="edit-start-date"
                      value={editStartDate}
                      onChange={(event) => setEditStartDate(event.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      {tx("Used to calculate annual leave eligibility and payroll periods.")}
                    </p>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="edit-password">{tx("Reset password")}</Label>
                  <PasswordInput
                    id="edit-password"
                    value={editPassword}
                    onChange={(event) => setEditPassword(event.target.value)}
                    minLength={editPassword ? 8 : undefined}
                    placeholder={tx("Type a new password, or leave blank")}
                  />
                  <p className="text-xs text-muted-foreground">
                    {tx(
                      "If filled, the new password will replace the current one. Share it securely.",
                    )}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label>{tx("Role preset")}</Label>
                  <Select
                    value={editPreset}
                    onValueChange={(value) => choosePreset(value as AccessPreset)}
                    disabled={!canChangeRoles}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {allowedRoleOptions.includes("employee") && (
                        <SelectItem value="employee">{tx("Employee")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("team_owner") && (
                        <SelectItem value="team_owner">{tx("Team lead")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("hr") && (
                        <SelectItem value="hr">{tx("HR")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("general_admin") && (
                        <SelectItem value="general_admin">{tx("General admin")}</SelectItem>
                      )}
                      <SelectItem value="custom">{tx("Custom permissions")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {!canChangeRoles && (
                    <p className="text-xs text-muted-foreground">
                      {isProtectedOwner
                        ? tx("Protected owner role changes are locked.")
                        : editingSelf
                          ? tx(
                              "You can reset your password here, but role changes for your own account are locked for safety.",
                            )
                          : tx(
                              "You need Manage access permission to change roles and permission presets.",
                            )}
                    </p>
                  )}
                </div>
              </div>

              {managedEmployeeId && canManagePayroll && (
                <div className="space-y-3 rounded-xl border p-3">
                  <div>
                    <Label>{tx("Team membership & team role")}</Label>
                    <p className="text-xs text-muted-foreground">
                      {tx(
                        "Team role describes this person inside their teams. It is separate from the system access role below.",
                      )}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
                    <div className="grid gap-2 sm:grid-cols-2">
                      {activeTeams.map((team) => (
                        <label
                          key={team.id}
                          className="flex items-center gap-2 rounded-lg border p-2.5 text-sm font-semibold"
                        >
                          <Checkbox
                            disabled={!canManageTeams}
                            checked={editEmployeeTeamIds.includes(team.id)}
                            onCheckedChange={(checked) =>
                              setEditEmployeeTeamIds((current) =>
                                checked === true
                                  ? [...new Set([...current, team.id])]
                                  : current.filter((id) => id !== team.id),
                              )
                            }
                          />
                          {team.name}
                        </label>
                      ))}
                    </div>
                    <div className="space-y-1.5">
                      <Label>{tx("Role in selected teams")}</Label>
                      <Select
                        disabled={!canManageTeams}
                        value={editEmployeeTeamRole}
                        onValueChange={(value) => setEditEmployeeTeamRole(value as TeamMemberRole)}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="team_manager">{tx("Team manager")}</SelectItem>
                          <SelectItem value="team_lead">{tx("Team lead")}</SelectItem>
                          <SelectItem value="senior">{tx("Senior")}</SelectItem>
                          <SelectItem value="member">{tx("Member")}</SelectItem>
                          <SelectItem value="trainee">{tx("Trainee")}</SelectItem>
                        </SelectContent>
                      </Select>
                      {!canManageTeams && (
                        <p className="text-xs text-muted-foreground">
                          {tx("Team membership is read-only without Manage teams permission.")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {managedEmployeeId && (
                <div className="space-y-3 rounded-xl border p-3">
                  <div>
                    <Label>{tx("Work schedule & overtime")}</Label>
                    <p className="text-xs text-muted-foreground">
                      {tx(
                        "Attendance, lateness, idle time, and overtime use this employee schedule.",
                      )}
                    </p>
                  </div>
                  {managedWorkProfile.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <>
                      <div className="grid gap-3 sm:grid-cols-4">
                        <div className="space-y-1.5 sm:col-span-2">
                          <Label>{tx("Timezone")}</Label>
                          <Select value={editTimezone} onValueChange={setEditTimezone}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Africa/Cairo">{tx("Africa/Cairo")}</SelectItem>
                              <SelectItem value="Europe/London">{tx("Europe/London")}</SelectItem>
                              <SelectItem value="UTC">{tx("UTC")}</SelectItem>
                              <SelectItem value="Asia/Riyadh">{tx("Asia/Riyadh")}</SelectItem>
                              <SelectItem value="Asia/Dubai">{tx("Asia/Dubai")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="manage-shift-start">{tx("Shift starts")}</Label>
                          <Input
                            id="manage-shift-start"
                            type="time"
                            max={editShiftEnd}
                            value={editShiftStart}
                            aria-invalid={shiftMinutes(editShiftStart, editShiftEnd) <= 0}
                            onChange={(event) => setEditShiftStart(event.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="manage-shift-end">{tx("Shift ends")}</Label>
                          <Input
                            id="manage-shift-end"
                            type="time"
                            min={editShiftStart}
                            value={editShiftEnd}
                            aria-invalid={shiftMinutes(editShiftStart, editShiftEnd) <= 0}
                            onChange={(event) => setEditShiftEnd(event.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="manage-late-grace">{tx("Late grace (min)")}</Label>
                          <Input
                            id="manage-late-grace"
                            type="number"
                            min={0}
                            max={180}
                            value={editLateGraceMinutes}
                            onChange={(event) =>
                              setEditLateGraceMinutes(Number(event.target.value) || 0)
                            }
                          />
                        </div>
                        {canManagePayroll && (
                          <div className="flex items-end">
                            <label className="flex min-h-10 w-full items-center justify-between rounded-md border px-3 text-sm font-semibold">
                              {tx("Overtime eligible")}
                              <Switch
                                checked={editOvertimeEnabled}
                                onCheckedChange={setEditOvertimeEnabled}
                              />
                            </label>
                          </div>
                        )}
                        {canManagePayroll && (
                          <div className="space-y-1.5">
                            <Label htmlFor="manage-overtime-multiplier">
                              {tx("Overtime multiplier")}
                            </Label>
                            <Input
                              id="manage-overtime-multiplier"
                              type="number"
                              min={1}
                              max={5}
                              step={0.25}
                              value={editOvertimeMultiplier}
                              disabled={!editOvertimeEnabled}
                              onChange={(event) =>
                                setEditOvertimeMultiplier(Number(event.target.value) || 1)
                              }
                            />
                          </div>
                        )}
                      </div>
                      <div className="space-y-2">
                        <p className="text-xs font-bold uppercase text-muted-foreground">
                          {tx("Working days")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {WORK_DAYS.map((day) => {
                            const selected = editWorkingDays.includes(day.value);
                            return (
                              <Button
                                key={day.value}
                                type="button"
                                size="sm"
                                variant={selected ? "default" : "outline"}
                                onClick={() =>
                                  setEditWorkingDays((current) =>
                                    selected
                                      ? current.filter((value) => value !== day.value)
                                      : [...current, day.value].sort(),
                                  )
                                }
                              >
                                {tx.label(day.label)}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold uppercase text-muted-foreground">
                            {tx("Breaks")}
                          </p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditBreakRules((current) => [
                                ...current,
                                {
                                  name: "New break",
                                  minutes: 15,
                                  paid: true,
                                  start_time: editShiftStart,
                                  end_time: addClockMinutes(editShiftStart, 15),
                                },
                              ])
                            }
                          >
                            <Plus /> {tx("Add break")}
                          </Button>
                        </div>
                        {editBreakRules.map((rule, index) => (
                          <div
                            key={`${rule.name}-${index}`}
                            className={cn(
                              "grid items-end gap-2 rounded-lg border border-transparent bg-muted/30 p-2 sm:grid-cols-[1fr_110px_110px_110px_auto]",
                              editScheduleProblems.breakIndexes.has(index) &&
                                "border-destructive/60 bg-destructive/5",
                            )}
                          >
                            <div className="space-y-1">
                              <Label>{tx("Break name")}</Label>
                              <Input
                                value={rule.name}
                                onChange={(event) =>
                                  setEditBreakRules((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, name: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>{tx("Starts")}</Label>
                              <Input
                                type="time"
                                min={editShiftStart}
                                max={rule.end_time?.slice(0, 5) || editShiftEnd}
                                value={rule.start_time ?? ""}
                                aria-invalid={editScheduleProblems.breakIndexes.has(index)}
                                onChange={(event) => {
                                  const nextStart = event.target.value;
                                  const nextMinutes = Math.max(
                                    0,
                                    shiftMinutes(nextStart, rule.end_time?.slice(0, 5) ?? ""),
                                  );
                                  setEditBreakRules((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? {
                                            ...item,
                                            start_time: nextStart,
                                            minutes: nextMinutes,
                                          }
                                        : item,
                                    ),
                                  );
                                }}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>{tx("Ends")}</Label>
                              <Input
                                type="time"
                                min={rule.start_time?.slice(0, 5) || editShiftStart}
                                max={editShiftEnd}
                                value={rule.end_time ?? ""}
                                aria-invalid={editScheduleProblems.breakIndexes.has(index)}
                                onChange={(event) => {
                                  const [startHour = 0, startMinute = 0] = String(
                                    rule.start_time ?? "00:00",
                                  )
                                    .split(":")
                                    .map(Number);
                                  const [endHour = 0, endMinute = 0] = event.target.value
                                    .split(":")
                                    .map(Number);
                                  const minutes = Math.max(
                                    0,
                                    endHour * 60 + endMinute - startHour * 60 - startMinute,
                                  );
                                  setEditBreakRules((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, end_time: event.target.value, minutes }
                                        : item,
                                    ),
                                  );
                                }}
                              />
                            </div>
                            <label className="flex h-10 items-center justify-between rounded-md border px-3 text-sm font-semibold">
                              {tx("Paid")}
                              <Switch
                                checked={rule.paid}
                                onCheckedChange={(paid) =>
                                  setEditBreakRules((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index ? { ...item, paid } : item,
                                    ),
                                  )
                                }
                              />
                            </label>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={tx("Remove {0}", rule.name)}
                              onClick={() =>
                                setEditBreakRules((current) =>
                                  current.filter((_, itemIndex) => itemIndex !== index),
                                )
                              }
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        ))}
                        {editScheduleProblems.messages.length > 0 && (
                          <div
                            role="alert"
                            className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs font-semibold text-destructive"
                          >
                            {editScheduleProblems.messages.map((message) => (
                              <p key={message}>{message}</p>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {managedEmployeeId && (
                <div className="space-y-3 rounded-xl border p-3">
                  <div>
                    <Label>{tx("Salary")}</Label>
                    <p className="text-xs text-muted-foreground">
                      {tx("Used by payroll previews and the monthly payroll sheet.")}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>{tx("Salary type")}</Label>
                      <Select
                        value={editSalaryType}
                        onValueChange={(value) => setEditSalaryType(value as "monthly" | "hourly")}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="monthly">{tx("Monthly")}</SelectItem>
                          <SelectItem value="hourly">{tx("Hourly")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>
                        {editSalaryType === "monthly" ? tx("Monthly salary") : tx("Hourly rate")}
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          type={showEditSalary ? "number" : "password"}
                          min={0}
                          step={0.01}
                          value={editSalaryAmount}
                          onFocus={selectZeroOnFocus}
                          onChange={(event) => setEditSalaryAmount(Number(event.target.value) || 0)}
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          onClick={() => setShowEditSalary((current) => !current)}
                          aria-label={showEditSalary ? tx("Hide salary") : tx("Show salary")}
                        >
                          {showEditSalary ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label>{tx("Currency")}</Label>
                      <Select
                        value={editSalaryCurrency}
                        onValueChange={(value) =>
                          setEditSalaryCurrency(value as typeof editSalaryCurrency)
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(["EGP", "GBP", "USD", "EUR", "SAR", "AED"] as const).map((currency) => (
                            <SelectItem key={currency} value={currency}>
                              {currency}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>{tx("Access scope")}</Label>
                  {editRole !== "team_owner" && (
                    <span className="rounded-full bg-success/10 px-2.5 py-1 text-[11px] font-bold text-success">
                      {editRole === "employee" ? tx("Own account") : tx("Whole company")}
                    </span>
                  )}
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {editRole === "employee" ? (
                    <button
                      type="button"
                      disabled
                      className="rounded-lg border border-[#e5185d] bg-[#fce3ec]/50 p-3 text-start text-sm"
                    >
                      <span className="font-bold">{tx("Own account only")}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {tx(
                          "Employees only see their own dashboard, timesheets, leave, and schedule.",
                        )}
                      </span>
                    </button>
                  ) : editRole === "team_owner" ? (
                    <button
                      type="button"
                      disabled={!canChangeRoles}
                      onClick={() => changeDataScope("assigned_teams")}
                      className={cn(
                        "rounded-lg border p-3 text-start text-sm transition hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-45",
                        "border-[#e5185d] bg-[#fce3ec]/50",
                      )}
                    >
                      <span className="font-bold">{tx("Assigned teams")}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {tx("Team leads only see the teams assigned below.")}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="rounded-lg border border-[#e5185d] bg-[#fce3ec]/50 p-3 text-start text-sm"
                    >
                      <span className="font-bold">{tx("Whole company")}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {tx("HR and General admin have company-wide visibility.")}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {editPermissionMode === "custom" && (
                <div className="space-y-1.5 rounded-xl border p-3">
                  <Label>{tx("Base role for this custom account")}</Label>
                  <Select
                    value={editRole}
                    onValueChange={(value) => changeBaseRole(value as EditableRole)}
                    disabled={!canChangeRoles}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {allowedRoleOptions.includes("employee") && (
                        <SelectItem value="employee">{tx("Employee")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("team_owner") && (
                        <SelectItem value="team_owner">{tx("Team lead")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("hr") && (
                        <SelectItem value="hr">{tx("HR")}</SelectItem>
                      )}
                      {allowedRoleOptions.includes("general_admin") && (
                        <SelectItem value="general_admin">{tx("General admin")}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {tx(
                      "Team lead is limited to selected teams. General admin and HR can be company-wide.",
                    )}
                  </p>
                </div>
              )}

              {canChangeRoles && editRole === "team_owner" && (
                <TeamAccessSelector
                  teams={teams.data ?? []}
                  teamIds={editTeamIds}
                  onToggle={(id, checked) =>
                    setEditTeamIds((current) =>
                      checked ? [...new Set([...current, id])] : current.filter((x) => x !== id),
                    )
                  }
                />
              )}

              <RoleAccessSummary
                role={editRole}
                mode={editPermissionMode}
                permissionCount={visiblePermissionKeys.length}
                showFull={showFullPermissions}
                onToggleFull={() => setShowFullPermissions((value) => !value)}
              />

              {!isProtectedOwner && editRole !== "employee" && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/25">
                  <Label>{tx("Employee tracking included")}</Label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tx(
                      "This role also uses the desktop app and has attendance, shift, breaks, idle time, overtime, and payroll records. Only the protected Super admin is excluded.",
                    )}
                  </p>
                </div>
              )}

              {showFullPermissions && editPermissionMode === "custom" && catalog.data && (
                <PermissionChecklist
                  permissions={visiblePermissionDefinitions}
                  selected={editPermissions}
                  disabled={!canChangeRoles}
                  onToggle={(key, checked) =>
                    setEditPermissions((current) =>
                      checked ? [...new Set([...current, key])] : current.filter((x) => x !== key),
                    )
                  }
                />
              )}

              {showFullPermissions && catalog.data && (
                <PermissionPreview
                  role={editRole}
                  mode={editPermissionMode}
                  permissions={visiblePermissionDefinitions}
                  selectedKeys={visiblePermissionKeys}
                />
              )}
            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t bg-card px-5 py-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditPersonRow(null);
                  setEditUser(null);
                }}
              >
                {tx("Cancel")}
              </Button>
              <Button
                type="submit"
                disabled={updateMutation.isPending || editScheduleProblems.messages.length > 0}
              >
                {updateMutation.isPending ? tx("Saving...") : tx("Save employee")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ArchiveEmployeeDialog
        open={archiveTarget !== null}
        name={archiveTarget?.name}
        startDate={archiveTarget?.employee?.startDate}
        pending={archiveMutation.isPending}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        onConfirm={(details) => {
          if (archiveTarget)
            archiveMutation.mutate({ row: archiveTarget, archived: true, details });
        }}
      />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tx("Delete")} {deleteTarget?.name} {tx("permanently?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tx(
                "Their email will become available again, but historical work records will be kept.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget);
                setDeleteTarget(null);
              }}
            >
              {tx("Delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AddPersonWizard({
  open,
  onOpenChange,
  teams,
  employees,
  users,
  currentUser,
  canManagePayroll,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teams: Team[];
  employees: Employee[];
  users: User[];
  currentUser?: User | null;
  canManagePayroll: boolean;
  onCreated: () => Promise<void>;
}) {
  const tx = useAdminText();
  const navigate = useNavigate();
  const [step, setStep] = useState<"type" | "form" | "work" | "review" | "invited">("type");
  const [kind, setKind] = useState<PersonKind>("employee");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [jobTitle, setJobTitle] = useState("");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState("");
  const [annualLeaveDays, setAnnualLeaveDays] = useState(21);
  const [shiftStart, setShiftStart] = useState("10:00");
  const [shiftEnd, setShiftEnd] = useState("18:00");
  const [offDays, setOffDays] = useState<number[]>(DEFAULT_WEEKLY_OFF_DAYS);
  const [salaryType, setSalaryType] = useState<"monthly" | "hourly">("monthly");
  const [salaryAmount, setSalaryAmount] = useState("0");
  const [hourlyRate, setHourlyRate] = useState("0");
  const [salaryCurrency, setSalaryCurrency] = useState("EGP");
  const [showSalary, setShowSalary] = useState(false);
  const defaults = useCompanyBreaks(open && (step === "work" || step === "review"));
  const [editedBreaks, setEditedBreaks] = useState<FixedBreak[] | null>(null);
  const breaks = editedBreaks ?? defaults.rules ?? [];
  const breaksReady = editedBreaks !== null || defaults.rules !== undefined;
  function setBreaks(edit: (rows: FixedBreak[]) => FixedBreak[]) {
    setEditedBreaks((prev) => edit(prev ?? defaults.rules ?? []));
  }
  const canCreateTeamLeader = canAssignRole(currentUser, "team_owner");
  const canCreateHr = canAssignRole(currentUser, "hr");
  const canCreateGeneralAdmin = canAssignRole(currentUser, "general_admin");

  // Invitation confirmation for every tracked role that chooses its own password.
  const [createdEmployee, setCreatedEmployee] = useState<Employee | null>(null);
  const [createdInvitation, setCreatedInvitation] = useState<PersonInvitationSummary>();
  const [invitationEmailQueued, setInvitationEmailQueued] = useState(false);

  function reset() {
    setStep("type");
    setKind("employee");
    setName("");
    setEmail("");
    setNameTouched(false);
    setEmailTouched(false);
    setJobTitle("");
    setTeamIds([]);
    setStartDate("");
    setAnnualLeaveDays(21);
    setShiftStart("10:00");
    setShiftEnd("18:00");
    setOffDays(DEFAULT_WEEKLY_OFF_DAYS);
    setSalaryType("monthly");
    setSalaryAmount("0");
    setHourlyRate("0");
    setSalaryCurrency("EGP");
    setShowSalary(false);
    setEditedBreaks(null);
    setCreatedEmployee(null);
    setCreatedInvitation(undefined);
    setInvitationEmailQueued(false);
  }

  useEffect(() => {
    if (kind === "general_admin" && !canCreateGeneralAdmin) setKind("employee");
    if (kind === "hr" && !canCreateHr) setKind("employee");
    if (kind === "team_owner" && !canCreateTeamLeader) setKind("employee");
  }, [canCreateGeneralAdmin, canCreateHr, canCreateTeamLeader, kind]);

  function close() {
    onOpenChange(false);
    // Delay reset so the closing animation doesn't flash the first step.
    setTimeout(reset, 200);
  }

  const normalizedName = name.trim().replace(/\s+/g, " ");
  const normalizedEmail = email.trim().toLowerCase();
  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
  const identityIsValid = normalizedName.length > 0 && emailIsValid;
  const existingPerson = normalizedEmail
    ? (() => {
        const employee = employees.find((item) => item.email.toLowerCase() === normalizedEmail);
        if (employee) {
          return {
            type: "employee" as const,
            name: employee.name,
            status: employeeDirectoryStatus(employee),
            id: employee.id,
          };
        }
        const user = users.find((item) => item.email.toLowerCase() === normalizedEmail);
        if (user) {
          return {
            type: "admin" as const,
            name: user.name,
            status: user.status,
            id: user.id,
          };
        }
        return null;
      })()
    : null;
  const existingPersonMessage = existingPerson
    ? `${existingPerson.name} already exists as ${existingPerson.type === "employee" ? "an employee" : "an admin"} (${existingPerson.status}).`
    : null;

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!identityIsValid) {
        throw new Error("Enter the employee name and a valid work email.");
      }
      if (existingPerson) {
        throw new Error(existingPersonMessage ?? "A person with this email already exists.");
      }
      const invitation = await invitePerson({
        name: normalizedName,
        email: normalizedEmail,
        kind: kind === "team_owner" ? "team_manager" : kind,
        teamIds,
        jobTitle,
        timezone: "Africa/Cairo",
        startDate,
        annualLeaveDays: effectiveAnnualLeaveDays,
        workProfile: {
          shiftStart,
          shiftEnd,
          workingDays: [0, 1, 2, 3, 4, 5, 6].filter((day) => !offDays.includes(day)),
          weeklyOffDays: offDays,
          requiredDailyMinutes: Math.max(60, requiredDailyMinutes),
          breakRules: invitationBreakRules(editedBreaks),
          lateGraceMinutes: 15,
          ...(canManagePayroll
            ? {
                overtimeEnabled: false,
                overtimeBasis: undefined,
                overtimeRateMultiplier: 1,
                salaryAmount: salaryType === "monthly" ? Number(salaryAmount) : Number(hourlyRate),
                salaryCurrency,
                salaryType,
              }
            : {}),
        },
      });
      const employee = invitation.employeeId ? await getEmployee(invitation.employeeId) : undefined;
      return { kind, employee, invitation };
    },
    onSuccess: async (result) => {
      await onCreated();
      if (result.employee && result.invitation.invitation) {
        setCreatedEmployee(result.employee);
        setCreatedInvitation(result.invitation.invitation);
        setInvitationEmailQueued(result.invitation.emailQueued);
        setStep("invited");
        toast.success(
          result.invitation.emailQueued
            ? tx("{0} invited", tx.label(kindLabel(result.kind)))
            : tx(
                "{0} created, but the invitation email was not queued",
                tx.label(kindLabel(result.kind)),
              ),
        );
      } else {
        toast.success(
          result.invitation.emailQueued
            ? tx("Account created and invitation queued")
            : tx("Account created, but the invitation email was not queued"),
        );
        close();
      }
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to create person")),
  });

  const resendCreatedInvitationMutation = useMutation({
    mutationFn: () => resendPersonInvitation(createdInvitation!.id),
    onSuccess: ({ invitation, emailQueued }) => {
      setCreatedInvitation(invitation);
      setInvitationEmailQueued(emailQueued);
      toast.success(
        emailQueued
          ? tx("Invitation sent again")
          : tx("Invitation renewed, but email was not queued"),
      );
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to resend invitation")),
  });

  function submitForm(event: FormEvent) {
    event.preventDefault();
    setNameTouched(true);
    setEmailTouched(true);
    if (!identityIsValid) {
      toast.error(tx("Enter the employee name and a valid work email."));
      return;
    }
    if (existingPerson) {
      toast.error(existingPersonMessage ?? tx("A person with this email already exists."));
      return;
    }
    setStep("work");
  }

  const shiftTimeOptions = Array.from({ length: 96 }, (_, index) => {
    const hours = Math.floor(index / 4);
    const minutes = (index % 4) * 15;
    const value = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    const hour12 = hours % 12 || 12;
    return {
      value,
      label: `${hour12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`,
    };
  });
  const timeToMinutes = (value: string) => {
    const [hours = 0, minutes = 0] = value.split(":").map(Number);
    return hours * 60 + minutes;
  };
  const minutesToTime = (value: number) => {
    const safeValue = Math.max(0, Math.min(23 * 60 + 59, Math.round(value)));
    return `${String(Math.floor(safeValue / 60)).padStart(2, "0")}:${String(safeValue % 60).padStart(2, "0")}`;
  };
  const shiftStartMinutes = timeToMinutes(shiftStart);
  const shiftEndMinutes = timeToMinutes(shiftEnd);
  const breakTimeOptions = shiftTimeOptions.filter((option) => {
    const minutes = timeToMinutes(option.value);
    return minutes >= shiftStartMinutes && minutes <= shiftEndMinutes;
  });
  const breakStartOptions = breakTimeOptions.filter(
    (option) => timeToMinutes(option.value) < shiftEndMinutes,
  );
  const nextBreakEnd = (startTime: string, duration = 15) =>
    minutesToTime(Math.min(shiftEndMinutes, timeToMinutes(startTime) + Math.max(1, duration)));
  const addBreak = () =>
    setBreaks((items) => [
      ...items,
      {
        name: `Break ${items.length + 1}`,
        start_time: shiftStart,
        end_time: nextBreakEnd(shiftStart, 15),
        minutes: 15,
        paid: true,
      },
    ]);
  const updateBreakStart = (index: number, startTime: string) =>
    setBreaks((rows) =>
      rows.map((row, i) => {
        if (i !== index) return row;
        const duration = Math.max(
          1,
          row.minutes || timeToMinutes(row.end_time) - timeToMinutes(row.start_time) || 15,
        );
        return {
          ...row,
          start_time: startTime,
          end_time: nextBreakEnd(startTime, duration),
          minutes: Math.min(duration, Math.max(1, shiftEndMinutes - timeToMinutes(startTime))),
        };
      }),
    );
  const updateBreakEnd = (index: number, endTime: string) =>
    setBreaks((rows) =>
      rows.map((row, i) => {
        if (i !== index) return row;
        const startMinutes = timeToMinutes(row.start_time);
        const safeEndMinutes = Math.max(startMinutes + 1, timeToMinutes(endTime));
        return {
          ...row,
          end_time: minutesToTime(Math.min(shiftEndMinutes, safeEndMinutes)),
          minutes: Math.max(1, Math.min(shiftEndMinutes, safeEndMinutes) - startMinutes),
        };
      }),
    );
  useEffect(() => {
    setEditedBreaks((rows) => {
      if (!rows) return null;
      let changed = false;
      const normalized = rows.map((row) => {
        const duration = Math.max(1, row.minutes || 15);
        const startMinutes = Math.max(
          shiftStartMinutes,
          Math.min(timeToMinutes(row.start_time), Math.max(shiftStartMinutes, shiftEndMinutes - 1)),
        );
        const endMinutes = Math.min(
          shiftEndMinutes,
          Math.max(
            startMinutes + 1,
            timeToMinutes(row.end_time) <= startMinutes
              ? startMinutes + duration
              : timeToMinutes(row.end_time),
          ),
        );
        const next = {
          ...row,
          start_time: minutesToTime(startMinutes),
          end_time: minutesToTime(endMinutes),
          minutes: Math.max(1, endMinutes - startMinutes),
        };
        changed =
          changed ||
          next.start_time !== row.start_time ||
          next.end_time !== row.end_time ||
          next.minutes !== row.minutes;
        return next;
      });
      return changed ? normalized : rows;
    });
  }, [editedBreaks, shiftEndMinutes, shiftStartMinutes]);
  const currentLeaveYear = new Date().getFullYear();
  const currentYearLeaveCredit = (() => {
    if (!startDate) return null;
    const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
    const now = new Date();
    const targetMonthStart = new Date(startYear, startMonth - 1 + 6, 1, 12);
    const targetMonthLastDay = new Date(
      targetMonthStart.getFullYear(),
      targetMonthStart.getMonth() + 1,
      0,
    ).getDate();
    const eligibleAt = new Date(
      targetMonthStart.getFullYear(),
      targetMonthStart.getMonth(),
      Math.min(startDay, targetMonthLastDay),
      12,
    );
    const tenYearMonthLastDay = new Date(startYear + 10, startMonth, 0).getDate();
    const tenYearAnniversary = new Date(
      startYear + 10,
      startMonth - 1,
      Math.min(startDay, tenYearMonthLastDay),
      12,
    );
    const hasTenYearsService = now >= tenYearAnniversary;
    const effectiveAnnualDays = Math.max(annualLeaveDays, hasTenYearsService ? 30 : 21);
    const eligibleYear = eligibleAt.getFullYear();
    const creditType =
      currentLeaveYear < eligibleYear
        ? "not_eligible"
        : currentLeaveYear > eligibleYear
          ? "full"
          : "first_year";
    return {
      eligibleAt: formatDisplayDate(eligibleAt),
      year: currentLeaveYear,
      days:
        creditType === "not_eligible"
          ? 0
          : creditType === "full"
            ? effectiveAnnualDays
            : Math.min(effectiveAnnualDays, FIRST_YEAR_ANNUAL_LEAVE_DAYS),
      creditType,
      hasTenYearsService,
      effectiveAnnualDays,
    };
  })();
  const effectiveAnnualLeaveDays = currentYearLeaveCredit?.effectiveAnnualDays ?? annualLeaveDays;
  const displayedLeaveDays = currentYearLeaveCredit?.days ?? annualLeaveDays;
  const leaveCreditHelp = currentYearLeaveCredit
    ? currentYearLeaveCredit.creditType === "not_eligible"
      ? tx(
          "No annual leave credit for {0}. Eligible after 6 months on {1}.",
          currentYearLeaveCredit.year,
          currentYearLeaveCredit.eligibleAt,
        )
      : currentYearLeaveCredit.creditType === "full"
        ? currentYearLeaveCredit.hasTenYearsService
          ? tx(
              "Full {0}-day entitlement for {1} after 10 completed years of service.",
              currentYearLeaveCredit.effectiveAnnualDays,
              currentYearLeaveCredit.year,
            )
          : tx(
              "Full {0}-day entitlement for {1}. Eligible since {2}.",
              currentYearLeaveCredit.effectiveAnnualDays,
              currentYearLeaveCredit.year,
              currentYearLeaveCredit.eligibleAt,
            )
        : tx(
            "First-year entitlement for {0}: {1} days after 6 months of service. Eligible on {2}.",
            currentYearLeaveCredit.year,
            currentYearLeaveCredit.days,
            currentYearLeaveCredit.eligibleAt,
          )
    : tx("Default: {0} days per full calendar year.", annualLeaveDays);
  const shiftMinutes = Math.max(
    0,
    Math.round(
      (new Date(`2000-01-01T${shiftEnd}`).getTime() -
        new Date(`2000-01-01T${shiftStart}`).getTime()) /
        60000,
    ),
  );
  const requiredDailyMinutes = shiftMinutes;
  const estimatedMonthlyHours = (requiredDailyMinutes / 60) * 30;
  const calculatedHourlyRate =
    estimatedMonthlyHours > 0 ? Number(salaryAmount || 0) / estimatedMonthlyHours : 0;
  const calculatedMonthlySalary = Number(hourlyRate || 0) * estimatedMonthlyHours;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {step === "type" && tx("Add a person")}
            {step === "form" && tx("New {0}", tx.label(kindLabel(kind).toLowerCase()))}
            {step === "work" && tx("Work, breaks and salary")}
            {step === "review" && tx("Review and send invitation")}
            {step === "invited" && tx("Invitation sent")}
          </DialogTitle>
        </DialogHeader>

        {step === "type" && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {tx("Pick what you are adding. This decides how they sign in.")}
            </p>
            <TypeOption
              active={kind === "employee"}
              onClick={() => setKind("employee")}
              icon={UserCircle}
              title={tx("Employee")}
              subtitle={tx(
                "Tracked worker. Receives an email invitation to choose a password, then signs in to the desktop app with that email.",
              )}
            />
            {canCreateTeamLeader && (
              <TypeOption
                active={kind === "team_owner"}
                onClick={() => setKind("team_owner")}
                icon={UserPlus}
                title={tx("Team leader")}
                subtitle={tx(
                  "Tracked employee with a shift, breaks, attendance and desktop app, plus access to manage assigned teams.",
                )}
              />
            )}
            {canCreateGeneralAdmin && (
              <TypeOption
                active={kind === "general_admin"}
                onClick={() => setKind("general_admin")}
                icon={ShieldCheck}
                title={tx("General admin")}
                subtitle={tx(
                  "Tracked employee with the desktop app and attendance, plus company-wide administrative access.",
                )}
              />
            )}
            {canCreateHr && (
              <TypeOption
                active={kind === "hr"}
                onClick={() => setKind("hr")}
                icon={KeyRound}
                title={tx("HR")}
                subtitle={tx(
                  "Tracked employee with the desktop app and attendance, plus HR, schedules and payroll access.",
                )}
              />
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={close}>
                {tx("Cancel")}
              </Button>
              <Button onClick={() => setStep("form")}>{tx("Continue")}</Button>
            </div>
          </div>
        )}

        {step === "form" && (
          <form onSubmit={submitForm} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="person-name">{tx("Name *")}</Label>
                <Input
                  id="person-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={nameTouched && !normalizedName}
                  aria-describedby={
                    nameTouched && !normalizedName ? "person-name-error" : undefined
                  }
                  required
                />
                {nameTouched && !normalizedName && (
                  <p id="person-name-error" className="text-xs font-medium text-destructive">
                    {tx("Name is required.")}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="person-email">{tx("Work email *")}</Label>
                <Input
                  id="person-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  onBlur={() => setEmailTouched(true)}
                  aria-invalid={emailTouched && !emailIsValid}
                  aria-describedby={
                    emailTouched && !emailIsValid ? "person-email-error" : undefined
                  }
                  required
                />
                {emailTouched && !emailIsValid && (
                  <p id="person-email-error" className="text-xs font-medium text-destructive">
                    {tx("Enter a valid work email.")}
                  </p>
                )}
                {existingPersonMessage && (
                  <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                    {existingPersonMessage}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="person-job-title">{tx("Job title")}</Label>
                <Input
                  id="person-job-title"
                  value={jobTitle}
                  onChange={(event) => setJobTitle(event.target.value)}
                  placeholder={
                    kind === "employee"
                      ? tx("e.g. AI Engineer")
                      : kind === "team_owner"
                        ? tx("e.g. AI team lead")
                        : kind === "hr"
                          ? tx("e.g. HR Manager")
                          : tx("e.g. Operations Manager")
                  }
                />
              </div>
              {kind === "employee" && (
                <p className="self-end rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                  {tx(
                    "We will email a secure, expiring link so the employee can choose their own password. You will not need to create or share a password.",
                  )}
                </p>
              )}
              {kind !== "employee" && (
                <p className="self-end rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                  {tx(
                    "A secure temporary password will be generated and included in the invitation email.",
                  )}
                </p>
              )}
            </div>

            {(kind === "employee" || kind === "team_owner") && (
              <TeamAccessSelector
                teams={teams}
                teamIds={teamIds}
                onToggle={(id, checked) =>
                  setTeamIds((current) =>
                    checked ? [...new Set([...current, id])] : current.filter((x) => x !== id),
                  )
                }
              />
            )}
            {kind === "employee" && teamIds.length === 0 && (
              <p className="text-xs text-destructive">
                {tx("Choose at least one team. Every employee needs a team before tracking work.")}
              </p>
            )}

            <div className="flex justify-between gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setStep("type")}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                {tx("Back")}
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={close}>
                  {tx("Cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createMutation.isPending ||
                    !identityIsValid ||
                    Boolean(existingPerson) ||
                    ((kind === "employee" || kind === "team_owner") && teamIds.length === 0)
                  }
                >
                  {createMutation.isPending
                    ? kind === "employee"
                      ? tx("Sending...")
                      : tx("Creating...")
                    : tx("Next")}
                </Button>
              </div>
            </div>
          </form>
        )}

        {step === "work" && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>{tx("Employment start date")}</Label>
                <DateInput
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label>{tx("Annual leave entitlement")}</Label>
                <Input
                  type="number"
                  min={0}
                  max={365}
                  value={displayedLeaveDays}
                  readOnly
                  className="bg-muted"
                />
                <p className="mt-1 text-xs text-muted-foreground">{leaveCreditHelp}</p>
              </div>
              <div>
                <Label>{tx("Shift starts")}</Label>
                <Select value={shiftStart} onValueChange={setShiftStart}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {shiftTimeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {tx.label(option.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{tx("Shift ends")}</Label>
                <Select value={shiftEnd} onValueChange={setShiftEnd}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {shiftTimeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {tx.label(option.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label>{tx("Weekly days off")}</Label>
              <div className="mt-2 flex flex-wrap gap-2">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, day) => (
                  <label
                    key={label}
                    className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                  >
                    <Checkbox
                      checked={offDays.includes(day)}
                      onCheckedChange={(checked) =>
                        setOffDays((current) =>
                          checked
                            ? [...new Set([...current, day])]
                            : current.filter((item) => item !== day),
                        )
                      }
                    />
                    {tx.label(label)}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>{tx("Breaks (must be inside the shift)")}</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addBreak}
                  disabled={!breaksReady}
                >
                  <Plus className="mr-1 h-4 w-4" />
                  {tx("Add break")}
                </Button>
              </div>
              {!breaksReady && <BreakDefaultsStatus {...defaults} />}
              {breaks.map((item, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_120px_120px_100px_auto]"
                >
                  <Input
                    value={item.name}
                    onChange={(e) =>
                      setBreaks((rows) =>
                        rows.map((row, i) =>
                          i === index ? { ...row, name: e.target.value } : row,
                        ),
                      )
                    }
                  />
                  <Select
                    value={item.start_time}
                    onValueChange={(value) => updateBreakStart(index, value)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {breakStartOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {tx.label(option.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={item.end_time}
                    onValueChange={(value) => updateBreakEnd(index, value)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {breakTimeOptions
                        .filter(
                          (option) => timeToMinutes(option.value) > timeToMinutes(item.start_time),
                        )
                        .map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {tx.label(option.label)}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch
                      checked={item.paid}
                      onCheckedChange={(paid) =>
                        setBreaks((rows) =>
                          rows.map((row, i) => (i === index ? { ...row, paid } : row)),
                        )
                      }
                    />
                    {tx("Paid")}
                  </label>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => setBreaks((rows) => rows.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <div
              className={
                canManagePayroll
                  ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]"
                  : "hidden"
              }
            >
              <div>
                <Label>{tx("Salary type")}</Label>
                <Select
                  value={salaryType}
                  onValueChange={(value) => setSalaryType(value as typeof salaryType)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">{tx("Monthly")}</SelectItem>
                    <SelectItem value="hourly">{tx("Hourly")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{tx("Monthly salary")}</Label>
                <Input
                  type={showSalary ? "number" : "password"}
                  min={0}
                  step="0.01"
                  value={
                    salaryType === "monthly" ? salaryAmount : calculatedMonthlySalary.toFixed(2)
                  }
                  readOnly={salaryType === "hourly"}
                  className={salaryType === "hourly" ? "bg-muted" : undefined}
                  onFocus={selectZeroOnFocus}
                  onKeyDown={(event) => {
                    if (salaryAmount === "0" && /^\d$/.test(event.key)) {
                      event.preventDefault();
                      setSalaryAmount(event.key);
                    }
                  }}
                  onChange={(e) => setSalaryAmount(e.target.value)}
                />
              </div>
              <div>
                <Label>{tx("Hourly rate")}</Label>
                <Input
                  type={showSalary ? "number" : "password"}
                  min={0}
                  step="0.01"
                  value={salaryType === "monthly" ? calculatedHourlyRate.toFixed(2) : hourlyRate}
                  readOnly={salaryType === "monthly"}
                  className={salaryType === "monthly" ? "bg-muted" : undefined}
                  onFocus={selectZeroOnFocus}
                  onKeyDown={(event) => {
                    if (hourlyRate === "0" && /^\d$/.test(event.key)) {
                      event.preventDefault();
                      setHourlyRate(event.key);
                      setSalaryAmount((Number(event.key) * estimatedMonthlyHours).toFixed(2));
                    }
                  }}
                  onChange={(e) => {
                    setHourlyRate(e.target.value);
                    setSalaryAmount(
                      (Number(e.target.value || 0) * estimatedMonthlyHours).toFixed(2),
                    );
                  }}
                />
              </div>
              <div>
                <Label>{tx("Currency")}</Label>
                <Select value={salaryCurrency} onValueChange={setSalaryCurrency}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["EGP", "GBP", "USD", "EUR", "SAR", "AED"].map((currency) => (
                      <SelectItem key={currency} value={currency}>
                        {currency}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  onClick={() => setShowSalary((current) => !current)}
                  aria-label={showSalary ? tx("Hide salary") : tx("Show salary")}
                >
                  {showSalary ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <p className={canManagePayroll ? "text-xs text-muted-foreground" : "hidden"}>
              {tx("Calculated using 30 paid calendar days × shift hours =")}{" "}
              {estimatedMonthlyHours.toFixed(2)}{" "}
              {tx("paid hours/month. Weekly days off and scheduled breaks are paid and included.")}
            </p>
            <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              {tx("Time outside")} {tx.time(formatTimeOfDay(shiftStart))}–
              {tx.time(formatTimeOfDay(shiftEnd))}{" "}
              {tx(
                "is categorized as overtime, paid at the normal hourly rate, and requires approval each time. Breaks are part of the shift hours and are never counted as idle.",
              )}
            </p>
            <div className="flex justify-between">
              <Button variant="ghost" onClick={() => setStep("form")}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                {tx("Back")}
              </Button>
              <Button
                disabled={
                  !startDate ||
                  !breaksReady ||
                  shiftEnd <= shiftStart ||
                  breaks.some(
                    (item) =>
                      item.start_time < shiftStart ||
                      item.end_time > shiftEnd ||
                      item.end_time <= item.start_time,
                  )
                }
                onClick={() => setStep("review")}
              >
                {tx("Review")}
              </Button>
            </div>
          </div>
        )}

        {step === "review" && (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-xl border bg-muted/25 p-4 sm:grid-cols-2 [&>*]:min-w-0 [&_p]:break-words">
              <div>
                <span className="text-xs text-muted-foreground">{tx("Name")}</span>
                <p className="font-bold">{name}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">{tx("Email")}</span>
                <p className="font-bold">{email}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">{tx("Role")}</span>
                <p className="font-bold">{tx.label(kindLabel(kind))}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">{tx("Teams")}</span>
                <p className="font-bold">
                  {teams
                    .filter((team) => teamIds.includes(team.id))
                    .map((team) => team.name)
                    .join(", ") || tx("Company-wide")}
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">{tx("Start / annual leave")}</span>
                <p className="font-bold">
                  {startDate} · {displayedLeaveDays} {tx("days")}
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">{tx("Shift")}</span>
                <p className="font-bold">
                  {tx.time(formatTimeOfDay(shiftStart))}–{tx.time(formatTimeOfDay(shiftEnd))}
                </p>
              </div>
              {canManagePayroll && (
                <div>
                  <span className="text-xs text-muted-foreground">{tx("Salary")}</span>
                  <p className="font-bold">
                    {showSalary
                      ? `${salaryAmount} ${salaryCurrency} · ${tx.label(salaryType)}`
                      : `•••••• ${salaryCurrency}`}
                  </p>
                </div>
              )}
              <div>
                <span className="text-xs text-muted-foreground">{tx("Breaks")}</span>
                {!breaksReady && <BreakDefaultsStatus {...defaults} />}
                <p className="font-bold">
                  {breaks
                    .map(
                      (item) =>
                        `${item.name} ${formatTimeOfDay(item.start_time)}–${formatTimeOfDay(item.end_time)}`,
                    )
                    .join(", ")}
                </p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {existingPersonMessage ??
                tx(
                  "No account or invitation has been created yet. Confirm to save this profile and send the invitation.",
                )}
            </p>
            <div className="flex justify-between">
              <Button variant="ghost" onClick={() => setStep("work")}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                {tx("Back")}
              </Button>
              <Button
                disabled={!breaksReady || createMutation.isPending || Boolean(existingPerson)}
                onClick={() => createMutation.mutate()}
              >
                {createMutation.isPending ? tx("Creating...") : tx("Confirm & send invitation")}
              </Button>
            </div>
          </div>
        )}

        {step === "invited" && createdEmployee && (
          <div className="space-y-4">
            <div className="rounded-md border border-info/30 bg-info/10 p-4 text-sm">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-info" />
                <span className="font-medium">{createdEmployee.name}</span>
                <StatusBadge status="invited" />
              </div>
              <p className="mt-2 text-muted-foreground">
                {invitationEmailQueued
                  ? tx("We sent {0} a secure link to choose a password.", createdEmployee.email)
                  : tx(
                      "The account is ready, but the email to {0} was not queued. Try sending it again.",
                      createdEmployee.email,
                    )}
              </p>
              {createdInvitation && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    {tx("Link expires")} {tx.time(formatDateTime(createdInvitation.expiresAt))}.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={resendCreatedInvitationMutation.isPending}
                    onClick={() => resendCreatedInvitationMutation.mutate()}
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    {resendCreatedInvitationMutation.isPending
                      ? tx("Sending...")
                      : tx("Resend invitation")}
                  </Button>
                </div>
              )}
            </div>

            <div className="flex justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  navigate({
                    to: "/employees/$employeeId",
                    params: { employeeId: createdEmployee.id },
                  })
                }
              >
                {tx("Open full profile")}
              </Button>
              <Button onClick={close}>{tx("Done")}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TypeOption({
  active,
  onClick,
  icon: Icon,
  title,
  subtitle,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof UserCircle;
  title: string;
  subtitle: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-start gap-3 rounded-md border p-3 text-start transition-colors",
        active
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "border-border hover:bg-accent/50",
      )}
    >
      <Icon
        className={cn("mt-0.5 h-5 w-5 shrink-0", active ? "text-primary" : "text-muted-foreground")}
      />
      <div>
        <div className="text-sm font-medium">{title}</div>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
    </button>
  );
}

type AccessCard = {
  icon: LucideIcon;
  title: string;
  description: string;
  count: string;
};

function accessCardsForRole(role: EditableRole): AccessCard[] {
  if (role === "employee") {
    return [
      {
        icon: Activity,
        title: "My activity",
        description: "Their own timer, sessions, and activity only.",
        count: "Own data",
      },
      {
        icon: Clock3,
        title: "My timesheets",
        description: "Personal worked time and attendance history.",
        count: "Own data",
      },
      {
        icon: CalendarCheck,
        title: "My leave",
        description: "Their own leave balance and holiday requests.",
        count: "Own data",
      },
      {
        icon: ClipboardList,
        title: "My schedule",
        description: "Personal shift, breaks, and workday rules.",
        count: "Own data",
      },
    ];
  }
  if (role === "team_owner") {
    return [
      {
        icon: UsersRound,
        title: "Assigned teams",
        description: "Only teams selected for this lead.",
        count: "Team scope",
      },
      {
        icon: Users,
        title: "Team members",
        description: "People and activity inside assigned teams.",
        count: "Members",
      },
      {
        icon: Clock3,
        title: "Timesheets",
        description: "Team attendance and worked time.",
        count: "Team only",
      },
      {
        icon: CalendarCheck,
        title: "Leave requests",
        description: "Holiday requests from assigned team members.",
        count: "Team only",
      },
      {
        icon: BarChart3,
        title: "Team reports",
        description: "Reports and tasks for assigned teams.",
        count: "Scoped",
      },
    ];
  }
  if (role === "hr") {
    return [
      {
        icon: LayoutDashboard,
        title: "Company dashboard",
        description: "Full workforce visibility across the company.",
        count: "All teams",
      },
      {
        icon: UsersRound,
        title: "All employees",
        description: "Profiles, invitations, schedules, and status.",
        count: "Company-wide",
      },
      {
        icon: CalendarCheck,
        title: "Leave & holidays",
        description: "Review balances and holiday requests.",
        count: "All requests",
      },
      {
        icon: ClipboardList,
        title: "Schedules",
        description: "Workdays, breaks, shifts, and time requests.",
        count: "All staff",
      },
      {
        icon: Banknote,
        title: "Payroll",
        description: "Salary rules, overtime, and payroll previews.",
        count: "Full view",
      },
      {
        icon: BarChart3,
        title: "HR reports",
        description: "Company reports for people and attendance.",
        count: "Company-wide",
      },
    ];
  }
  return [
    {
      icon: LayoutDashboard,
      title: "Company dashboard",
      description: "Full visibility across people, teams, and work.",
      count: "All teams",
    },
    {
      icon: UsersRound,
      title: "All employees",
      description: "Manage people, profiles, roles, and access.",
      count: "Company-wide",
    },
    {
      icon: CalendarCheck,
      title: "Leave & schedules",
      description: "Holiday requests, shifts, breaks, and time reviews.",
      count: "All staff",
    },
    {
      icon: Banknote,
      title: "Payroll",
      description: "Salary, overtime, deductions, and payroll previews.",
      count: "Full view",
    },
    {
      icon: Settings,
      title: "Settings & audit",
      description: "Tracking settings, audit log, and system controls.",
      count: "Admin tools",
    },
    {
      icon: KeyRound,
      title: "Access management",
      description: "Passwords, roles, permissions, and account actions.",
      count: "Full control",
    },
  ];
}

function RoleAccessSummary({
  role,
  mode,
  permissionCount,
  showFull,
  onToggleFull,
}: {
  role: EditableRole;
  mode: PermissionMode;
  permissionCount: number;
  showFull: boolean;
  onToggleFull: () => void;
}) {
  const tx = useAdminText();
  const cards = accessCardsForRole(role);
  const isCompanyWide = role === "hr" || role === "general_admin";

  return (
    <div className="rounded-xl border bg-muted/15 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Label>{tx("What this role can access")}</Label>
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-extrabold text-primary">
              {tx.label(roleLabel(role))}
              {mode === "custom" ? " " + tx("· custom") : ""}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {role === "employee"
              ? tx("This role only sees their own account after saving.")
              : isCompanyWide
                ? tx("This role has company-wide visibility after saving.")
                : tx("This role only sees assigned teams after saving.")}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onToggleFull}>
          <Eye className="mr-1.5 h-3.5 w-3.5" />
          {showFull ? tx("Hide full permissions") : tx("View full permissions")}
        </Button>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <RoleAccessCard key={card.title} card={card} />
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {role === "employee"
          ? tx("Employee access uses the employee portal and desktop app, not the admin dashboard.")
          : tx("{0} permission signals included in this preset.", permissionCount)}
      </p>
    </div>
  );
}

function RoleAccessCard({ card }: { card: AccessCard }) {
  const tx = useAdminText();
  const Icon = card.icon;
  return (
    <div className="rounded-lg border bg-card/80 p-3">
      <div className="flex items-start gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#fce3ec] text-[#e5185d]">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-extrabold text-foreground">{tx.label(card.title)}</p>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
              {tx.label(card.count)}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {tx.label(card.description)}
          </p>
        </div>
      </div>
    </div>
  );
}

function PermissionChecklist({
  permissions,
  selected,
  disabled = false,
  onToggle,
}: {
  permissions: PermissionDefinition[];
  selected: string[];
  disabled?: boolean;
  onToggle: (key: string, checked: boolean) => void;
}) {
  const tx = useAdminText();
  const grouped = permissions.reduce<Record<string, PermissionDefinition[]>>((acc, permission) => {
    acc[permission.group] = [...(acc[permission.group] ?? []), permission];
    return acc;
  }, {});

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <Label>{tx("Custom permissions")}</Label>
          <p className="text-xs text-muted-foreground">
            {tx("Turn on only the actions this person should be able to use.")}
          </p>
        </div>
        <span className="text-[11px] font-bold text-muted-foreground">
          {selected.length} {tx("selected")}
        </span>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {Object.entries(grouped).map(([group, items]) => (
          <div key={group} className="rounded-lg border bg-muted/20 p-2.5">
            <p className="mb-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
              {group}
            </p>
            <div className="space-y-2">
              {items.map((permission) => (
                <label key={permission.key} className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={selected.includes(permission.key)}
                    disabled={disabled}
                    onCheckedChange={(checked) => onToggle(permission.key, checked === true)}
                  />
                  <span>
                    <span className="block font-semibold">{tx.label(permission.label)}</span>
                    <span className="line-clamp-2 block text-xs text-muted-foreground">
                      {tx.label(permission.description)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PermissionPreview({
  role,
  mode,
  permissions,
  selectedKeys,
}: {
  role: EditableRole;
  mode: PermissionMode;
  permissions: PermissionDefinition[];
  selectedKeys: string[];
}) {
  const tx = useAdminText();
  const selected = new Set(selectedKeys);
  const grouped = permissions.reduce<Record<string, PermissionDefinition[]>>((acc, permission) => {
    if (!selected.has(permission.key)) return acc;
    acc[permission.group] = [...(acc[permission.group] ?? []), permission];
    return acc;
  }, {});
  const groupEntries = Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b));
  const hasPayroll = selectedKeys.some((key) => key.startsWith("payroll."));

  return (
    <div className="rounded-xl border bg-muted/20 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Label>{tx("Full permission details")}</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            {tx("Current selection for")}{" "}
            <span className="font-bold text-foreground">
              {tx.label(roleLabel(role))}
              {mode === "custom" ? " " + tx("· custom") : ""}
            </span>
            {tx(". This is what this person can access after saving.")}
          </p>
        </div>
        {role === "team_owner" && !hasPayroll && (
          <span className="rounded-full bg-success/10 px-2.5 py-1 text-[11px] font-bold text-success">
            {tx("Payroll hidden")}
          </span>
        )}
      </div>

      {groupEntries.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">{tx("No permissions selected.")}</p>
      ) : (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {groupEntries.map(([group, items]) => (
            <div key={group} className="rounded-lg border bg-card p-3">
              <p className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
                {group}
              </p>
              <p className="mt-1 text-lg font-extrabold">{items.length}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {items.slice(0, 3).map((permission) => (
                  <span
                    key={permission.key}
                    className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                  >
                    {tx.label(permission.label)}
                  </span>
                ))}
                {items.length > 3 && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    +{items.length - 3}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TeamAccessSelector({
  teams,
  teamIds,
  onToggle,
}: {
  teams: { id: string; name: string }[];
  teamIds: string[];
  onToggle: (teamId: string, checked: boolean) => void;
}) {
  const tx = useAdminText();
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div>
        <Label>{tx("Teams")}</Label>
        <p className="text-xs text-muted-foreground">
          {tx("Choose where this person belongs or has management access.")}
        </p>
      </div>
      {teams.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tx("Create a team before adding this person.")}
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {teams.map((team) => (
            <label key={team.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={teamIds.includes(team.id)}
                onCheckedChange={(checked) => onToggle(team.id, checked === true)}
              />
              {team.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function adminJobTitle(user: User) {
  return user.jobTitle && user.jobTitle !== "Management" ? user.jobTitle : "";
}

function kindLabel(kind: PersonKind): string {
  if (kind === "employee") return "Employee";
  if (kind === "team_owner") return "Team leader";
  if (kind === "hr") return "HR";
  return "General admin";
}

function roleLabel(role: EditableRole): string {
  if (role === "employee") return "Employee";
  if (role === "team_owner") return "Team lead";
  if (role === "hr") return "HR";
  return "General admin";
}
