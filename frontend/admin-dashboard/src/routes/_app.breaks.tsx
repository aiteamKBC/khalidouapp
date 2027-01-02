import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  CalendarClock,
  CalendarDays,
  Clock3,
  Coffee,
  Eye,
  EyeOff,
  TriangleAlert,
  Pencil,
  PiggyBank,
  Plus,
  RotateCcw,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  listEmployeeBreakRules,
  updateEmployee,
  updateWorkProfile,
  type EmployeeBreakRules,
  type WorkProfile,
} from "@/api/employees";
import { listTeams } from "@/api/teams";
import {
  createScheduleOverride,
  deleteScheduleOverride,
  listScheduleOverrides,
  type ScheduleOverride,
  getFinancialPolicy,
  setFinancialPolicyEnabled,
} from "@/api/payroll";
import { useAuth } from "@/lib/auth";
import { describeBreakTiming } from "@/lib/break-rules";
import { useCompanyBreaks } from "@/features/breaks/queries/company-breaks";
import { BreakDefaultsStatus } from "@/features/breaks/components/BreakDefaultsStatus";
import { hasHrAuthority, permissions } from "@/lib/permissions";
import { formatDate, formatTimeOfDay } from "@/lib/format";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/admin/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";

export const Route = createFileRoute("/_app/breaks")({ component: BreaksPage });

type BreakRule = NonNullable<WorkProfile["breakRules"]>[number];
type BreakDraft = {
  name: string;
  startTime: string;
  endTime: string;
  paid: boolean;
};
type EditorIntent =
  { kind: "company" } | { kind: "employee"; employeeId: string } | { kind: "day" };

const DEFAULT_WORKING_DAYS = [0, 1, 2, 3, 5, 6];

function todayIso() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

function toDrafts(rules?: WorkProfile["breakRules"]): BreakDraft[] {
  return (rules ?? []).map((rule) => ({
    name: rule.name,
    startTime: rule.start_time?.slice(0, 5) ?? "",
    endTime: rule.end_time?.slice(0, 5) ?? "",
    paid: rule.paid,
  }));
}

function minutesBetween(start: string, end: string) {
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  return endHour * 60 + endMinute - startHour * 60 - startMinute;
}

function temporaryScheduleOverride(
  overrides: ScheduleOverride[],
  employeeId: string,
  date: string,
  teamIds: string[],
) {
  const relevant = overrides.filter((item) => item.effective_date === date);
  return (
    relevant.find((item) => item.employee_id === employeeId) ??
    relevant.find((item) => item.team_id && teamIds.includes(item.team_id)) ??
    relevant.find((item) => item.scope === "company")
  );
}

function formatMinutes(total: number) {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function BreaksPage() {
  const tx = useAdminText();
  const { user, scopedTeamIds, can } = useAuth();
  const queryClient = useQueryClient();
  const scope = scopedTeamIds();
  const canManage = can(permissions.breaksManage);
  const canManagePayroll = can(permissions.payrollManage);
  const canManagePeople = can(permissions.peopleManage);
  const canUseCompanyScope = user?.dataScope === "company";
  const [editor, setEditor] = useState<EditorIntent | null>(null);

  const rows = useQuery({
    queryKey: ["break-profiles", scope],
    queryFn: ({ signal }) => listEmployeeBreakRules(scope, signal),
  });
  const teams = useQuery({
    queryKey: ["teams", scope],
    queryFn: ({ signal }) => listTeams(scope, signal),
  });
  const overrides = useQuery({
    queryKey: ["schedule-overrides", "upcoming"],
    queryFn: ({ signal }) => listScheduleOverrides(true, signal),
    enabled: can(permissions.breaksView),
  });
  const cancelOverride = useMutation({
    mutationFn: deleteScheduleOverride,
    onSuccess: async () => {
      toast.success(tx("One-day schedule exception cancelled"));
      await queryClient.invalidateQueries({ queryKey: ["schedule-overrides"] });
    },
    onError: showError,
  });

  const people = rows.data ?? [];
  const scheduleOverrides = overrides.data ?? [];
  const paidEmployees = people.filter((person) =>
    person.breakRules?.some((rule) => rule.paid),
  ).length;

  const saved = async () => {
    setEditor(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["break-profiles"] }),
      queryClient.invalidateQueries({ queryKey: ["schedule-overrides"] }),
    ]);
  };

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Work Schedule & Attendance")}
        description={
          canManagePayroll
            ? tx(
                "Manage employee shifts, working days, breaks, overtime eligibility, and payroll inputs from one place.",
              )
            : tx("Manage shifts, working days, and breaks for employees in your assigned teams.")
        }
        actions={
          canManage ? (
            <>
              <Button variant="outline" onClick={() => setEditor({ kind: "day" })}>
                <CalendarDays /> {tx("One-day exception")}
              </Button>
              {canUseCompanyScope && (
                <Button onClick={() => setEditor({ kind: "company" })}>
                  <Users /> {tx("Set work schedule")}
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {hasHrAuthority(user) && <SavedBreakPolicyCard />}

      {!rows.isLoading && !rows.isError && people.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <SummaryCard
            icon={Users}
            label={tx("Employees in scope")}
            value={String(people.length)}
          />
          <SummaryCard
            icon={Coffee}
            label={tx("With paid breaks")}
            value={`${paidEmployees} of ${people.length}`}
          />
          <SummaryCard
            icon={CalendarDays}
            label={tx("One-day exceptions")}
            value={String(scheduleOverrides.length)}
          />
        </div>
      )}

      {canManage && scheduleOverrides.length > 0 && (
        <Card className="mb-4 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold">{tx("Scheduled one-day exceptions")}</h2>
              <p className="text-xs text-muted-foreground">
                {tx("Normal working hours and breaks return automatically afterward.")}
              </p>
            </div>
            <RotateCcw className="h-5 w-5 text-muted-foreground" />
          </div>
          <div className="grid gap-2 lg:grid-cols-2">
            {scheduleOverrides.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold">
                    {item.employee_name || item.team_name || tx("All employees")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.effective_date} ·{" "}
                    {item.shift_start && item.shift_end
                      ? `${tx.time(formatTimeOfDay(item.shift_start))}–${tx.time(formatTimeOfDay(item.shift_end))}`
                      : tx("{0} break(s)", item.break_rules?.length ?? 0)}{" "}
                    · {item.reason}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={cancelOverride.isPending && cancelOverride.variables === item.id}
                  onClick={() => cancelOverride.mutate(item.id)}
                >
                  {tx("Cancel")}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {rows.isLoading ? (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-40 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : rows.isError ? (
        <EmptyState
          icon={Coffee}
          title={tx("Schedules couldn't be loaded")}
          description={tx("Check the API connection and try again.")}
          action={<Button onClick={() => rows.refetch()}>{tx("Retry")}</Button>}
        />
      ) : people.length === 0 ? (
        <EmptyState
          icon={Coffee}
          title={tx("No employees in scope")}
          description={tx(
            "Work schedules will appear here once employees are assigned to your teams.",
          )}
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {people.map((person) => {
            const activeOverride = temporaryScheduleOverride(
              scheduleOverrides,
              person.employeeId,
              todayIso(),
              (teams.data ?? [])
                .filter((team) => team.employeeIds.includes(person.employeeId))
                .map((team) => team.id),
            );
            const rules = activeOverride?.break_rules ?? person.breakRules ?? [];
            const shiftStart = activeOverride?.shift_start ?? person.shiftStart;
            const shiftEnd = activeOverride?.shift_end ?? person.shiftEnd;
            const scheduledMinutes = minutesBetween(shiftStart, shiftEnd);
            const scheduleSource = activeOverride?.employee_id
              ? "Employee one-day exception"
              : activeOverride?.team_id
                ? "Team one-day exception"
                : activeOverride?.scope === "company"
                  ? "Company one-day exception"
                  : "Employee permanent profile";
            return (
              <Card key={person.employeeId} className="p-4">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                      <CalendarClock className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-extrabold">{person.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{person.email}</p>
                    </div>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditor({ kind: "employee", employeeId: person.employeeId })}
                    >
                      <Pencil /> {tx("Edit")}
                    </Button>
                  )}
                </div>
                {activeOverride && (
                  <div className="mb-3 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/25 dark:text-amber-200">
                    {tx("Temporary policy for today · normal policy returns tomorrow")}
                  </div>
                )}
                <div className="mb-3 grid grid-cols-[1fr_auto] items-center gap-3 rounded-xl border bg-primary/[0.035] px-3 py-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                      {tx("Scheduled shift")}
                    </p>
                    <p className="mt-0.5 font-mono text-lg font-extrabold tabular-nums">
                      {tx.time(formatTimeOfDay(shiftStart))}–{tx.time(formatTimeOfDay(shiftEnd))}
                    </p>
                    <p className="mt-1 text-[11px] font-semibold text-muted-foreground">
                      {tx("Source:")} {tx.label(scheduleSource)}
                    </p>
                  </div>
                  <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-extrabold text-primary">
                    {tx.time(formatMinutes(scheduledMinutes))}
                  </span>
                </div>
                <div className="space-y-2">
                  {rules.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {tx("No break rules configured.")}
                    </p>
                  ) : (
                    rules.map((rule, index) => (
                      <BreakRuleRow key={`${rule.name}-${index}`} rule={rule} />
                    ))
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <BreakEditorDialog
        intent={editor}
        people={people}
        teams={teams.data ?? []}
        canManagePayroll={canManagePayroll}
        canManagePeople={canManagePeople}
        canUseCompanyScope={canUseCompanyScope}
        onOpenChange={(open) => !open && setEditor(null)}
        onSaved={saved}
      />
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Coffee;
  label: string;
  value: string;
}) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-5 w-5" />
      </span>
      <div>
        <p className="text-xl font-extrabold">{value}</p>
        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      </div>
    </Card>
  );
}

function BreakRuleRow({ rule }: { rule: BreakRule }) {
  const tx = useAdminText();
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 px-3 py-2.5 text-sm">
      <div className="min-w-0">
        <p className="truncate font-bold">{rule.name}</p>
        <p className="text-xs text-muted-foreground">{describeBreakTiming(rule)}</p>
      </div>
      <span
        className={
          rule.paid
            ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-extrabold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
            : "rounded-full bg-muted px-2.5 py-1 text-xs font-extrabold text-muted-foreground"
        }
      >
        {rule.paid ? tx("Paid") : tx("Unpaid")}
      </span>
    </div>
  );
}

function BreakEditorDialog({
  intent,
  people,
  teams,
  canManagePayroll,
  canManagePeople,
  canUseCompanyScope,
  onOpenChange,
  onSaved,
}: {
  intent: EditorIntent | null;
  people: EmployeeBreakRules[];
  teams: Awaited<ReturnType<typeof listTeams>>;
  canManagePayroll: boolean;
  canManagePeople: boolean;
  canUseCompanyScope: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const tx = useAdminText();
  const [scope, setScope] = useState<"employee" | "employees" | "team" | "company">("company");
  // Both questions - who the change covers and whether it is the normal policy
  // or a single day - are answered inside the dialog, so a break edit can never
  // silently overwrite the people who have a custom one.
  const [isPermanent, setIsPermanent] = useState(true);
  const [employeeId, setEmployeeId] = useState("");
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [teamId, setTeamId] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayIso());
  const [shiftStart, setShiftStart] = useState("10:00");
  const [shiftEnd, setShiftEnd] = useState("18:00");
  const defaults = useCompanyBreaks(Boolean(intent) && intent?.kind !== "employee");
  const [draft, setDraft] = useState<BreakDraft[] | null>(null);
  const breaks = useMemo(() => draft ?? toDrafts(defaults.rules), [draft, defaults.rules]);
  const awaitingDefaults = draft === null && !defaults.rules;
  function setBreaks(edit: (rows: BreakDraft[]) => BreakDraft[]) {
    setDraft((prev) => edit(prev ?? breaks));
  }
  const [updateShift, setUpdateShift] = useState(true);
  const [updateBreaks, setUpdateBreaks] = useState(true);
  const [reason, setReason] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [timezone, setTimezone] = useState("Africa/Cairo");
  const [workingDays, setWorkingDays] = useState<number[]>(DEFAULT_WORKING_DAYS);
  const [lateGraceMinutes, setLateGraceMinutes] = useState(15);
  const [overtimeEnabled, setOvertimeEnabled] = useState(false);
  const [overtimeMultiplier, setOvertimeMultiplier] = useState(1.5);
  const [salaryAmount, setSalaryAmount] = useState(0);
  const [salaryCurrency, setSalaryCurrency] = useState("EGP");
  const [salaryType, setSalaryType] = useState<"monthly" | "hourly">("monthly");
  const [showSalary, setShowSalary] = useState(false);

  const selectedEmployee = people.find((person) => person.employeeId === employeeId);
  const permanent = intent?.kind === "employee" ? true : isPermanent;
  // The employee card edits that one profile directly; the other entry points
  // let the admin choose the target here.
  const choosesTarget = Boolean(intent) && intent?.kind !== "employee";
  const scopeLabel =
    scope === "company"
      ? tx("everyone")
      : scope === "team"
        ? tx("one team")
        : scope === "employees"
          ? tx("{0} employee(s)", employeeIds.length)
          : selectedEmployee?.name || tx("one employee");
  const heading =
    intent?.kind === "employee"
      ? tx("Edit {0} schedule", selectedEmployee?.name || tx("employee"))
      : permanent
        ? tx("Set schedule for {0}", scopeLabel)
        : tx("One-day exception for {0}", scopeLabel);

  useEffect(() => {
    if (!intent) return;
    const nextScope =
      intent.kind === "employee"
        ? "employee"
        : canUseCompanyScope
          ? "company"
          : // Without company-wide scope the admin picks targets they can reach,
            // and a team is only a valid target for a one-day exception.
            intent.kind === "day"
            ? "team"
            : "employees";
    const nextEmployeeId = intent.kind === "employee" ? intent.employeeId : "";
    const source = people.find((person) => person.employeeId === nextEmployeeId) ?? people[0];
    setScope(nextScope);
    setIsPermanent(intent.kind !== "day");
    setEmployeeId(nextEmployeeId);
    setEmployeeIds([]);
    setTeamId("");
    setEffectiveDate(todayIso());
    setShiftStart(source?.shiftStart ?? "10:00");
    setShiftEnd(source?.shiftEnd ?? "18:00");
    setDraft(intent.kind === "employee" ? toDrafts(source?.breakRules) : null);
    setUpdateShift(true);
    setUpdateBreaks(true);
    setEmployeeName(source?.name ?? "");
    setJobTitle(source?.jobTitle ?? "");
    setTimezone(source?.timezone ?? "Africa/Cairo");
    setWorkingDays(source?.workingDays ?? DEFAULT_WORKING_DAYS);
    setLateGraceMinutes(source?.lateGraceMinutes ?? 15);
    setOvertimeEnabled(source?.overtimeEnabled ?? false);
    setOvertimeMultiplier(source?.overtimeRateMultiplier ?? 1.5);
    setSalaryAmount(source?.salaryAmount ?? 0);
    setSalaryCurrency(source?.salaryCurrency ?? "EGP");
    setSalaryType(source?.salaryType ?? "monthly");
    setShowSalary(false);
    setReason(
      intent.kind === "company"
        ? "Company work schedule update"
        : intent.kind === "employee"
          ? "Employee work schedule update"
          : "One-day work schedule exception",
    );
  }, [canUseCompanyScope, intent, people]);

  const rules = useMemo(
    () =>
      breaks.map((item) => ({
        name: item.name.trim(),
        anchor: "fixed" as const,
        start_time: item.startTime,
        end_time: item.endTime,
        minutes: minutesBetween(item.startTime, item.endTime),
        paid: item.paid,
      })),
    [breaks],
  );
  const breakProblems = useMemo(() => {
    const problems: Array<{ key: string; message: string; indexes: number[] }> = [];

    rules.forEach((rule, index) => {
      const label = rule.name || `Break ${index + 1}`;
      if (!rule.name) {
        problems.push({
          key: `name-${index}`,
          message: tx("Enter a name for break {0}.", index + 1),
          indexes: [index],
        });
      }
      if (
        !rule.start_time ||
        !rule.end_time ||
        !Number.isFinite(rule.minutes) ||
        rule.minutes <= 0
      ) {
        problems.push({
          key: `duration-${index}`,
          message: tx("{0} must end after it starts.", label),
          indexes: [index],
        });
      }
      if (
        shiftStart &&
        shiftEnd &&
        rule.start_time &&
        rule.end_time &&
        (rule.start_time < shiftStart || rule.end_time > shiftEnd)
      ) {
        problems.push({
          key: `outside-${index}`,
          message: tx(
            "{0} must stay inside the {1}–{2} shift.",
            label,
            formatTimeOfDay(shiftStart),
            formatTimeOfDay(shiftEnd),
          ),
          indexes: [index],
        });
      }
    });

    const sortedRules = rules
      .map((rule, index) => ({ ...rule, index }))
      .filter((rule) => rule.start_time)
      .sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""));
    for (let index = 1; index < sortedRules.length; index += 1) {
      const previous = sortedRules[index - 1];
      const current = sortedRules[index];
      if (
        previous.start_time &&
        previous.end_time &&
        current.start_time &&
        current.end_time &&
        previous.end_time > current.start_time
      ) {
        problems.push({
          key: `overlap-${previous.index}-${current.index}`,
          message: tx(
            "{0} overlaps with {1}. Give each break a separate time.",
            previous.name || `Break ${previous.index + 1}`,
            current.name || `break ${current.index + 1}`,
          ),
          indexes: [previous.index, current.index],
        });
      }
    }

    return problems;
  }, [tx, rules, shiftEnd, shiftStart]);
  const invalidBreakIndexes = new Set(
    updateBreaks ? breakProblems.flatMap((problem) => problem.indexes) : [],
  );
  const validationMessages = [
    ...(!updateShift && !updateBreaks
      ? [tx("Choose working hours, break schedule, or both.")]
      : []),
    ...(updateShift && (!shiftStart || !shiftEnd || minutesBetween(shiftStart, shiftEnd) <= 0)
      ? [tx("Shift end must be later than shift start.")]
      : []),
    ...(updateBreaks && !awaitingDefaults && rules.length === 0
      ? [tx("Add at least one break.")]
      : []),
    ...(updateBreaks ? breakProblems.map((problem) => problem.message) : []),
    ...(!reason.trim() ? [tx("Enter a reason for this schedule change.")] : []),
    ...(scope === "employee" && !employeeId ? [tx("Select an employee.")] : []),
    ...(scope === "employees" && employeeIds.length === 0
      ? [tx("Select at least one employee.")]
      : []),
    ...(scope === "team" && !teamId ? [tx("Select a team.")] : []),
    ...(!permanent && !effectiveDate ? [tx("Select the effective date.")] : []),
  ];
  const invalid = validationMessages.length > 0 || (updateBreaks && awaitingDefaults);
  const overrideType = updateShift ? (updateBreaks ? "both" : "shift") : "breaks";

  const save = useMutation({
    mutationFn: async () => {
      if (permanent && intent?.kind === "employee") {
        if (updateShift && canManagePeople) {
          await updateEmployee(employeeId, {
            name: employeeName.trim(),
            jobTitle: jobTitle.trim(),
            timezone,
          });
        }
        await updateWorkProfile(employeeId, {
          ...(updateShift
            ? {
                shiftStart,
                shiftEnd,
                requiredDailyMinutes: minutesBetween(shiftStart, shiftEnd),
                workingDays,
                weeklyOffDays: [0, 1, 2, 3, 4, 5, 6].filter((day) => !workingDays.includes(day)),
                lateGraceMinutes,
                ...(canManagePayroll
                  ? {
                      overtimeEnabled,
                      overtimeBasis: "outside_shift" as const,
                      overtimeRateMultiplier: overtimeMultiplier,
                      salaryAmount,
                      salaryCurrency: salaryCurrency as WorkProfile["salaryCurrency"],
                      salaryType,
                    }
                  : {}),
              }
            : {}),
          ...(updateBreaks ? { breakRules: rules } : {}),
        });
        return { affected_employees: 1 };
      }
      return createScheduleOverride({
        scope,
        employee_id: scope === "employee" ? employeeId : undefined,
        employee_ids: scope === "employees" ? employeeIds : undefined,
        team_id: scope === "team" ? teamId : undefined,
        override_type: overrideType,
        permanent,
        effective_date: permanent ? undefined : effectiveDate,
        shift_start: updateShift ? shiftStart : undefined,
        shift_end: updateShift ? shiftEnd : undefined,
        break_rules: updateBreaks ? rules : undefined,
        reason: reason.trim(),
      });
    },
    onSuccess: (data) => {
      toast.success(
        permanent
          ? tx("Work schedule updated for {0} employee(s)", data.affected_employees)
          : tx("One-day change scheduled for {0} employee(s)", data.affected_employees),
      );
      onSaved();
    },
    onError: showError,
  });

  const chooseEmployee = (value: string) => {
    setEmployeeId(value);
    const employee = people.find((person) => person.employeeId === value);
    if (employee) {
      setShiftStart(employee.shiftStart);
      setShiftEnd(employee.shiftEnd);
      setDraft(toDrafts(employee.breakRules));
      setEmployeeName(employee.name);
      setJobTitle(employee.jobTitle ?? "");
      setTimezone(employee.timezone);
      setWorkingDays(employee.workingDays);
      setLateGraceMinutes(employee.lateGraceMinutes);
      setOvertimeEnabled(employee.overtimeEnabled ?? false);
      setOvertimeMultiplier(employee.overtimeRateMultiplier ?? 1.5);
      setSalaryAmount(employee.salaryAmount ?? 0);
      setSalaryCurrency(employee.salaryCurrency ?? "EGP");
      setSalaryType(employee.salaryType ?? "monthly");
    }
  };

  return (
    <Dialog open={Boolean(intent)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>
            {permanent
              ? tx("This becomes the normal policy until you change it again.")
              : tx(
                  "This applies only on the selected date. The normal policy returns automatically afterward.",
                )}
          </DialogDescription>
        </DialogHeader>

        {choosesTarget && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx("Apply to")}>
              <Select
                value={scope}
                onValueChange={(value) => {
                  const nextScope = value as typeof scope;
                  setScope(nextScope);
                  setDraft(
                    nextScope === "employee" && selectedEmployee
                      ? toDrafts(selectedEmployee.breakRules)
                      : null,
                  );
                  if (nextScope === "company") {
                    setEmployeeId("");
                    setEmployeeIds([]);
                    setShiftStart(people[0]?.shiftStart ?? "10:00");
                    setShiftEnd(people[0]?.shiftEnd ?? "18:00");
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {canUseCompanyScope && (
                    <SelectItem value="company">{tx("All employees")}</SelectItem>
                  )}
                  <SelectItem value="employees">{tx("Selected employees")}</SelectItem>
                  {/* A permanent team policy is not supported by the server. */}
                  {!permanent && <SelectItem value="team">{tx("One team")}</SelectItem>}
                  <SelectItem value="employee">{tx("One employee")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={tx("Applies")}>
              <Select
                value={permanent ? "always" : "day"}
                onValueChange={(value) => {
                  const nextPermanent = value === "always";
                  setIsPermanent(nextPermanent);
                  // Team scope only exists for one-day exceptions.
                  if (nextPermanent && scope === "team") {
                    setScope(canUseCompanyScope ? "company" : "employees");
                    setTeamId("");
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="always">{tx("Every day, from now on")}</SelectItem>
                  <SelectItem value="day">{tx("One day only")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {!permanent && (
              <Field label={tx("Date")}>
                <DateInput
                  min={todayIso()}
                  value={effectiveDate}
                  onChange={(event) => setEffectiveDate(event.target.value)}
                />
              </Field>
            )}
            {scope === "employee" && (
              <div className="sm:col-span-2">
                <Field label={tx("Employee")}>
                  <Select value={employeeId} onValueChange={chooseEmployee}>
                    <SelectTrigger>
                      <SelectValue placeholder={tx("Choose employee")} />
                    </SelectTrigger>
                    <SelectContent>
                      {people.map((person) => (
                        <SelectItem key={person.employeeId} value={person.employeeId}>
                          {person.name} · {person.email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            )}
            {scope === "employees" && (
              <div className="space-y-2 sm:col-span-2">
                <Label>{tx("Employees")}</Label>
                <div className="grid max-h-48 gap-2 overflow-y-auto rounded-xl border p-3 sm:grid-cols-2">
                  {people.map((person) => (
                    <label
                      key={person.employeeId}
                      className="flex items-center gap-2 rounded-lg p-2 hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={employeeIds.includes(person.employeeId)}
                        onCheckedChange={(checked) =>
                          setEmployeeIds((current) =>
                            checked === true
                              ? [...new Set([...current, person.employeeId])]
                              : current.filter((id) => id !== person.employeeId),
                          )
                        }
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{person.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {person.email}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {employeeIds.length} {tx("selected")}
                </p>
              </div>
            )}
            {scope === "team" && (
              <div className="sm:col-span-2">
                <Field label={tx("Team")}>
                  <Select value={teamId} onValueChange={setTeamId}>
                    <SelectTrigger>
                      <SelectValue placeholder={tx("Choose team")} />
                    </SelectTrigger>
                    <SelectContent>
                      {teams.map((team) => (
                        <SelectItem key={team.id} value={team.id}>
                          {team.name} · {team.employeeIds.length} {tx("employees")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            )}
          </div>
        )}

        <div className="space-y-3 rounded-2xl border bg-muted/10 p-4">
          <div>
            <Label className="text-sm font-extrabold">{tx("Choose what to update")}</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              {tx(
                "Only selected sections will be saved. Unselected sections keep each employee's current settings.",
              )}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                updateShift ? "border-primary/40 bg-primary/5" : "bg-card hover:border-primary/30"
              }`}
            >
              <Checkbox
                className="mt-0.5"
                checked={updateShift}
                onCheckedChange={(checked) => setUpdateShift(checked === true)}
              />
              <span>
                <span className="block text-sm font-bold">{tx("Working hours")}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {tx("Shift times and related work settings.")}
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                updateBreaks ? "border-primary/40 bg-primary/5" : "bg-card hover:border-primary/30"
              }`}
            >
              <Checkbox
                className="mt-0.5"
                checked={updateBreaks}
                onCheckedChange={(checked) => setUpdateBreaks(checked === true)}
              />
              <span>
                <span className="block text-sm font-bold">{tx("Break schedule")}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {tx("Break names, times, and paid status.")}
                </span>
              </span>
            </label>
          </div>
        </div>

        {permanent && intent?.kind === "employee" && updateShift && (
          <div className="grid gap-3 rounded-2xl border bg-muted/10 p-4 sm:grid-cols-2">
            {canManagePeople && (
              <>
                <Field label={tx("Employee name")}>
                  <Input
                    value={employeeName}
                    onChange={(event) => setEmployeeName(event.target.value)}
                  />
                </Field>
                <Field label={tx("Job title")}>
                  <Input value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} />
                </Field>
                <Field label={tx("Timezone")}>
                  <Input value={timezone} onChange={(event) => setTimezone(event.target.value)} />
                </Field>
              </>
            )}
            <Field label={tx("Late grace (minutes)")}>
              <Input
                type="number"
                min="0"
                value={lateGraceMinutes}
                onChange={(event) => setLateGraceMinutes(Number(event.target.value))}
              />
            </Field>
            <div className="space-y-2 sm:col-span-2">
              <Label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                {tx("Working days")}
              </Label>
              <div className="flex flex-wrap gap-2">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, day) => (
                  <Button
                    key={label}
                    type="button"
                    size="sm"
                    variant={workingDays.includes(day) ? "default" : "outline"}
                    onClick={() =>
                      setWorkingDays((current) =>
                        current.includes(day)
                          ? current.filter((item) => item !== day)
                          : [...current, day].sort(),
                      )
                    }
                  >
                    {tx.label(label)}
                  </Button>
                ))}
              </div>
            </div>
            {canManagePayroll && (
              <>
                <Field label={tx("Salary type")}>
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
                </Field>
                <Field label={salaryType === "monthly" ? tx("Monthly salary") : tx("Hourly rate")}>
                  <div className="flex gap-2">
                    <Input
                      type={showSalary ? "number" : "password"}
                      min="0"
                      step="0.01"
                      value={salaryAmount}
                      onFocus={(event) => {
                        if (Number(event.currentTarget.value) === 0) {
                          const input = event.currentTarget;
                          requestAnimationFrame(() => input.select());
                        }
                      }}
                      onChange={(event) => setSalaryAmount(Number(event.target.value))}
                      aria-label={showSalary ? tx("Salary amount") : tx("Salary amount hidden")}
                    />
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
                </Field>
                <Field label={tx("Currency")}>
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
                </Field>
                <Field label={tx("Hourly rate preview")}>
                  <Input
                    readOnly
                    value={
                      showSalary
                        ? salaryType === "hourly"
                          ? salaryAmount.toFixed(2)
                          : (
                              salaryAmount /
                              Math.max(1, (minutesBetween(shiftStart, shiftEnd) / 60) * 30)
                            ).toFixed(2)
                        : "••••••"
                    }
                  />
                </Field>
                <label className="flex items-center gap-3 rounded-xl border bg-card p-3 sm:col-span-2">
                  <Switch checked={overtimeEnabled} onCheckedChange={setOvertimeEnabled} />
                  <span className="flex-1">
                    <span className="block text-sm font-bold">{tx("Overtime eligible")}</span>
                    <span className="text-xs text-muted-foreground">
                      {tx("Extra time is always recorded; payment still requires approval.")}
                    </span>
                  </span>
                  <Input
                    className="w-24"
                    type="number"
                    min="1"
                    step="0.25"
                    disabled={!overtimeEnabled}
                    value={overtimeMultiplier}
                    onChange={(event) => setOvertimeMultiplier(Number(event.target.value))}
                  />
                </label>
              </>
            )}
          </div>
        )}

        <div
          aria-disabled={!updateShift}
          className={`rounded-2xl border bg-muted/10 p-4 transition ${
            updateShift ? "" : "opacity-55"
          }`}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <Label className="text-sm font-extrabold">{tx("Working hours")}</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {tx(
                  "These hours drive lateness, eligible idle time, daily targets, payroll, and overtime.",
                )}
              </p>
            </div>
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-extrabold text-primary">
              {minutesBetween(shiftStart, shiftEnd) > 0
                ? tx.time(formatMinutes(minutesBetween(shiftStart, shiftEnd)))
                : tx("Invalid shift")}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tx("Shift starts")}>
              <Input
                type="time"
                disabled={!updateShift}
                value={shiftStart}
                onChange={(event) => setShiftStart(event.target.value)}
              />
            </Field>
            <Field label={tx("Shift ends")}>
              <Input
                type="time"
                disabled={!updateShift}
                value={shiftEnd}
                onChange={(event) => setShiftEnd(event.target.value)}
              />
            </Field>
          </div>
        </div>

        <div
          aria-disabled={!updateBreaks}
          className={`space-y-3 rounded-2xl border bg-muted/10 p-4 transition ${
            updateBreaks ? "" : "opacity-55"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label className="text-sm font-extrabold">{tx("Break schedule")}</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {tx("Every break must stay inside the employee's scheduled shift.")}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!updateBreaks || awaitingDefaults}
              onClick={() =>
                setBreaks((current) => [
                  ...current,
                  {
                    name: "New break",
                    startTime: "",
                    endTime: "",
                    paid: true,
                  },
                ])
              }
            >
              <Plus /> {tx("Add break")}
            </Button>
          </div>

          {updateBreaks && awaitingDefaults && <BreakDefaultsStatus {...defaults} />}
          {breaks.map((item, index) => (
            <div
              key={index}
              className={`grid items-end gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(130px,1fr)_110px_110px_92px_auto] ${
                invalidBreakIndexes.has(index) ? "border-destructive/60 bg-destructive/5" : ""
              }`}
            >
              <Field label={tx("Name")}>
                <Input
                  disabled={!updateBreaks}
                  value={item.name}
                  onChange={(event) =>
                    setBreaks((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, name: event.target.value } : row,
                      ),
                    )
                  }
                />
              </Field>
              <Field label={tx("Starts")}>
                <Input
                  type="time"
                  disabled={!updateBreaks}
                  value={item.startTime}
                  onChange={(event) =>
                    setBreaks((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, startTime: event.target.value } : row,
                      ),
                    )
                  }
                />
              </Field>
              <Field label={tx("Ends")}>
                <Input
                  type="time"
                  disabled={!updateBreaks}
                  value={item.endTime}
                  onChange={(event) =>
                    setBreaks((current) =>
                      current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, endTime: event.target.value } : row,
                      ),
                    )
                  }
                />
              </Field>
              <div className="pb-2">
                <Label className="mb-2 block text-xs">{tx("Paid")}</Label>
                <div className="flex items-center gap-2">
                  <Switch
                    disabled={!updateBreaks}
                    checked={item.paid}
                    onCheckedChange={(paid) =>
                      setBreaks((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, paid } : row,
                        ),
                      )
                    }
                  />
                  <span className="text-xs font-bold">{item.paid ? tx("Yes") : tx("No")}</span>
                </div>
              </div>
              <Button
                size="icon"
                variant="ghost"
                disabled={!updateBreaks}
                aria-label={tx("Remove {0}", item.name)}
                onClick={() => setBreaks((current) => current.filter((_, i) => i !== index))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>

        <Field label={tx("Reason")}>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={tx("Why is this policy changing?")}
          />
        </Field>

        <div className="flex items-start gap-2 rounded-xl border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
          <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
          {tx(
            "Paid breaks remain inside the scheduled shift. A one-day exception automatically returns to the employee's normal schedule on the next day.",
          )}
        </div>

        {validationMessages.length > 0 && (
          <div
            id="schedule-policy-validation"
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-bold">{tx("Fix this before saving:")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {validationMessages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button
            loading={save.isPending}
            disabled={save.isPending || invalid}
            aria-describedby={invalid ? "schedule-policy-validation" : undefined}
            onClick={() => save.mutate()}
          >
            {save.isPending ? tx("Saving…") : permanent ? tx("Save policy") : tx("Schedule change")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

/**
 * HR / General Admin / Super Admin switch for saved breaks. On applies from
 * today, off from tomorrow; days inside an earlier on-period keep their pay.
 */
function SavedBreakPolicyCard() {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const policy = useQuery({
    queryKey: ["financial-policy"],
    queryFn: ({ signal }) => getFinancialPolicy(signal),
  });
  const toggle = useMutation({
    mutationFn: setFinancialPolicyEnabled,
    onSuccess: (data) => {
      queryClient.setQueryData(["financial-policy"], data);
      toast.success(
        data.enabled
          ? tx("Saved breaks are on from today")
          : tx("Saved breaks are off from tomorrow. Today keeps what was already saved."),
      );
    },
    onError: showError,
  });
  const enabled = policy.data?.enabled ?? false;
  const lastEnded = policy.data?.periods.find((period) => period.ends_on)?.ends_on;

  return (
    <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <PiggyBank className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="font-extrabold">{tx("Saved breaks")}</p>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Minutes worked during a scheduled break are saved and automatically cover idle time later that day. Paid breaks and the 15-minute paid late allowance follow the same switch.",
            )}
          </p>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">
            {policy.isLoading
              ? tx("Loading…")
              : enabled
                ? tx("On since {0}", tx.time(formatDate(policy.data?.active_since ?? undefined)))
                : lastEnded
                  ? tx("Off. Last day covered: {0}", tx.time(formatDate(lastEnded)))
                  : tx("Off")}
          </p>
        </div>
      </div>
      <label className="flex shrink-0 items-center gap-2 text-sm font-bold">
        <Switch
          checked={enabled}
          disabled={policy.isLoading || policy.isError || toggle.isPending}
          onCheckedChange={(next) => toggle.mutate(next)}
          aria-label={tx("Saved breaks")}
        />
        {enabled ? tx("On") : tx("Off")}
      </label>
    </Card>
  );
}

function showError(error: unknown) {
  toast.error(error instanceof Error ? error.message : "Something went wrong");
}
