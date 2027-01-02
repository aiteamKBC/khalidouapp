import { useAdminText } from "@/i18n/admin-text";
import { useMemo, useState } from "react";
import { CalendarClock, Check, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/admin/tabs";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExamRequest } from "../../model/contracts";
import type { RequestStage } from "../../model/admin-types";
import { decisionFor, has, requestStages, type DecisionRole } from "../../model/admin-access";
import {
  STATUS_LABEL,
  STATUS_TONE,
  errorText,
  examLabel,
  inStage,
  reasonProblem,
} from "../../model/admin-requests";
import { useAssessmentAccess } from "../../queries/access";
import {
  errorCode,
  errorMessage,
  newRequestKey,
  useEmployeeOptions,
  useTeamOptions,
} from "../../queries/admin-common";
import { useAssignExam, useDecideRequest, useExamRequests } from "../../queries/admin-exams";
import { usePublishedTests } from "../../queries/admin-bank";
import { AssessmentsPage, Badge, Empty, Field, Pager, QueryState } from "./AdminParts";
import { formatWhen, useDebounced } from "./admin-ui";
import { ExamWindowFields, RequestWindowDialog, RequestWindowLine } from "./ExamWindowFields";
import { NO_WINDOW, windowBody, ZONE_PENDING } from "../../model/own-device";
import { useCompanyTimeZone, useCompanyZone } from "../../queries/own-device";

/** Spec 022: requests whose window HR may still change. */
const WINDOW_EDITABLE = new Set(["pending_leader", "pending_hr", "approved"]);

export function RequestsPage() {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const stages = requestStages(access);
  const [stage, setStage] = useState<RequestStage>(stages[0]?.stage ?? "leader");
  const [teamId, setTeamId] = useState("all");
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{
    request: ExamRequest;
    role: DecisionRole;
    approve: boolean;
  } | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [timing, setTiming] = useState<ExamRequest | null>(null);
  const isHr = Boolean(access?.is_hr);
  // Leaders read the zone too (the server allows them GET /assessments/settings).
  const timeZone = useCompanyTimeZone();
  const teams = useTeamOptions();
  const requests = useExamRequests(
    { stage, team_id: teamId === "all" ? undefined : teamId, page },
    stages.length > 0,
  );
  const canAssign = has(access, "assessments.exams.assign");

  return (
    <AssessmentsPage
      title={tx("Exam requests")}
      description={
        access?.is_hr
          ? tx(
              "Employees ask for an exam; their team leader approves first, then HR. You can also assign an exam directly.",
            )
          : tx(
              "Your team members' exam requests. Approve to send them to HR, or decline with a reason they will see.",
            )
      }
      actions={
        canAssign ? (
          <Button onClick={() => setAssigning(true)}>
            <UserPlus className="h-4 w-4" /> {tx("Assign an exam")}
          </Button>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={stage}
          onValueChange={(value) => {
            setStage(value as RequestStage);
            setPage(1);
          }}
        >
          <TabsList>
            {stages.map((option) => (
              <TabsTrigger key={option.stage} value={option.stage}>
                {tx.label(option.label)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {(teams.data?.length ?? 0) > 1 ? (
          <div className="w-56">
            <Select
              value={teamId}
              onValueChange={(value) => {
                setTeamId(value);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label={tx("Team")}>
                <SelectValue placeholder={tx("Team")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tx("All teams")}</SelectItem>
                {teams.data?.map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      <Card className="p-0">
        <QueryState query={requests} subject={tx("exam requests")}>
          {(result) => {
            const rows = inStage(result.data, stage);
            if (rows.length === 0)
              return (
                <div className="p-4">
                  <Empty title={tx("Nothing here")}>
                    {stage === stages[0]?.stage
                      ? tx("No requests are waiting for a decision.")
                      : tx("No requests in this list.")}
                  </Empty>
                </div>
              );
            return (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{tx("Employee")}</TableHead>
                      <TableHead>{tx("Exam")}</TableHead>
                      <TableHead>{tx("Requested")}</TableHead>
                      <TableHead>{tx("Status")}</TableHead>
                      <TableHead>{tx("Decisions")}</TableHead>
                      <TableHead className="text-right">{tx("Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((request) => {
                      const role = decisionFor(access, request);
                      return (
                        <TableRow key={request.id}>
                          <TableCell>
                            <div className="font-medium">{request.employee.name}</div>
                            <div className="text-xs text-muted-foreground">
                              {request.team?.name ?? tx("No team")}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div>{examLabel(request.exam)}</div>
                            <RequestWindowLine request={request} timeZone={timeZone} />
                            {request.note ? (
                              <div className="mt-0.5 max-w-xs text-xs text-muted-foreground">
                                "{request.note}"
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">
                            {tx.time(formatWhen(request.created_at))}
                            <div className="text-xs text-muted-foreground">
                              {request.origin === "hr_assign"
                                ? tx("Assigned by HR")
                                : tx("By the employee")}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge
                              status={STATUS_TONE[request.status]}
                              label={tx.label(STATUS_LABEL[request.status])}
                            />
                            {request.decline_reason ? (
                              <div className="mt-1 max-w-xs text-xs text-muted-foreground">
                                {request.decline_reason}
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {request.leader?.decided_at ? (
                              <div>
                                {tx("Leader:")} {request.leader.name}
                              </div>
                            ) : null}
                            {request.hr?.decided_at ? (
                              <div>
                                {tx("HR:")} {request.hr.name}
                              </div>
                            ) : null}
                            {!request.leader?.decided_at && !request.hr?.decided_at ? "—" : null}
                          </TableCell>
                          <TableCell className="text-right">
                            {isHr && WINDOW_EDITABLE.has(request.status) ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="me-2"
                                onClick={() => setTiming(request)}
                              >
                                <CalendarClock className="h-4 w-4" aria-hidden="true" />{" "}
                                {tx("Times")}
                                <span className="sr-only">
                                  {" "}
                                  {tx("for")} {request.employee.name}, {request.exam.title}
                                </span>
                              </Button>
                            ) : null}
                            {role ? (
                              <div className="inline-flex gap-2">
                                <Button
                                  size="sm"
                                  onClick={() => setDeciding({ request, role, approve: true })}
                                >
                                  <Check className="h-4 w-4" /> {tx("Approve")}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setDeciding({ request, role, approve: false })}
                                >
                                  <X className="h-4 w-4" /> {tx("Decline")}
                                </Button>
                              </div>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <div className="px-4 pb-3">
                  <Pager meta={result.meta} onPage={setPage} />
                </div>
              </>
            );
          }}
        </QueryState>
      </Card>

      {deciding ? <DecisionDialog {...deciding} close={() => setDeciding(null)} /> : null}
      {assigning ? <AssignDialog close={() => setAssigning(false)} /> : null}
      {timing ? <RequestWindowDialog request={timing} close={() => setTiming(null)} /> : null}
    </AssessmentsPage>
  );
}

function DecisionDialog({
  request,
  role,
  approve,
  close,
}: {
  request: ExamRequest;
  role: DecisionRole;
  approve: boolean;
  close: () => void;
}) {
  const tx = useAdminText();
  const decide = useDecideRequest();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const problem = reasonProblem(reason, !approve);
  const submit = () => {
    setTouched(true);
    if (problem) return;
    decide.mutate(
      {
        id: request.id,
        role,
        body: { approve, reason: reason.trim(), expected_revision: request.revision },
      },
      {
        onSuccess: () => {
          toast.success(
            approve
              ? role === "leader"
                ? tx("Approved. The request is now with HR.")
                : tx("Approved. You can reveal the code from Codes & sessions.")
              : tx("Declined. The employee will see your reason."),
          );
          close();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{approve ? tx("Approve request") : tx("Decline request")}</DialogTitle>
          <DialogDescription>
            {request.employee.name}: {examLabel(request.exam)}
          </DialogDescription>
        </DialogHeader>
        <Field
          label={approve ? tx("Note (optional)") : tx("Reason the employee will see")}
          htmlFor="decision-reason"
          error={touched ? problem : null}
        >
          <Textarea
            id="decision-reason"
            value={reason}
            rows={4}
            onChange={(event) => setReason(event.target.value)}
            placeholder={approve ? "" : tx("For example: finish the level 1 practice set first.")}
          />
        </Field>
        {decide.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorCode(decide.error) === "HCI_REVISION_CONFLICT" ||
            errorCode(decide.error) === "ASSESSMENT_REQUEST_STAGE"
              ? tx("Someone else changed this request. Close this window; the list will refresh.")
              : errorMessage(decide.error, tx("Couldn't save the decision."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button
            variant={approve ? "default" : "destructive"}
            loading={decide.isPending}
            onClick={submit}
          >
            {approve ? tx("Approve") : tx("Decline")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AssignDialog({ close }: { close: () => void }) {
  const tx = useAdminText();
  const [search, setSearch] = useState("");
  const [examId, setExamId] = useState("");
  const [teamId, setTeamId] = useState("all");
  const [who, setWho] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [requestKey] = useState(newRequestKey);
  const [slot, setSlot] = useState(NO_WINDOW);
  const zone = useCompanyZone();
  const timing = windowBody(slot.from, slot.until, zone.timeZone);
  const examSearch = useDebounced(search, 300);
  const exams = usePublishedTests("", true, examSearch);
  const employees = useEmployeeOptions();
  const teams = useTeamOptions();
  const assign = useAssignExam();
  const visible = useMemo(
    () =>
      (employees.data ?? []).filter(
        (employee) =>
          (teamId === "all" || employee.teamIds.includes(teamId)) &&
          employee.name.toLowerCase().includes(who.trim().toLowerCase()),
      ),
    [employees.data, teamId, who],
  );
  const examRows = (exams.data?.data ?? []).filter((row) => row.track === "exam");
  const submit = () =>
    assign.mutate(
      {
        instrument_id: examId,
        employee_ids: selected,
        request_key: requestKey,
        ...timing.body,
      },
      {
        onSuccess: (rows) => {
          toast.success(
            tx(
              "Assigned to {0} {1}. Reveal each person's code from Codes & sessions.",
              rows.length,
              rows.length === 1 ? "employee" : "employees",
            ),
          );
          close();
        },
      },
    );

  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tx("Assign an exam")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Creates approved requests straight away. Nobody can be assigned a test they wrote.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label={tx("Exam")} htmlFor="assign-search">
            <Input
              id="assign-search"
              placeholder={tx("Search published exams by title or code")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="max-h-40 overflow-auto rounded-md border border-border">
              {exams.isPending ? (
                <p className="p-3 text-sm text-muted-foreground">{tx("Loading exams…")}</p>
              ) : exams.isError ? (
                <p className="p-3 text-sm text-destructive">
                  {tx("Couldn't load exams.")}{" "}
                  <button type="button" className="underline" onClick={() => void exams.refetch()}>
                    {tx("Try again")}
                  </button>
                </p>
              ) : examRows.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {tx("No published exams match.")}
                </p>
              ) : (
                examRows.map((row) => (
                  <label
                    key={row.instrument_id}
                    className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted"
                  >
                    <input
                      type="radio"
                      name="assign-exam"
                      checked={examId === row.instrument_id}
                      onChange={() => setExamId(row.instrument_id)}
                    />
                    {examLabel({ ...row, subject: row.subject?.name ?? null })}
                  </label>
                ))
              )}
            </div>
          </Field>
          <Field label={tx("Employees ({0} selected)", selected.length)} htmlFor="assign-who">
            <div className="flex gap-2">
              <Input
                id="assign-who"
                placeholder={tx("Filter by name")}
                value={who}
                onChange={(event) => setWho(event.target.value)}
              />
              <div className="w-48 shrink-0">
                <Select value={teamId} onValueChange={setTeamId}>
                  <SelectTrigger aria-label={tx("Team")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tx("All teams")}</SelectItem>
                    {teams.data?.map((team) => (
                      <SelectItem key={team.id} value={team.id}>
                        {team.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="max-h-52 overflow-auto rounded-md border border-border">
              {employees.isPending ? (
                <p className="p-3 text-sm text-muted-foreground">{tx("Loading employees…")}</p>
              ) : employees.isError ? (
                <p className="p-3 text-sm text-destructive">
                  {tx("Couldn't load employees.")}{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => void employees.refetch()}
                  >
                    {tx("Try again")}
                  </button>
                </p>
              ) : (
                visible.map((employee) => (
                  <label
                    key={employee.id}
                    className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted"
                  >
                    <Checkbox
                      checked={selected.includes(employee.id)}
                      onCheckedChange={(checked) =>
                        setSelected((current) =>
                          checked
                            ? [...current, employee.id]
                            : current.filter((id) => id !== employee.id),
                        )
                      }
                    />
                    {employee.name}
                  </label>
                ))
              )}
            </div>
          </Field>
          <ExamWindowFields value={slot} onChange={setSlot} zone={zone} idPrefix="assign-window" />
          {timing.problems.length > 0 && timing.problems[0] !== ZONE_PENDING ? (
            <p role="alert" className="text-sm text-destructive">
              {timing.problems[0]}
            </p>
          ) : null}
          {assign.isError ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              {errorText(
                errorCode(assign.error),
                errorMessage(assign.error, tx("Couldn't assign the exam.")),
              )}
              {errorCode(assign.error) && errorText(errorCode(assign.error), "") ? (
                <span className="mt-1 block text-xs text-muted-foreground">
                  {errorMessage(assign.error, "")}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button
            disabled={!examId || selected.length === 0 || timing.problems.length > 0}
            loading={assign.isPending}
            onClick={submit}
          >
            {tx("Assign to")} {selected.length || "…"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
