import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Laptop, Search, XCircle } from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { ActiveExamSession, EmployeeExamCode, ExamCodeReady } from "../../model/contracts";
import { has } from "../../model/admin-access";
import {
  EXAM_CODE_TTL_MS,
  EXAM_PATH,
  examCountText,
  examsLeftText,
  sessionPersonText,
} from "../../model/admin-codes";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, errorMessage } from "../../queries/admin-common";
import {
  useActiveExamSessions,
  useCloseExamSession,
  useExamCodesReady,
  useRevealEmployeeCode,
} from "../../queries/admin-exams";
import { AssessmentsPage, CodePlate, Empty, Pager, QueryState } from "./AdminParts";
import { formatWhen, useDebounced } from "./admin-ui";
import { ExitExemptionControl } from "./ExitExemption";
import { accessChip, type SessionAccess } from "../../model/own-device";
import { useAssessmentSettings, useSaveAssessmentSettings } from "../../queries/own-device";
import "./own-device.css";

// Spec 015: no exam devices. HR reveals one code per employee (it covers every
// exam ready for him at that moment) and can close an open exam session.
// People open their exams at /exam in any browser.

const revealError = (error: unknown) =>
  errorCode(error) === "EXAM_NOTHING_READY"
    ? "No exam is ready for this person."
    : errorMessage(error, "Couldn't create a code.");

export function SessionsPage() {
  const access = useAssessmentAccess().data;
  const allowed = has(access, "assessments.codes.reveal");
  return (
    <AssessmentsPage
      title="Codes & sessions"
      description="Reveal one code per employee for the exams ready for them, and see who is taking exams now."
      actions={
        access?.is_hr || access?.is_leader ? (
          <OwnDeviceSwitch editable={Boolean(access.is_hr)} />
        ) : undefined
      }
    >
      <ExamLink />
      {allowed ? (
        <>
          <ReadyForCode />
          <OpenSessions />
        </>
      ) : (
        <Empty title="Only HR can reveal exam codes and close exam sessions" />
      )}
    </AssessmentsPage>
  );
}

/**
 * Spec 022: the company switch. On: an employee's assigned computer opens his
 * ready exams from the Khaliduo tracker without a code. Off: the tracker opens
 * /exam and asks for the code as before. HR and general admins change it
 * (after a confirmation); team leaders see it read-only.
 */
function OwnDeviceSwitch({ editable }: { editable: boolean }) {
  const settings = useAssessmentSettings();
  const save = useSaveAssessmentSettings();
  const [asking, setAsking] = useState<boolean | null>(null);
  const on = settings.data?.own_device_exams ?? false;
  if (settings.isError && !settings.data)
    return (
      <p className="asm-own-switch text-destructive" role="alert">
        <span>
          Couldn't load whether exams can open without a code.{" "}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => void settings.refetch()}
          >
            Retry
          </button>
        </span>
      </p>
    );
  const confirm = () => {
    if (asking === null) return;
    save.mutate(asking, {
      onSuccess: (saved) => {
        setAsking(null);
        toast.success(
          saved.own_device_exams
            ? "Exams can now open without a code on assigned computers."
            : "Every exam needs an HR code now.",
        );
      },
    });
  };
  return (
    <>
      <label className="asm-own-switch" htmlFor="asm-own-device">
        <Switch
          id="asm-own-device"
          checked={on}
          disabled={!editable || !settings.data || save.isPending}
          aria-describedby="asm-own-device-note"
          onCheckedChange={(next) => {
            save.reset();
            setAsking(next);
          }}
        />
        <span>
          Allow exams without a code on the employee's assigned device
          <small id="asm-own-device-note">
            {!settings.data
              ? "Loading the setting…"
              : editable
                ? "From the Khaliduo tracker only. Other computers still need a code."
                : `${on ? "On" : "Off"}. Only HR can change this.`}
          </small>
        </span>
      </label>
      {asking !== null ? (
        <Dialog open onOpenChange={(open) => (!open && !save.isPending ? setAsking(null) : null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {asking ? "Allow exams without a code?" : "Require a code for every exam?"}
              </DialogTitle>
              <DialogDescription>
                {asking
                  ? "Employees will open their ready exams from the Khaliduo tracker on their assigned computer without asking HR for a code. Any other computer still needs a code."
                  : "Employees will need a code from HR for every exam, also on their assigned computer."}
              </DialogDescription>
            </DialogHeader>
            {save.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(save.error, "Couldn't save the setting.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" disabled={save.isPending} onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button loading={save.isPending} onClick={confirm}>
                {asking ? "Allow without a code" : "Require a code"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Spec 022: "Own device" or "HR code", and the computer for an own-device session. */
function AccessLine({
  session,
}: {
  session: { access?: SessionAccess; device_name?: string | null };
}) {
  const chip = accessChip(session);
  return (
    <div className="asm-access-line">
      <span className="asm-access-chip" data-tone={chip.tone}>
        {chip.tone === "own" ? <Laptop aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
        {chip.label}
      </span>
      {chip.device ? (
        <span className="asm-truncate" title={chip.device}>
          {chip.device}
        </span>
      ) : null}
    </div>
  );
}

/** Where people take exams: one link, any browser. */
function ExamLink() {
  const address =
    typeof window === "undefined" ? EXAM_PATH : `${window.location.origin}${EXAM_PATH}`;
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <section className="asm-exam-link" aria-labelledby="exam-link-title">
      <div>
        <h2 id="exam-link-title">Exams open at one link, in any browser</h2>
        <p>
          Employees sign in with their Khaliduo email and password, then type the code you reveal
          here. Candidates sign in with their email and the temporary password HR gave them; they
          need no code.
        </p>
      </div>
      <div className="asm-exam-link-address">
        <code>{address}</code>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          {copied === "yes" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied === "yes" ? "Copied" : "Copy link"}
        </Button>
        <span className="asm-code-copy-note" aria-live="polite">
          {copied === "failed" ? "Couldn't copy. Select the link and copy it by hand." : ""}
        </span>
      </div>
    </section>
  );
}

function ReadyForCode() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const settled = useDebounced(search, 300);
  const ready = useExamCodesReady({ page, search: settled });
  const reveal = useRevealEmployeeCode();
  const [replacing, setReplacing] = useState<ExamCodeReady | null>(null);
  const [shown, setShown] = useState<{ person: ExamCodeReady; code: EmployeeExamCode } | null>(
    null,
  );
  const searching = settled.trim() !== "";

  const doReveal = (person: ExamCodeReady) =>
    reveal.mutate(person.employee_id, {
      onSuccess: (code) => {
        setReplacing(null);
        setShown({ person, code });
      },
      onError: (error) => {
        setReplacing(null);
        toast.error(revealError(error));
      },
    });
  const hide = () => {
    setShown(null);
    // The code lives only in this window: drop the mutation's copy as well.
    reveal.reset();
  };

  return (
    <Card className="mb-5 p-0">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">Ready for a code</h2>
          <p className="text-xs text-muted-foreground">
            Approved requests and exams assigned directly. One code covers every exam listed for the
            person. It works once and must be used within 15 minutes.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search people ready for a code"
            placeholder="Search by name"
            className="pl-9"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      <QueryState query={ready} subject="people ready for a code">
        {(result) =>
          result.data.length === 0 ? (
            <div className="p-4">
              <Empty
                title={searching ? "No one matches this search" : "No exams waiting for a code"}
              >
                {searching
                  ? "Check the spelling or clear the search."
                  : "When HR approves a request or assigns an exam, the person appears here."}
              </Empty>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Exams ready</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.data.map((person) => (
                    <TableRow key={person.employee_id}>
                      <TableCell className="font-medium">
                        {person.name}
                        {person.team ? (
                          <div className="text-xs font-normal text-muted-foreground">
                            {person.team}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <ul className="asm-exam-titles">
                          {person.exams.map((exam) => (
                            <li key={exam.request_id}>
                              {exam.title}
                              {exam.exit_exempt || (exam.exit_limit ?? null) !== null ? (
                                <div>
                                  <ExitExemptionControl
                                    target={{
                                      requestId: exam.request_id,
                                      person: person.name,
                                      exam: exam.title,
                                      exempt: Boolean(exam.exit_exempt),
                                    }}
                                  />
                                </div>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {person.active_code_expires_at
                          ? `Unused code until ${formatWhen(person.active_code_expires_at)}`
                          : "No code yet"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          loading={reveal.isPending && reveal.variables === person.employee_id}
                          disabled={reveal.isPending}
                          onClick={() =>
                            person.active_code_expires_at ? setReplacing(person) : doReveal(person)
                          }
                        >
                          <KeyRound className="h-4 w-4" /> Reveal code
                          <span className="sr-only"> for {person.name}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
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

      {replacing ? (
        <Dialog open onOpenChange={(open) => (!open ? setReplacing(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Replace {replacing.name}'s unused code?</DialogTitle>
              <DialogDescription>
                The code revealed earlier stops working at once. The new code covers every exam
                ready for {replacing.name} now.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReplacing(null)}>
                Keep the current code
              </Button>
              <Button loading={reveal.isPending} onClick={() => doReveal(replacing)}>
                Reveal a new code
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {shown ? (
        <Dialog open onOpenChange={(open) => (!open ? hide() : undefined)}>
          <DialogContent className="max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Exam code for {shown.person.name}</DialogTitle>
              <DialogDescription>
                {shown.person.name} opens {EXAM_PATH} in any browser, signs in with their Khaliduo
                email and password, then types this code.
              </DialogDescription>
            </DialogHeader>
            <CodePlate
              code={shown.code.code}
              expiresAt={shown.code.expires_at}
              ttlMs={EXAM_CODE_TTL_MS}
            />
            <div className="text-sm">
              <p className="font-medium">
                This code opens {examCountText(shown.code.exams.length)}:
              </p>
              <ul className="asm-exam-titles mt-1" aria-label="Exams this code opens">
                {shown.code.exams.map((exam) => (
                  <li key={exam.request_id}>{exam.title}</li>
                ))}
              </ul>
            </div>
            <ul className="grid gap-1 text-sm text-muted-foreground">
              <li>
                It works once, only for {shown.person.name}, and must be entered within 15 minutes.
              </li>
              <li>Exams made ready after now are not on it; they need a new code.</li>
              <li>This window shows the code once. If it's lost or expires, reveal a new one.</li>
            </ul>
            <DialogFooter>
              <Button onClick={hide}>Done, hide the code</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

function OpenSessions() {
  const [page, setPage] = useState(1);
  const sessions = useActiveExamSessions(page);
  const close = useCloseExamSession();
  const [closing, setClosing] = useState<ActiveExamSession | null>(null);
  const dismiss = () => {
    setClosing(null);
    close.reset();
  };

  const doClose = (session: ActiveExamSession) =>
    close.mutate(session.session_id, {
      onSuccess: () => {
        toast.success(`${session.name}'s exam session is closed.`);
        setClosing(null);
      },
    });

  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Open exam sessions</h2>
        <p className="text-xs text-muted-foreground">
          People signed in at the exam link now. Each person has one session: signing in again ends
          the older one.
        </p>
      </div>
      <QueryState query={sessions} subject="exam sessions">
        {(result) =>
          result.data.length === 0 ? (
            <div className="p-4">
              <Empty title="No one is signed in to take an exam" />
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead>Exams left</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead>Taking now</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.data.map((session) => (
                    <TableRow key={session.session_id}>
                      <TableCell className="font-medium">
                        {session.name}
                        <div className="text-xs font-normal text-muted-foreground">
                          {sessionPersonText(session.person)}
                        </div>
                        {session.person === "employee" ? <AccessLine session={session} /> : null}
                      </TableCell>
                      <TableCell className="text-sm">{examsLeftText(session.exams_left)}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {formatWhen(session.started_at)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {session.running ? (
                          <>
                            {session.running.title}
                            <div className="text-xs text-muted-foreground">
                              Ends {formatWhen(session.running.deadline)}
                            </div>
                          </>
                        ) : session.ready ? (
                          <>
                            {session.ready.title}
                            <div className="text-xs text-muted-foreground">Opened, not started</div>
                            {session.ready.exit_exempt || session.ready.exit_limit !== null ? (
                              <ExitExemptionControl
                                target={{
                                  attemptId: session.ready.attempt_id,
                                  person: session.name,
                                  exam: session.ready.title,
                                  exempt: session.ready.exit_exempt,
                                }}
                              />
                            ) : null}
                          </>
                        ) : (
                          <span className="text-muted-foreground">No exam open</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setClosing(session)}>
                          <XCircle className="h-4 w-4" /> Close session
                          <span className="sr-only"> of {session.name}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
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

      {closing ? (
        <Dialog open onOpenChange={(open) => (!open ? dismiss() : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Close {closing.name}'s exam session?</DialogTitle>
              <DialogDescription>
                {closing.name} is signed out of the exam page now. Their Khaliduo account is not
                affected.
              </DialogDescription>
            </DialogHeader>
            <ul className="grid gap-1 text-sm text-muted-foreground">
              {closing.person === "employee" ? (
                <li>Their code's exam list ends too. To go on, they need a new code from HR.</li>
              ) : (
                <li>They can sign in again with the same email and password.</li>
              )}
              {closing.running ? (
                <li>
                  {closing.running.title} keeps its saved answers and its deadline, and is submitted
                  at {formatWhen(closing.running.deadline)} if it isn't submitted before.
                </li>
              ) : null}
            </ul>
            {close.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(close.error, "Couldn't close the session.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={dismiss}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={close.isPending}
                onClick={() => doClose(closing)}
              >
                Close session
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
