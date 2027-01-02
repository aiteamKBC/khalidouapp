import { useAdminText } from "@/i18n/admin-text";
import { AdminPagination } from "@/components/admin/pagination";
import { useAdminPagination } from "@/components/admin/useAdminPagination";
import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Button } from "@/components/admin/button";
import { StatusBadge } from "@/components/admin/status-badge";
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
import {
  dismissSignInAttempt,
  listDevices,
  listSignInAttempts,
  reactivateDevice,
  reassignDevice,
  revokeDevice,
} from "@/api/devices";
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
import { listEmployees } from "@/api/employees";
import { useAuth } from "@/lib/auth";
import { permissions } from "@/lib/permissions";
import { formatRelative, formatDate } from "@/lib/format";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  GraduationCap,
  Laptop,
  MoreHorizontal,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from "lucide-react";
import { MetricTile } from "@/components/admin/MetricTile";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import { findOtherOnlineDeviceForEmployee } from "@/lib/device-presence";
import {
  canMarkExamDevice,
  EXAM_DEVICE_TEXT,
  parseDevicesSearch,
  type DevicesSearch,
} from "@/lib/exam-device";
import {
  daysSinceSeen,
  deviceCounts,
  isStale,
  canReceiveDevice,
  SHOW_TEXT,
  STALE_DAYS,
  visibleDevices,
  type DevicesShow,
} from "@/lib/devices-view";
import type { Device } from "@/types";
import { ExamDeviceNote } from "@/components/admin/ExamDeviceNote";
import { MarkExamDeviceDialog } from "@/components/admin/MarkExamDeviceDialog";

// Spec 022: `employee` and `exam=unchosen` filter the list; both live in the URL.
export const Route = createFileRoute("/_app/devices")({
  validateSearch: (search: Record<string, unknown>): DevicesSearch => parseDevicesSearch(search),
  component: DevicesPage,
});

const ALL_DEVICES = "all";

function DevicesPage() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return pathname !== "/devices" ? <Outlet /> : <DevicesList />;
}

function DevicesList() {
  const tx = useAdminText();
  const { scopedTeamIds, can, user } = useAuth();
  const canManageDevices = can(permissions.devicesManage);
  const scope = scopedTeamIds();
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setSearch = (next: DevicesSearch) => void navigate({ search: next, replace: true });
  const show: DevicesShow | undefined = search.exam ?? search.show;
  const setShow = (value: DevicesShow | undefined) =>
    setSearch({
      ...search,
      exam: value === "unchosen" ? "unchosen" : undefined,
      show: value && value !== "unchosen" ? value : undefined,
    });
  const filtered = Boolean(search.employee || show || search.q);
  // One list for the whole page: the counts, the filters and the search all read
  // it, so the headline numbers never change with the filter. Shares its cache
  // with the device detail page.
  const devs = useQuery({
    queryKey: ["devices", scope],
    queryFn: ({ signal }) => listDevices(scope, signal),
  });
  const emps = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
  });
  const attempts = useQuery({
    queryKey: ["device-sign-in-attempts"],
    queryFn: ({ signal }) => listSignInAttempts(signal),
    enabled: canManageDevices,
  });
  // The computer being reassigned, and who it goes to. Opened from a sign-in
  // attempt, the person who tried is fixed (`employeeName` set): the dialog only
  // confirms, with no picker. Opened from the device menu, HR picks the person.
  const [reassign, setReassign] = useState<{
    deviceId: string;
    deviceName: string;
    ownerId: string;
    employeeId: string;
    employeeName?: string;
  } | null>(null);
  const reassignMutation = useMutation({
    mutationFn: ({ deviceId, employeeId }: { deviceId: string; employeeId: string }) =>
      reassignDevice(deviceId, employeeId),
    onSuccess: async () => {
      toast.success(tx("Device reassigned. The new employee can sign in on it now."));
      setReassign(null);
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
      await queryClient.invalidateQueries({ queryKey: ["device-sign-in-attempts"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to reassign device")),
  });
  const dismissMutation = useMutation({
    mutationFn: (id: string) => dismissSignInAttempt(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["device-sign-in-attempts"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to dismiss the attempt")),
  });
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [reactivateId, setReactivateId] = useState<string | null>(null);
  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeDevice(id),
    onSuccess: async () => {
      toast.success(tx("Device revoked"));
      setRevokeId(null);
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to revoke device")),
  });
  const reactivateMutation = useMutation({
    mutationFn: (id: string) => reactivateDevice(id),
    onSuccess: async () => {
      toast.success(tx("Device reactivated. The employee can sign in again."));
      setReactivateId(null);
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to reactivate device")),
  });

  // Spec 022: the computer whose "Mark as exam device" dialog is open.
  const [markTarget, setMarkTarget] = useState<Device | null>(null);
  const filterEmployeeName = search.employee
    ? ((emps.data ?? []).find((employee) => employee.id === search.employee)?.name ??
      "the chosen employee")
    : null;

  const now = Date.now();
  const employeeNames = new Map((emps.data ?? []).map((employee) => [employee.id, employee.name]));
  const employeeName = (id: string) => employeeNames.get(id);
  const counts = deviceCounts(devs.data ?? [], now);
  const rows = visibleDevices(devs.data ?? [], {
    show,
    employee: search.employee,
    query: search.q,
    employeeName,
    now,
  });
  const devicePage = useAdminPagination(rows, JSON.stringify([show, search.employee, search.q]));
  const showText = SHOW_TEXT[show ?? "all"];
  // The search box edits a local copy; the URL follows it so the view can be shared.
  const [query, setQuery] = useState(search.q ?? "");

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Devices")}
        description={tx("Managed devices reporting to Khaliduo.")}
      />

      <div className="admin-metrics mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          icon={Laptop}
          value={counts.total}
          label={tx("Registered devices")}
          hint={tx(
            "{0} online, {1} offline, {2} revoked",
            counts.online,
            counts.offline,
            counts.revoked,
          )}
          tone="blue"
          onClick={() => {
            setQuery("");
            setSearch({});
          }}
        />
        <MetricTile
          icon={GraduationCap}
          value={counts.peopleNeedingExamDevice}
          label={tx("People needing an exam device")}
          hint={
            counts.peopleNeedingExamDevice
              ? tx("Two or more computers, none chosen")
              : tx("Everyone with a computer has one")
          }
          tone={counts.peopleNeedingExamDevice ? "amber" : "green"}
          onClick={() => setShow("unchosen")}
        />
        <MetricTile
          icon={WifiOff}
          value={counts.stale}
          label={tx("Not seen for {0}+ days", STALE_DAYS)}
          hint={tx("Active computers that stopped reporting")}
          tone={counts.stale ? "amber" : "green"}
          onClick={() => setShow("stale")}
        />
        <MetricTile
          icon={ArrowDownToLine}
          value={counts.outdated}
          label={tx("Outdated tracker")}
          hint={tx("Active computers on an older release")}
          tone={counts.outdated ? "amber" : "green"}
          onClick={() => setShow("outdated")}
        />
      </div>

      {canManageDevices && (attempts.data ?? []).length > 0 && (
        <Card className="mb-4 p-4">
          <div className="mb-3 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-warning-foreground" />
            <h2 className="text-sm font-extrabold">
              {tx("Sign-in attempts on another employee's computer")}
            </h2>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            {tx(
              "Khaliduo refused these sign-ins. Reassign the computer if it now belongs to the person who tried, or dismiss the attempt.",
            )}
          </p>
          <div className="space-y-2">
            {(attempts.data ?? []).map((attempt) => (
              <div
                key={attempt.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3"
              >
                <div className="min-w-0 flex-1 text-sm">
                  <div>
                    <span className="font-bold">{attempt.employeeName ?? tx("An employee")}</span>{" "}
                    {tx("tried to sign in on")}{" "}
                    <span className="font-bold">
                      {attempt.ownerEmployeeName ?? tx("another employee")}
                    </span>
                    {tx("'s computer")} <span className="font-bold">{attempt.deviceName}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {attempt.attemptCount === 1
                      ? tx("Once")
                      : tx("{0} times", attempt.attemptCount)}{" "}
                    {tx("· last")} {tx.time(formatRelative(attempt.lastAttemptedAt))}
                    {attempt.ipAddress ? " " + tx("· IP {0}", attempt.ipAddress) : ""}
                    {attempt.windowsUsername
                      ? " " + tx("· Windows user {0}", attempt.windowsUsername)
                      : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={() =>
                    setReassign({
                      deviceId: attempt.deviceId,
                      deviceName: attempt.deviceName,
                      ownerId: attempt.currentOwnerEmployeeId,
                      employeeId: attempt.employeeId,
                      employeeName: attempt.employeeName ?? "this employee",
                    })
                  }
                >
                  {tx("Reassign to")} {attempt.employeeName ?? tx("this employee")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={dismissMutation.isPending}
                  onClick={() => dismissMutation.mutate(attempt.id)}
                >
                  {tx("Dismiss")}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <label htmlFor="devices-search" className="text-xs font-semibold text-muted-foreground">
            {tx("Search")}
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="devices-search"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSearch({ ...search, q: event.target.value.trim() || undefined });
              }}
              placeholder={tx("Computer, employee, IP or MAC")}
              className="w-72 pl-9"
            />
          </div>
        </div>
        <div className="grid gap-1">
          <label
            htmlFor="devices-show-filter"
            className="text-xs font-semibold text-muted-foreground"
          >
            {tx("Show")}
          </label>
          <Select
            value={show ?? ALL_DEVICES}
            onValueChange={(value) =>
              setShow(value === ALL_DEVICES ? undefined : (value as DevicesShow))
            }
          >
            <SelectTrigger id="devices-show-filter" className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_DEVICES}>{tx.label(SHOW_TEXT.all.label)}</SelectItem>
              <SelectItem value="unchosen">
                {tx.label(SHOW_TEXT.unchosen.label)} ({counts.peopleNeedingExamDevice})
              </SelectItem>
              <SelectItem value="stale">
                {tx("Not seen for {0}+ days", STALE_DAYS)} ({counts.stale})
              </SelectItem>
              <SelectItem value="outdated">
                {tx.label(SHOW_TEXT.outdated.label)} ({counts.outdated})
              </SelectItem>
              <SelectItem value="revoked">
                {tx.label(SHOW_TEXT.revoked.label)} ({counts.revoked})
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {filterEmployeeName ? (
          <div className="flex items-center gap-1 rounded-full border bg-card py-1 pl-3 pr-1 text-sm">
            <span>
              {tx("Computers of")} <span className="font-semibold">{filterEmployeeName}</span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 rounded-full p-0"
              aria-label={tx("Show every employee's computers")}
              title={tx("Show every employee's computers")}
              onClick={() => setSearch({ ...search, employee: undefined })}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
        {showText.help ? (
          <p className="max-w-xl text-xs text-muted-foreground">
            {show === "stale"
              ? tx(
                  "These active computers haven't reported for {0} days or more. If the employee no longer uses one, revoke it. When someone is left with one active computer, it becomes their exam device automatically.",
                  STALE_DAYS,
                )
              : tx.label(showText.help)}
          </p>
        ) : null}
      </div>

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Device")}</TableHead>
              <TableHead>{tx("Employee")}</TableHead>
              <TableHead>{tx("OS")}</TableHead>
              <TableHead>{tx("IP address")}</TableHead>
              <TableHead className="hidden 2xl:table-cell">{tx("MAC address")}</TableHead>
              <TableHead>{tx("Agent")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead>{tx("Last seen")}</TableHead>
              <TableHead className="hidden 2xl:table-cell">{tx("Registered")}</TableHead>
              <TableHead className="text-right">{tx("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {devs.isSuccess && devicePage.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                  {search.q
                    ? tx('No devices match "{0}".', search.q)
                    : show
                      ? show === "stale"
                        ? tx("Every active computer has reported in the last {0} days.", STALE_DAYS)
                        : tx.label(showText.empty)
                      : filtered
                        ? tx("No devices match this view.")
                        : tx.label(SHOW_TEXT.all.empty)}
                  {filtered ? (
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => {
                        setQuery("");
                        setSearch({});
                      }}
                      className="ml-1 h-auto p-0"
                    >
                      {tx("Show all devices")}
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ) : null}
            {devicePage.items.map((device) => {
              const emp = (emps.data ?? []).find((employee) => employee.id === device.employeeId);
              const otherOnlineDevice = findOtherOnlineDeviceForEmployee(devs.data ?? [], device);
              const stale = isStale(device, now);
              const canMark = canMarkExamDevice(user, device);
              // Shown on the row only where HR must act; otherwise it sits in the menu.
              const markOnRow = canMark && device.employeeExamDevice?.state === "unchosen";
              return (
                <TableRow key={device.id}>
                  <TableCell className="whitespace-nowrap font-medium">{device.name}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div>{emp?.name ?? "-"}</div>
                    <ExamDeviceNote device={device} />
                    {device.status === "offline" && otherOnlineDevice && (
                      <div className="mt-0.5 text-xs font-semibold text-success">
                        {tx("Online on")} {otherOnlineDevice.name}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{device.os}</TableCell>
                  <TableCell className="font-mono text-xs">{device.lastIpAddress ?? "-"}</TableCell>
                  <TableCell className="hidden font-mono text-xs 2xl:table-cell">
                    {device.macAddress ?? "-"}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {tx("v")}
                    {device.agentVersion}
                    {device.updateRequired && device.status !== "revoked" && (
                      <div
                        className="mt-1 w-fit rounded px-1.5 py-0.5 font-sans text-xs font-semibold bg-warning/15 text-warning-foreground"
                        title={tx(
                          "Older than the published Khaliduo release. If this stays after the device has been online for an hour, reinstall Khaliduo on it.",
                        )}
                      >
                        {tx("Outdated")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={device.status} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {tx.time(formatRelative(device.lastSeen))}
                    {stale && (
                      <div
                        className="mt-1 w-fit rounded px-1.5 py-0.5 text-xs font-semibold bg-warning/15 text-warning-foreground"
                        title={tx(
                          "Still active but silent. If the employee no longer uses this computer, revoke it.",
                        )}
                      >
                        {tx("Not seen for")} {daysSinceSeen(device, now)} {tx("days")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-sm 2xl:table-cell">
                    {tx.time(formatDate(device.registeredAt))}
                  </TableCell>
                  <TableCell>
                    {/* Fixed order, right-aligned: [Mark when needed] View ⋯ */}
                    <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                      {markOnRow && (
                        <Button variant="outline" size="sm" onClick={() => setMarkTarget(device)}>
                          <GraduationCap className="h-4 w-4" aria-hidden="true" />
                          {tx.label(EXAM_DEVICE_TEXT.mark)}
                        </Button>
                      )}
                      <Button asChild variant="ghost" size="sm">
                        <Link to="/devices/$deviceId" params={{ deviceId: device.id }}>
                          {tx("View")}
                        </Link>
                      </Button>
                      {canManageDevices || (canMark && !markOnRow) ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" className="px-2.5">
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              <span className="sr-only">
                                {tx("More actions for")} {device.name}
                              </span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56">
                            {canMark && !markOnRow && (
                              <DropdownMenuItem onSelect={() => setMarkTarget(device)}>
                                <GraduationCap className="h-4 w-4" aria-hidden="true" />
                                {tx.label(EXAM_DEVICE_TEXT.mark)}
                              </DropdownMenuItem>
                            )}
                            {canManageDevices && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  setReassign({
                                    deviceId: device.id,
                                    deviceName: device.name,
                                    ownerId: device.employeeId,
                                    employeeId: "",
                                  })
                                }
                              >
                                {tx("Reassign")}
                              </DropdownMenuItem>
                            )}
                            {canManageDevices && device.tokenStatus === "revoked" && (
                              <DropdownMenuItem onSelect={() => setReactivateId(device.id)}>
                                {tx("Reactivate")}
                              </DropdownMenuItem>
                            )}
                            {canManageDevices && device.tokenStatus === "valid" && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onSelect={() => setRevokeId(device.id)}
                                  className="text-destructive focus:text-destructive"
                                >
                                  {tx("Revoke")}
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : (
                        <span className="inline-block w-[38px]" aria-hidden="true" />
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <AdminPagination {...devicePage} label={tx("Devices")} />
      </Card>

      <Dialog open={reassign !== null} onOpenChange={(open) => !open && setReassign(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {tx("Reassign")} {reassign?.deviceName}
            </DialogTitle>
            <DialogDescription>
              {(emps.data ?? []).find((employee) => employee.id === reassign?.ownerId)?.name ??
                tx("The current owner")}{" "}
              {tx(
                "is signed out of this computer and any running session on it ends. The new employee then signs in on it. Work already recorded stays with the current owner.",
              )}
            </DialogDescription>
          </DialogHeader>
          {reassign?.employeeName ? (
            <p className="text-sm">
              {tx("New owner:")} <span className="font-bold">{reassign.employeeName}</span>
            </p>
          ) : (
            <Select
              value={reassign?.employeeId ?? ""}
              onValueChange={(employeeId) =>
                setReassign((current) => (current ? { ...current, employeeId } : current))
              }
            >
              <SelectTrigger aria-label={tx("New owner")}>
                <SelectValue placeholder={tx("Choose the employee")} />
              </SelectTrigger>
              <SelectContent>
                {(emps.data ?? [])
                  .filter((employee) => canReceiveDevice(employee, reassign?.ownerId))
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReassign(null)}>
              {tx("Cancel")}
            </Button>
            <Button
              disabled={!reassign?.employeeId || reassignMutation.isPending}
              onClick={() =>
                reassign?.employeeId &&
                reassignMutation.mutate({
                  deviceId: reassign.deviceId,
                  employeeId: reassign.employeeId,
                })
              }
            >
              {reassign?.employeeName
                ? tx("Reassign to {0}", reassign.employeeName)
                : tx("Reassign")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MarkExamDeviceDialog
        device={markTarget}
        employeeName={
          markTarget
            ? (emps.data ?? []).find((employee) => employee.id === markTarget.employeeId)?.name
            : null
        }
        close={() => setMarkTarget(null)}
      />

      <AlertDialog open={revokeId !== null} onOpenChange={(open) => !open && setRevokeId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("Revoke device?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {tx(
                "The employee is signed out of this computer and Khaliduo stops tracking on it. You can reactivate it later; the employee then has to sign in again.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={revokeMutation.isPending}
              onClick={() => revokeId && revokeMutation.mutate(revokeId)}
            >
              {tx("Revoke")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={reactivateId !== null}
        onOpenChange={(open) => !open && setReactivateId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("Reactivate device?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {tx(
                "This allows the same Khaliduo installation to sign in and register again. Previously revoked device tokens remain invalid.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={reactivateMutation.isPending}
              onClick={() => reactivateId && reactivateMutation.mutate(reactivateId)}
            >
              {tx("Reactivate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
