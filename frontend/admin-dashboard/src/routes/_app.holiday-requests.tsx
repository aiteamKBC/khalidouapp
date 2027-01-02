import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Pencil, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/admin/status-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import {
  listLeaveBalanceOverview,
  listLeaveRequests,
  recordManualLeave,
  reviewLeaveRequest,
  setRemainingLeaveDays,
} from "@/api/leaveRequests";
import { listTimeAdjustmentRequests, reviewTimeAdjustmentRequest } from "@/api/timeAdjustments";
import { listEmployees } from "@/api/employees";
import { useAuth } from "@/lib/auth";
import { hasHrAuthority, permissions } from "@/lib/permissions";
import { formatDate, formatDateTime, formatMinutes } from "@/lib/format";
import type { TimeAdjustmentStatus } from "@/types";

export const Route = createFileRoute("/_app/holiday-requests")({
  component: HolidayRequestsPage,
});

function HolidayRequestsPage() {
  const tx = useAdminText();
  const [status, setStatus] = useState("pending");
  const [earlyLeaveStatus, setEarlyLeaveStatus] = useState<TimeAdjustmentStatus | "all">("pending");
  const [balanceYear, setBalanceYear] = useState(new Date().getFullYear());
  const [employeeId, setEmployeeId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [editingBalance, setEditingBalance] = useState<{
    employeeId: string;
    value: string;
  } | null>(null);
  const { can, scopedTeamIds, user } = useAuth();
  // Matches the server: only HR and the Super Admin may change holiday credit.
  const canEditBalances = hasHrAuthority(user);
  const scope = scopedTeamIds();
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: ["leave-requests", scope, status],
    queryFn: ({ signal }) => listLeaveRequests(status, signal),
  });
  const earlyLeaveRequests = useQuery({
    queryKey: ["early-leave-requests", scope, earlyLeaveStatus],
    queryFn: ({ signal }) =>
      listTimeAdjustmentRequests(
        {
          scopedTeamIds: scope,
          status: earlyLeaveStatus,
          requestGroup: "early_leave",
        },
        signal,
      ),
  });
  const balances = useQuery({
    queryKey: ["leave-balances", scope, balanceYear],
    queryFn: ({ signal }) => listLeaveBalanceOverview(balanceYear, signal),
  });
  const employees = useQuery({
    queryKey: ["employees", scope],
    queryFn: ({ signal }) => listEmployees(scope, signal),
  });
  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approved" | "rejected" }) =>
      reviewLeaveRequest(id, decision),
    onSuccess: async (_, { decision }) => {
      toast.success(decision === "approved" ? tx("Holiday approved") : tx("Holiday rejected"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leave-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["leave-balances"] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tx("Review failed")),
  });
  const canReview = can(permissions.leaveRequestsManage);
  const reviewEarlyLeave = useMutation({
    mutationFn: ({
      id,
      decision,
      requestedMinutes,
    }: {
      id: string;
      decision: "approved" | "rejected";
      requestedMinutes: number;
    }) =>
      reviewTimeAdjustmentRequest(id, {
        status: decision,
        approvedMinutes: decision === "approved" ? requestedMinutes : undefined,
      }),
    onSuccess: async (_, { decision }) => {
      toast.success(
        decision === "approved" ? tx("Early leave approved") : tx("Early leave rejected"),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["early-leave-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["time-adjustments"] }),
        queryClient.invalidateQueries({ queryKey: ["ts"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Early leave review failed")),
  });
  const editBalance = useMutation({
    mutationFn: ({
      employeeId: id,
      remainingDays,
    }: {
      employeeId: string;
      remainingDays: number;
    }) => setRemainingLeaveDays(id, balanceYear, remainingDays),
    onSuccess: async () => {
      toast.success(tx("Holiday balance updated"));
      setEditingBalance(null);
      await queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to update the balance")),
  });
  const manualLeave = useMutation({
    mutationFn: () =>
      recordManualLeave({
        employeeId,
        startDate,
        endDate,
        leaveType: "annual",
        reason: reason || undefined,
      }),
    onSuccess: async () => {
      toast.success(tx("Offline holiday recorded and deducted from the employee balance"));
      setStartDate("");
      setEndDate("");
      setReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leave-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["leave-balances"] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : tx("Failed to record holiday")),
  });

  return (
    <div className="studio-page">
      <PageHeader
        title={tx("Holiday Requests")}
        description={tx(
          "Annual leave balances, holiday requests, and early-leave approvals in one place.",
        )}
      />

      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div>
            <h3 className="font-extrabold">{tx("Leave balance by employee")}</h3>
            <p className="text-sm text-muted-foreground">
              {tx("Annual allowance, used days, remaining days, and every approved leave date.")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="leave-balance-year">{tx("Year")}</Label>
            <Input
              id="leave-balance-year"
              className="w-28"
              type="number"
              min={2000}
              max={2200}
              value={balanceYear}
              onChange={(event) => setBalanceYear(Number(event.target.value) || balanceYear)}
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Employee")}</TableHead>
                <TableHead>{tx("Start date")}</TableHead>
                <TableHead>{tx("Allowance")}</TableHead>
                <TableHead>{tx("Used")}</TableHead>
                <TableHead>{tx("Remaining")}</TableHead>
                <TableHead className="min-w-80">{tx("Approved leave dates")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(balances.data ?? []).map((balance) => (
                <TableRow key={balance.employeeId}>
                  <TableCell>
                    <div className="font-bold">{balance.employeeName}</div>
                    <div className="text-xs text-muted-foreground">{balance.employeeCode}</div>
                  </TableCell>
                  <TableCell>
                    {balance.startDate ? tx.time(formatDate(balance.startDate)) : tx("Not set")}
                  </TableCell>
                  <TableCell className="font-mono-numeric font-bold">
                    {balance.creditDays}
                  </TableCell>
                  <TableCell className="font-mono-numeric">{balance.usedDays}</TableCell>
                  <TableCell className="font-mono-numeric font-bold text-success">
                    {editingBalance?.employeeId === balance.employeeId ? (
                      <form
                        className="flex items-center gap-1.5"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const remainingDays = Number(editingBalance.value);
                          if (
                            !Number.isFinite(remainingDays) ||
                            remainingDays < 0 ||
                            remainingDays > 365
                          ) {
                            toast.error(tx("Enter a number of days between 0 and 365"));
                            return;
                          }
                          editBalance.mutate({ employeeId: balance.employeeId, remainingDays });
                        }}
                      >
                        <Input
                          type="number"
                          min={0}
                          max={365}
                          step={0.5}
                          autoFocus
                          aria-label={tx("Remaining holiday days for {0}", balance.employeeName)}
                          className="h-8 w-20"
                          value={editingBalance.value}
                          onChange={(event) =>
                            setEditingBalance({
                              employeeId: balance.employeeId,
                              value: event.target.value,
                            })
                          }
                        />
                        <Button
                          type="submit"
                          size="icon"
                          className="h-8 w-8"
                          disabled={editBalance.isPending}
                          aria-label={tx("Save")}
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8"
                          onClick={() => setEditingBalance(null)}
                          aria-label={tx("Cancel")}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </form>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        {balance.remainingDays}
                        {canEditBalances && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label={tx(
                              "Edit remaining holiday days for {0}",
                              balance.employeeName,
                            )}
                            onClick={() =>
                              setEditingBalance({
                                employeeId: balance.employeeId,
                                value: String(balance.remainingDays),
                              })
                            }
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {balance.takenDates.length ? (
                      <div className="flex max-w-xl flex-wrap gap-1.5">
                        {balance.takenDates.map((item) => (
                          <span
                            key={`${item.requestId}-${item.date}`}
                            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-primary"
                            title={tx("{0} leave", item.leaveType)}
                          >
                            <CalendarDays className="h-3 w-3" />
                            {tx.time(formatDate(item.date))}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        {tx("No approved leave")}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!balances.isLoading && (balances.data ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    {tx("No employees are available for this year.")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {canReview && (
        <Card className="mb-4 p-4">
          <div className="mb-3">
            <h3 className="font-extrabold">{tx("Record offline holiday")}</h3>
            <p className="text-sm text-muted-foreground">
              {tx(
                "Use this when an employee took approved leave outside the portal. It is saved as approved and deducted from their annual balance.",
              )}
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <div>
              <Label>{tx("Employee")}</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger>
                  <SelectValue placeholder={tx("Choose employee")} />
                </SelectTrigger>
                <SelectContent>
                  {(employees.data ?? []).map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{tx("From")}</Label>
              <DateInput value={startDate} onChange={(event) => setStartDate(event.target.value)} />
            </div>
            <div>
              <Label>{tx("To")}</Label>
              <DateInput value={endDate} onChange={(event) => setEndDate(event.target.value)} />
            </div>
            <div>
              <Label>{tx("Reason")}</Label>
              <Input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={tx("Offline approved leave")}
              />
            </div>
            <div className="flex items-end">
              <Button
                className="w-full"
                loading={manualLeave.isPending}
                disabled={!employeeId || !startDate || !endDate || manualLeave.isPending}
                onClick={() => manualLeave.mutate()}
              >
                {manualLeave.isPending ? tx("Recording...") : tx("Record holiday")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div>
            <h3 className="font-extrabold">{tx("Early leave requests")}</h3>
            <p className="text-sm text-muted-foreground">
              {tx("Leaving before shift end is reviewed here and does not deduct annual leave.")}
            </p>
          </div>
          <Select
            value={earlyLeaveStatus}
            onValueChange={(value) => setEarlyLeaveStatus(value as typeof earlyLeaveStatus)}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">{tx("Pending")}</SelectItem>
              <SelectItem value="approved">{tx("Approved")}</SelectItem>
              <SelectItem value="rejected">{tx("Rejected")}</SelectItem>
              <SelectItem value="all">{tx("All statuses")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Employee")}</TableHead>
                <TableHead>{tx("Date")}</TableHead>
                <TableHead>{tx("Requested period")}</TableHead>
                <TableHead>{tx("Duration")}</TableHead>
                <TableHead>{tx("Reason")}</TableHead>
                <TableHead>{tx("Status")}</TableHead>
                <TableHead className="text-right">{tx("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(earlyLeaveRequests.data ?? []).map((request) => (
                <TableRow key={request.id}>
                  <TableCell className="font-bold">{request.employeeName}</TableCell>
                  <TableCell>{tx.time(formatDate(request.requestedDate))}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {request.sourceStartAt && request.sourceEndAt
                      ? `${tx.time(formatDateTime(request.sourceStartAt))} → ${tx.time(formatDateTime(request.sourceEndAt))}`
                      : "-"}
                  </TableCell>
                  <TableCell>{tx.time(formatMinutes(request.requestedMinutes))}</TableCell>
                  <TableCell>{request.reason}</TableCell>
                  <TableCell>
                    <StatusBadge status={request.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    {canReview && request.status === "pending" ? (
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          loading={reviewEarlyLeave.isPending}
                          disabled={reviewEarlyLeave.isPending}
                          onClick={() =>
                            reviewEarlyLeave.mutate({
                              id: request.id,
                              decision: "approved",
                              requestedMinutes: request.requestedMinutes,
                            })
                          }
                        >
                          <Check className="mr-1 h-4 w-4" />
                          {tx("Approve")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          loading={reviewEarlyLeave.isPending}
                          disabled={reviewEarlyLeave.isPending}
                          onClick={() =>
                            reviewEarlyLeave.mutate({
                              id: request.id,
                              decision: "rejected",
                              requestedMinutes: request.requestedMinutes,
                            })
                          }
                        >
                          <X className="mr-1 h-4 w-4" />
                          {tx("Reject")}
                        </Button>
                      </div>
                    ) : (
                      "-"
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!earlyLeaveRequests.isLoading && (earlyLeaveRequests.data ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    {tx("No early leave requests match this status.")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold">{tx("Holiday requests")}</h3>
            <p className="text-sm text-muted-foreground">
              {tx("Full-day and multi-day annual, sick, or unpaid leave.")}
            </p>
          </div>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">{tx("Pending")}</SelectItem>
              <SelectItem value="approved">{tx("Approved")}</SelectItem>
              <SelectItem value="rejected">{tx("Rejected")}</SelectItem>
              <SelectItem value="all">{tx("All requests")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Card>

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Employee")}</TableHead>
              <TableHead>{tx("Dates")}</TableHead>
              <TableHead>{tx("Days")}</TableHead>
              <TableHead>{tx("Type")}</TableHead>
              <TableHead>{tx("Reason")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead className="text-right">{tx("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(requests.data ?? []).map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-bold">{row.employeeName}</TableCell>
                <TableCell>
                  {tx.time(formatDate(row.startDate))} – {tx.time(formatDate(row.endDate))}
                </TableCell>
                <TableCell>{row.requestedDays}</TableCell>
                <TableCell className="capitalize">{row.leaveType}</TableCell>
                <TableCell>{row.reason || "-"}</TableCell>
                <TableCell>
                  <StatusBadge status={row.status} />
                </TableCell>
                <TableCell className="text-right">
                  {canReview && row.status === "pending" ? (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        loading={review.isPending}
                        disabled={review.isPending}
                        onClick={() => review.mutate({ id: row.id, decision: "approved" })}
                      >
                        <Check className="mr-1 h-4 w-4" />
                        {tx("Approve")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        loading={review.isPending}
                        disabled={review.isPending}
                        onClick={() => review.mutate({ id: row.id, decision: "rejected" })}
                      >
                        <X className="mr-1 h-4 w-4" />
                        {tx("Reject")}
                      </Button>
                    </div>
                  ) : (
                    "-"
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!requests.isLoading && (requests.data ?? []).length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  {tx("No holiday requests match this status.")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
