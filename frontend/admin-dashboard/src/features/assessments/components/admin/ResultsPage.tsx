import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileText, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { AttemptResult, OpenTrackResult, ResultsGrid } from "../../model/contracts";
import { has } from "../../model/admin-access";
import { KIND_TEXT } from "../../model/admin-labels";
import { CELL_TEXT, formatScore, shapeGrid } from "../../model/admin-results";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage, useEmployeeOptions, useTeamOptions } from "../../queries/admin-common";
import {
  useDeleteAttempt,
  useReleaseHeldResult,
  useResults,
  useResultsGrid,
} from "../../queries/admin-exams";
import { useSubjects } from "../../queries/admin-bank";
import { AssessmentsPage, Badge, Empty, Pager, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";

const ALL = "all";

export function ResultsPage() {
  const access = useAssessmentAccess().data;
  const isHr = has(access, "assessments.results.all");
  return (
    <AssessmentsPage
      title="Results"
      description={
        isHr
          ? "Exam results and submitted questionnaires and conduct papers for every employee. Correct answers are never shown here."
          : "Exam scores for your teams only. Questionnaire answers are private to HR."
      }
    >
      <Tabs defaultValue="grid">
        <TabsList className="mb-3">
          <TabsTrigger value="grid">Team grid</TabsTrigger>
          <TabsTrigger value="list">{isHr ? "All results" : "Exam results"}</TabsTrigger>
        </TabsList>
        <TabsContent value="grid">
          <TeamGrid isHr={isHr} />
        </TabsContent>
        <TabsContent value="list">
          <ResultsList isHr={isHr} />
        </TabsContent>
      </Tabs>
    </AssessmentsPage>
  );
}

function TeamPicker({
  value,
  onChange,
  allowAll,
}: {
  value: string;
  onChange: (value: string) => void;
  allowAll: boolean;
}) {
  const teams = useTeamOptions();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Team" className="w-56">
        <SelectValue placeholder={teams.isPending ? "Loading teams…" : "Choose a team"} />
      </SelectTrigger>
      <SelectContent>
        {allowAll ? <SelectItem value={ALL}>All teams</SelectItem> : null}
        {(teams.data ?? []).map((team) => (
          <SelectItem key={team.id} value={team.id}>
            {team.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TeamGrid({ isHr }: { isHr: boolean }) {
  const access = useAssessmentAccess().data;
  const [teamId, setTeamId] = useState(() => access?.leader_team_ids[0] ?? "");
  const [subjectId, setSubjectId] = useState(ALL);
  const subjects = useSubjects();
  const grid = useResultsGrid(
    { team_id: teamId || undefined, subject_id: subjectId === ALL ? undefined : subjectId },
    Boolean(teamId),
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <TeamPicker value={teamId} onChange={setTeamId} allowAll={false} />
        <Select value={subjectId} onValueChange={setSubjectId}>
          <SelectTrigger aria-label="Subject" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All subjects</SelectItem>
            {(subjects.data ?? []).map((subject) => (
              <SelectItem key={subject.id} value={subject.id}>
                {subject.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!teamId ? (
        <Empty title="Choose a team">
          The grid shows each member against every subject and level.
        </Empty>
      ) : (
        <QueryState query={grid} subject="the team grid">
          {(data) => <GridTable data={data} linkProfiles={isHr} />}
        </QueryState>
      )}
    </>
  );
}

function GridTable({ data, linkProfiles }: { data: ResultsGrid; linkProfiles: boolean }) {
  const shaped = shapeGrid(data);
  if (shaped.rows.length === 0 || shaped.groups.length === 0)
    return <Empty title="No levelled exams for this team yet" />;
  return (
    <Card className="p-0">
      <Table className="asm-grid">
        <caption className="sr-only">Team members by subject and level</caption>
        <TableHeader>
          <TableRow>
            <TableHead rowSpan={2}>Member</TableHead>
            {shaped.groups.map((group) => (
              <TableHead key={group.key} colSpan={group.columns.length} data-group scope="colgroup">
                {group.subject}
              </TableHead>
            ))}
          </TableRow>
          <TableRow>
            {shaped.groups.flatMap((group) =>
              group.columns.map((column) => (
                <TableHead key={column.instrument_id} scope="col" className="text-center">
                  {column.level ? `L${column.level}` : "—"}
                  <div className="text-[10px] font-normal text-muted-foreground">
                    {shaped.totals[column.instrument_id].passed}/{shaped.rows.length} passed
                  </div>
                </TableHead>
              )),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shaped.rows.map((row) => (
            <TableRow key={row.employee.id}>
              <TableCell scope="row">
                {linkProfiles ? (
                  <Link
                    to="/employees/$employeeId"
                    params={{ employeeId: row.employee.id }}
                    className="font-medium hover:underline"
                  >
                    {row.employee.name}
                  </Link>
                ) : (
                  <span className="font-medium">{row.employee.name}</span>
                )}
              </TableCell>
              {row.cells.map(({ instrument_id, cell, tone }) => (
                <TableCell key={instrument_id} className="text-center">
                  <span
                    className="asm-cell"
                    data-tone={tone}
                    title={`${CELL_TEXT[tone]}${cell && cell.attempts > 1 ? `, ${cell.attempts} attempts` : ""}`}
                  >
                    {tone === "none"
                      ? "·"
                      : tone === "pending"
                        ? "…"
                        : formatScore(cell?.score_total)}
                    <span className="sr-only"> {CELL_TEXT[tone]}</span>
                  </span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="flex flex-wrap gap-4 px-4 py-3 text-xs text-muted-foreground">
        <span>
          <span className="asm-cell" data-tone="passed">
            8.5
          </span>{" "}
          passed
        </span>
        <span>
          <span className="asm-cell" data-tone="not_yet">
            6.0
          </span>{" "}
          not yet
        </span>
        <span>
          <span className="asm-cell" data-tone="pending">
            …
          </span>{" "}
          awaiting result
        </span>
        <span>
          <span className="asm-cell" data-tone="none">
            ·
          </span>{" "}
          not taken
        </span>
      </p>
    </Card>
  );
}

function ResultsList({ isHr }: { isHr: boolean }) {
  const [teamId, setTeamId] = useState(ALL);
  const [employeeId, setEmployeeId] = useState(ALL);
  // Leaders always get exam results of their own teams only (server-scoped).
  const [kind, setKind] = useState(ALL);
  const [page, setPage] = useState(1);
  const employees = useEmployeeOptions();
  const results = useResults({
    team_id: teamId === ALL ? undefined : teamId,
    employee_id: employeeId === ALL ? undefined : employeeId,
    kind: kind === ALL ? undefined : kind,
    page,
  });
  const visibleEmployees = (employees.data ?? []).filter(
    (employee) => teamId === ALL || employee.teamIds.includes(teamId),
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <TeamPicker
          value={teamId}
          allowAll
          onChange={(value) => {
            setTeamId(value);
            setEmployeeId(ALL);
            setPage(1);
          }}
        />
        <Select
          value={employeeId}
          onValueChange={(value) => {
            setEmployeeId(value);
            setPage(1);
          }}
        >
          <SelectTrigger aria-label="Employee" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All employees</SelectItem>
            {visibleEmployees.map((employee) => (
              <SelectItem key={employee.id} value={employee.id}>
                {employee.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {isHr ? (
          <Select
            value={kind}
            onValueChange={(value) => {
              setKind(value);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Kind" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All kinds</SelectItem>
              {Object.entries(KIND_TEXT)
                .filter(([value]) => RESULT_KINDS.includes(value))
                .map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      <Card className="p-0">
        <QueryState query={results} subject="results">
          {(result) =>
            result.data.length === 0 ? (
              <div className="p-4">
                <Empty title="No results match these filters" />
              </div>
            ) : (
              <>
                <ResultsTable
                  rows={result.data}
                  showEmployee
                  linkProfiles={isHr}
                  canDelete={isHr}
                />
                <div className="px-4 pb-3">
                  <Pager meta={result.meta} onPage={setPage} />
                </div>
              </>
            )
          }
        </QueryState>
      </Card>
    </>
  );
}

/** Kinds that can have a result row: exams, and HR-only questionnaires and conduct papers. */
const RESULT_KINDS: string[] = ["exam", "reasoning", "conduct", "questionnaire"];

type ResultRowData = AttemptResult | OpenTrackResult;

export function ResultsTable({
  rows,
  showEmployee,
  linkProfiles,
  canDelete = false,
}: {
  rows: ResultRowData[];
  showEmployee: boolean;
  linkProfiles: boolean;
  /** HR only: erase an attempt's answers and result. Leaders never get this. */
  canDelete?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ResultRowData | null>(null);
  const release = useReleaseHeldResult();
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            {showEmployee ? <TableHead>Employee</TableHead> : null}
            <TableHead>Assessment</TableHead>
            <TableHead>Submitted</TableHead>
            <TableHead className="text-right">Score</TableHead>
            <TableHead>Outcome</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <ResultRow
              key={row.attempt_id}
              row={row}
              showEmployee={showEmployee}
              linkProfiles={linkProfiles}
              open={open === row.attempt_id}
              toggle={() => setOpen(open === row.attempt_id ? null : row.attempt_id)}
              onDelete={canDelete ? () => setDeleting(row) : undefined}
              onRelease={
                canDelete && row.state === "held_for_review" && row.track === "exam"
                  ? () =>
                      release.mutate({
                        attemptId: row.attempt_id,
                        revision: (row as AttemptResult).revision ?? 1,
                      })
                  : undefined
              }
              releasing={release.isPending && release.variables?.attemptId === row.attempt_id}
            />
          ))}
        </TableBody>
      </Table>
      {release.isError ? (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          The result could not be released. Refresh and try again.
        </p>
      ) : null}
      {deleting ? <DeleteAttemptDialog row={deleting} close={() => setDeleting(null)} /> : null}
    </>
  );
}

function DeleteAttemptDialog({ row, close }: { row: ResultRowData; close: () => void }) {
  const remove = useDeleteAttempt();
  const submit = () =>
    remove.mutate(row.attempt_id, {
      onSuccess: () => {
        toast.success("Answers and result deleted.");
        close();
      },
    });
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {row.employee.name}'s answers and result?</DialogTitle>
          <DialogDescription>
            {row.exam.title} ({row.exam.code}), submitted {formatDay(row.submitted_at)}. This erases
            the answers and the result for good. It cannot be undone. The deletion is recorded in
            the audit log without its content.
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(remove.error, "Couldn't delete the attempt.")}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Keep it
          </Button>
          <Button variant="destructive" loading={remove.isPending} onClick={submit}>
            Delete for good
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultRow({
  row,
  showEmployee,
  linkProfiles,
  open,
  toggle,
  onDelete,
  onRelease,
  releasing = false,
}: {
  row: ResultRowData;
  showEmployee: boolean;
  linkProfiles: boolean;
  open: boolean;
  toggle: () => void;
  onDelete?: () => void;
  /** HR only, for a result held for review. */
  onRelease?: () => void;
  releasing?: boolean;
}) {
  const hasDetail = row.sections.length > 0 || Boolean(row.feedback);
  return (
    <>
      <TableRow>
        {showEmployee ? (
          <TableCell>
            {linkProfiles ? (
              <Link
                to="/employees/$employeeId"
                params={{ employeeId: row.employee.id }}
                className="font-medium hover:underline"
              >
                {row.employee.name}
              </Link>
            ) : (
              <span className="font-medium">{row.employee.name}</span>
            )}
          </TableCell>
        ) : null}
        <TableCell>
          <div>{row.exam.title}</div>
          <div className="text-xs text-muted-foreground">
            {row.exam.code}, {KIND_TEXT[row.exam.kind].toLowerCase()}
            {row.exam.level ? `, level ${row.exam.level}` : ""}
          </div>
        </TableCell>
        <TableCell className="text-sm">{formatDay(row.submitted_at)}</TableCell>
        <TableCell className="text-right font-mono-numeric">
          {row.state === "released" || row.state === "held_for_review"
            ? `${formatScore(row.score_total)} / 10`
            : "—"}
          {row.track === "exam" && row.marked_by_ai ? (
            <span className="asm-ai-tag asm-ai-tag-block">Marked by AI</span>
          ) : null}
        </TableCell>
        <TableCell>
          <div className="flex items-center gap-2">
            {row.state === "submitted" ? (
              <Badge status="complete" label="Submitted" />
            ) : row.state === "awaiting_marking" ? (
              <Badge status="needs_review" label="Awaiting marking" />
            ) : row.state === "held_for_review" ? (
              <>
                <Badge status="needs_review" label="Held for HR review" />
                {onRelease ? (
                  <Button size="sm" variant="outline" onClick={onRelease} disabled={releasing}>
                    {releasing ? "Releasing…" : "Release result"}
                  </Button>
                ) : null}
              </>
            ) : row.passed === null ? (
              <Badge status="complete" label="Released" />
            ) : row.passed ? (
              <Badge status="approved" label={`Passed (pass mark ${row.pass_mark})`} />
            ) : (
              <Badge status="pending" label={`Not yet (pass mark ${row.pass_mark})`} />
            )}
            {hasDetail ? (
              <button
                type="button"
                className="text-xs underline"
                aria-expanded={open}
                onClick={toggle}
              >
                {open ? "Hide sections" : "Sections"}
              </button>
            ) : null}
            {row.track === "exam" ? (
              <Link
                to="/assessments/results/answers/$attemptId"
                params={{ attemptId: row.attempt_id }}
                className="inline-flex items-center gap-1 text-xs font-medium underline"
                aria-label={`Answers of ${row.employee.name} for ${row.exam.code}`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" /> Answers
              </Link>
            ) : null}
            {onDelete ? (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={onDelete}
                aria-label={`Delete ${row.employee.name}'s answers and result for ${row.exam.code}`}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow>
          <TableCell colSpan={showEmployee ? 5 : 4} className="bg-muted/40">
            {row.sections.length > 0 ? (
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {row.sections.map((section) => (
                  <li key={section.name} className="flex justify-between gap-3">
                    <span>{section.name}</span>
                    <span className="font-mono-numeric">{formatScore(section.score)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {row.feedback ? (
              <p className="mt-2 whitespace-pre-wrap text-sm">{row.feedback}</p>
            ) : null}
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}
