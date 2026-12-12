import { useState } from "react";
import { History, KeyRound, RotateCcw } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  ExamRequest,
  ExamSession,
  ExamSessionState,
  RevealedCode,
} from "../../model/contracts";
import { has } from "../../model/admin-access";
import { EXAM_CODE_TTL_MS } from "../../model/admin-codes";
import { examLabel, reasonProblem } from "../../model/admin-requests";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage } from "../../queries/admin-common";
import {
  useExamRequests,
  useExamSessions,
  useResetAttempt,
  useRevealCode,
} from "../../queries/admin-exams";
import { AssessmentsPage, Badge, CodePlate, Empty, Field, Pager, QueryState } from "./AdminParts";
import { formatWhen } from "./admin-ui";

const SESSION_STATE: Record<ExamSessionState, { label: string; tone: string }> = {
  waiting: { label: "Code redeemed, not started", tone: "pending" },
  in_progress: { label: "In progress", tone: "in_progress" },
  submitted: { label: "Submitted", tone: "complete" },
  awaiting_marking: { label: "Awaiting marking", tone: "needs_review" },
  released: { label: "Result released", tone: "approved" },
  reset: { label: "Reset", tone: "muted" },
};

const CODE_STATE: Record<NonNullable<ExamRequest["code_state"]>, string> = {
  none: "No code yet",
  active: "Code active",
  expired: "Code expired",
  used: "Code used",
};

export function SessionsPage() {
  const access = useAssessmentAccess().data;
  const canReveal = has(access, "assessments.codes.reveal");
  const canReset = has(access, "assessments.attempts.reset");
  const [readyPage, setReadyPage] = useState(1);
  const [state, setState] = useState<"waiting" | "in_progress" | "finished">("in_progress");
  const [page, setPage] = useState(1);
  const [revealing, setRevealing] = useState<ExamRequest | null>(null);
  const [revealed, setRevealed] = useState<RevealedCode | null>(null);
  const [resetting, setResetting] = useState<ExamSession | null>(null);
  const ready = useExamRequests({ stage: "approved", page: readyPage }, canReveal);
  const sessions = useExamSessions({ state, page }, canReset);
  const reveal = useRevealCode();

  const doReveal = (request: ExamRequest) =>
    reveal.mutate(
      { id: request.id, revision: request.revision },
      {
        onSuccess: (code) => {
          setRevealing(null);
          setRevealed(code);
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't create a code.")),
      },
    );

  return (
    <AssessmentsPage
      title="Codes & sessions"
      description="Give an approved employee a one-use code at the exam device, then follow the attempt until it is submitted."
    >
      {canReveal ? (
        <Card className="mb-5 p-0">
          <div className="border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">Approved, ready for a code</h2>
            <p className="text-xs text-muted-foreground">
              Reveal the code only when the employee is at an exam device. It works once, for this
              employee, for 15 minutes.
            </p>
          </div>
          <QueryState query={ready} subject="approved exams">
            {(result) =>
              result.data.length === 0 ? (
                <div className="p-4">
                  <Empty title="No approved exams waiting">
                    Approved requests and direct assignments appear here.
                  </Empty>
                </div>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Employee</TableHead>
                        <TableHead>Exam</TableHead>
                        <TableHead>Code</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.data.map((request) => (
                        <TableRow key={request.id}>
                          <TableCell className="font-medium">{request.employee.name}</TableCell>
                          <TableCell>{examLabel(request.exam)}</TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {CODE_STATE[request.code_state ?? "none"]}
                            {request.code_state === "active" && request.code_expires_at
                              ? `, until ${formatWhen(request.code_expires_at)}`
                              : ""}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              loading={reveal.isPending && reveal.variables?.id === request.id}
                              onClick={() =>
                                request.code_state === "active"
                                  ? setRevealing(request)
                                  : doReveal(request)
                              }
                            >
                              <KeyRound className="h-4 w-4" />
                              {request.code_state === "active" ? "New code" : "Reveal code"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="px-4 pb-3">
                    <Pager meta={result.meta} onPage={setReadyPage} />
                  </div>
                </>
              )
            }
          </QueryState>
        </Card>
      ) : null}

      {canReset ? (
        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">Sessions</h2>
            <Tabs
              value={state}
              onValueChange={(value) => {
                setState(value as typeof state);
                setPage(1);
              }}
            >
              <TabsList>
                <TabsTrigger value="waiting">Waiting to start</TabsTrigger>
                <TabsTrigger value="in_progress">In progress</TabsTrigger>
                <TabsTrigger value="finished">Submitted</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <QueryState query={sessions} subject="exam sessions">
            {(result) =>
              result.data.length === 0 ? (
                <div className="p-4">
                  <Empty title="No sessions in this list" />
                </div>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Employee</TableHead>
                        <TableHead>Exam</TableHead>
                        <TableHead>Device</TableHead>
                        <TableHead>Started / deadline</TableHead>
                        <TableHead>State</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.data.map((session) => (
                        <SessionRow
                          key={session.request_id + session.attempt_number}
                          session={session}
                          reset={setResetting}
                        />
                      ))}
                    </TableBody>
                  </Table>
                  <div className="px-4 pb-3">
                    <Pager meta={result.meta} onPage={setPage} />
                  </div>
                </>
              )
            }
          </QueryState>
        </Card>
      ) : null}

      {revealing ? (
        <Dialog open onOpenChange={(open) => (!open ? setRevealing(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Replace the active code?</DialogTitle>
              <DialogDescription>
                {revealing.employee.name} already has a code that hasn't been used. A new code
                cancels it straight away.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRevealing(null)}>
                Keep the current code
              </Button>
              <Button loading={reveal.isPending} onClick={() => doReveal(revealing)}>
                Create a new code
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {revealed ? (
        <Dialog open onOpenChange={(open) => (!open ? setRevealed(null) : undefined)}>
          <DialogContent className="max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Exam code for {revealed.employee_name}</DialogTitle>
              <DialogDescription>{revealed.exam_title}</DialogDescription>
            </DialogHeader>
            <CodePlate
              code={revealed.code}
              expiresAt={revealed.expires_at}
              ttlMs={EXAM_CODE_TTL_MS}
            />
            <ul className="grid gap-1 text-sm text-muted-foreground">
              <li>
                It works once, and only when {revealed.employee_name} is signed in on the exam
                device.
              </li>
              <li>This window shows the code once. If it's lost or expires, create a new one.</li>
            </ul>
            <DialogFooter>
              <Button onClick={() => setRevealed(null)}>Done, hide the code</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {resetting ? <ResetDialog session={resetting} close={() => setResetting(null)} /> : null}
    </AssessmentsPage>
  );
}

function SessionRow({
  session,
  reset,
}: {
  session: ExamSession;
  reset: (session: ExamSession) => void;
}) {
  const [open, setOpen] = useState(false);
  const state = SESSION_STATE[session.state];
  return (
    <>
      <TableRow>
        <TableCell className="font-medium">
          {session.employee.name}
          {session.attempt_number > 1 ? (
            <div className="text-xs font-normal text-muted-foreground">
              Attempt {session.attempt_number}
            </div>
          ) : null}
        </TableCell>
        <TableCell>{examLabel(session.exam)}</TableCell>
        <TableCell>{session.device?.name ?? "—"}</TableCell>
        <TableCell className="whitespace-nowrap text-sm">
          {formatWhen(session.started_at)}
          <div className="text-xs text-muted-foreground">
            {session.submitted_at
              ? `Submitted ${formatWhen(session.submitted_at)}`
              : `Ends ${formatWhen(session.deadline)}`}
          </div>
        </TableCell>
        <TableCell>
          <Badge status={state.tone} label={state.label} />
        </TableCell>
        <TableCell className="text-right">
          <div className="inline-flex gap-2">
            {session.resets.length > 0 ? (
              <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
                <History className="h-4 w-4" /> {session.resets.length}
                <span className="sr-only"> earlier resets</span>
              </Button>
            ) : null}
            {session.attempt_id && session.state !== "reset" ? (
              <Button size="sm" variant="outline" onClick={() => reset(session)}>
                <RotateCcw className="h-4 w-4" /> Reset attempt
              </Button>
            ) : null}
          </div>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow>
          <TableCell colSpan={6} className="bg-muted/40">
            <ol className="grid gap-1 text-sm">
              {session.resets.map((entry, index) => (
                <li key={index}>
                  <b>{formatWhen(entry.at)}</b>, by {entry.by}: {entry.reason}
                </li>
              ))}
            </ol>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

function ResetDialog({ session, close }: { session: ExamSession; close: () => void }) {
  const reset = useResetAttempt();
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [touched, setTouched] = useState(false);
  const problem = reasonProblem(reason, true);
  const submit = () =>
    reset.mutate(
      { attemptId: session.attempt_id!, reason: reason.trim(), revision: session.revision },
      {
        onSuccess: () => {
          toast.success(
            "Attempt reset. The request is approved again; reveal a new code when ready.",
          );
          close();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset {session.employee.name}'s attempt</DialogTitle>
          <DialogDescription>
            {examLabel(session.exam)}, attempt {session.attempt_number}. The current answers stay on
            record; the employee gets a fresh attempt with a new code.
          </DialogDescription>
        </DialogHeader>
        {!confirming ? (
          <Field
            label="Why are you resetting it?"
            htmlFor="reset-reason"
            error={touched ? problem : null}
            hint="Kept in the reset history."
          >
            <Textarea
              id="reset-reason"
              rows={4}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        ) : (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Reset this attempt now?</p>
            <p className="mt-1 text-muted-foreground">"{reason.trim()}"</p>
            {session.state === "in_progress" ? (
              <p className="mt-2 text-destructive">
                The exam is running. Resetting ends it on the device immediately.
              </p>
            ) : null}
          </div>
        )}
        {reset.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(reset.error, "Couldn't reset the attempt.")}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={confirming ? () => setConfirming(false) : close}>
            {confirming ? "Back" : "Cancel"}
          </Button>
          {confirming ? (
            <Button variant="destructive" loading={reset.isPending} onClick={submit}>
              Reset attempt
            </Button>
          ) : (
            <Button
              onClick={() => {
                setTouched(true);
                if (!problem) setConfirming(true);
              }}
            >
              Continue
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
