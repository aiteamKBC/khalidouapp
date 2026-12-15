import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileDown, FileText, Trash2 } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
import { usePublishedTests, useSubjects } from "../../queries/admin-bank";
import { canExport, pageTickState, toggleTicked, type PageFilters } from "../../model/exports";
import { AssessmentsPage, Badge, Empty, Field, Pager, QueryState } from "./AdminParts";
import { ExportDialog } from "./ExportDialog";
import { ExportsPanel } from "./ExportsPanel";
import { formatDay, useDebounced } from "./admin-ui";

const ALL = "all";

export function ResultsPage() {
  const access = useAssessmentAccess().data;
  const isHr = has(access, "assessments.results.all");
  // Spec 018: HR and general admin only; leaders never see Export (the server refuses them too).
  const exporter = canExport(access);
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
          <ResultsList isHr={isHr} exporter={exporter} />
        </TabsContent>
      </Tabs>
      {exporter ? <ExportsPanel /> : null}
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

function ResultsList({ isHr, exporter }: { isHr: boolean; exporter: boolean }) {
  const [teamId, setTeamId] = useState(ALL);
  // Spec 018 export-only filters and ticked people (employee ids, kept across pages).
  const [exportFilters, setExportFilters] = useState<ExportOnlyFilters>(NO_EXPORT_FILTERS);
  const [ticked, setTicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const teams = useTeamOptions();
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
  // The bank is paged, so the test picker searches the server (title or code)
  // instead of listing one page; the chosen test's name is kept while searching.
  const [testSearch, setTestSearch] = useState("");
  const settledTestSearch = useDebounced(testSearch, 300);
  const tests = usePublishedTests("", exporter, settledTestSearch);
  const [pickedTest, setPickedTest] = useState<{ id: string; label: string } | null>(null);
  const testTitles = new Map(
    (tests.data?.data ?? []).map((row) => [row.instrument_id, `${row.title} (${row.code})`]),
  );
  if (pickedTest) testTitles.set(pickedTest.id, pickedTest.label);
  const pageFilters: PageFilters = { teamId, employeeId, ...exportFilters };
  const filterLines = [
    teamId !== ALL
      ? `team ${(teams.data ?? []).find((team) => team.id === teamId)?.name ?? "chosen"}`
      : null,
    employeeId !== ALL
      ? `employee ${visibleEmployees.find((row) => row.id === employeeId)?.name ?? "chosen"}`
      : null,
    ...exportFilterLines(exportFilters, (id) => testTitles.get(id)),
  ].filter((line): line is string => Boolean(line));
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
        {exporter ? (
          <div className="ms-auto flex items-center gap-2">
            {ticked.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                {ticked.length} ticked{" "}
                <button type="button" className="underline" onClick={() => setTicked([])}>
                  Clear
                </button>
              </span>
            ) : null}
            <Button onClick={() => setExporting(true)}>
              <FileDown className="h-4 w-4" /> Export
            </Button>
          </div>
        ) : null}
      </div>
      {exporter ? (
        <ExportFiltersRow
          value={exportFilters}
          onChange={setExportFilters}
          tests={tests.data?.data ?? []}
          testsLoading={tests.isPending}
          testsFailed={tests.isError}
          moreTests={(tests.data?.meta?.total ?? 0) > (tests.data?.data?.length ?? 0)}
          search={testSearch}
          onSearch={setTestSearch}
          picked={pickedTest}
          onPick={setPickedTest}
        />
      ) : null}
      {exporting ? (
        <ExportDialog
          source="results"
          ticked={ticked}
          filters={pageFilters}
          filterLines={filterLines}
          ignoredNote={
            kind !== ALL
              ? "The kind filter applies to the table only; the export covers every kind of released result."
              : undefined
          }
          close={() => setExporting(false)}
        />
      ) : null}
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
                  selection={
                    exporter
                      ? {
                          ticked,
                          toggle: (ids, on) =>
                            setTicked((current) => toggleTicked(current, ids, on)),
                        }
                      : undefined
                  }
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

// ---- spec 018 export filters ------------------------------------------------------

type ExportOnlyFilters = Required<
  Pick<PageFilters, "instrumentId" | "dateFrom" | "dateTo" | "personType" | "outcome">
>;

const NO_EXPORT_FILTERS: ExportOnlyFilters = {
  instrumentId: ALL,
  dateFrom: "",
  dateTo: "",
  personType: ALL,
  outcome: ALL,
};

function exportFilterLines(
  filters: ExportOnlyFilters,
  testTitle: (id: string) => string | undefined,
): (string | null)[] {
  return [
    filters.instrumentId !== ALL ? `test ${testTitle(filters.instrumentId) ?? "chosen"}` : null,
    filters.dateFrom ? `submitted from ${filters.dateFrom}` : null,
    filters.dateTo ? `submitted to ${filters.dateTo}` : null,
    filters.personType !== ALL
      ? filters.personType === "candidate"
        ? "candidates only"
        : "employees only"
      : null,
    filters.outcome !== ALL ? (filters.outcome === "pass" ? "passed only" : "not yet only") : null,
  ];
}

/**
 * Test, date range, person type and pass/not yet. The results list endpoint
 * doesn't take these, so they narrow the export only, and the row says so.
 */
function ExportFiltersRow({
  value,
  onChange,
  tests,
  testsLoading,
  testsFailed,
  moreTests,
  search,
  onSearch,
  picked,
  onPick,
}: {
  value: ExportOnlyFilters;
  onChange: (value: ExportOnlyFilters) => void;
  tests: { instrument_id: string; code: string; title: string; kind: string }[];
  testsLoading: boolean;
  testsFailed: boolean;
  moreTests: boolean;
  search: string;
  onSearch: (search: string) => void;
  picked: { id: string; label: string } | null;
  onPick: (picked: { id: string; label: string } | null) => void;
}) {
  const options = tests.filter((test) => test.kind !== "staff_survey");
  const set = (patch: Partial<ExportOnlyFilters>) => onChange({ ...value, ...patch });
  const used = Object.entries(value).some(
    ([key, entry]) => entry !== NO_EXPORT_FILTERS[key as keyof ExportOnlyFilters],
  );
  return (
    <fieldset className="mb-3 rounded-lg border border-dashed border-border px-3 pb-3 pt-1">
      <legend className="px-1 text-xs font-medium text-muted-foreground">
        Export filters (narrow the export only, not this table)
      </legend>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Find a test" htmlFor="export-test-search">
          <Input
            id="export-test-search"
            className="w-44"
            placeholder="Title or code"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
          />
        </Field>
        <Field label="Test" htmlFor="export-test">
          <Select
            value={value.instrumentId}
            onValueChange={(instrumentId) => {
              const row = options.find((test) => test.instrument_id === instrumentId);
              onPick(row ? { id: row.instrument_id, label: `${row.title} (${row.code})` } : null);
              set({ instrumentId });
            }}
          >
            <SelectTrigger id="export-test" className="w-56">
              <SelectValue placeholder={testsLoading ? "Loading tests…" : "All tests"}>
                {value.instrumentId !== ALL && picked?.id === value.instrumentId
                  ? picked.label
                  : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All tests</SelectItem>
              {picked &&
              value.instrumentId === picked.id &&
              !options.some((test) => test.instrument_id === picked.id) ? (
                <SelectItem value={picked.id}>{picked.label}</SelectItem>
              ) : null}
              {options.map((test) => (
                <SelectItem key={test.instrument_id} value={test.instrument_id}>
                  {test.title} ({test.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {testsFailed ? (
            <span className="text-xs text-destructive">Couldn't load tests. Search again.</span>
          ) : testsLoading ? null : options.length === 0 ? (
            <span className="text-xs text-muted-foreground">No published test matches.</span>
          ) : moreTests ? (
            <span className="text-xs text-muted-foreground">
              Showing the first {options.length}. Type a title or code to find others.
            </span>
          ) : null}
        </Field>
        <Field label="Submitted from" htmlFor="export-from">
          <Input
            id="export-from"
            type="date"
            className="w-40"
            value={value.dateFrom}
            max={value.dateTo || undefined}
            onChange={(event) => set({ dateFrom: event.target.value })}
          />
        </Field>
        <Field label="Submitted to" htmlFor="export-to">
          <Input
            id="export-to"
            type="date"
            className="w-40"
            value={value.dateTo}
            min={value.dateFrom || undefined}
            onChange={(event) => set({ dateTo: event.target.value })}
          />
        </Field>
        <Field label="Person type" htmlFor="export-person-type">
          <Select value={value.personType} onValueChange={(personType) => set({ personType })}>
            <SelectTrigger id="export-person-type" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Everyone</SelectItem>
              <SelectItem value="employee">Employees</SelectItem>
              <SelectItem value="candidate">Candidates</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Outcome" htmlFor="export-outcome">
          <Select value={value.outcome} onValueChange={(outcome) => set({ outcome })}>
            <SelectTrigger id="export-outcome" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any outcome</SelectItem>
              <SelectItem value="pass">Passed</SelectItem>
              <SelectItem value="not_yet">Not yet</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {used ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(NO_EXPORT_FILTERS)}>
            Clear export filters
          </Button>
        ) : null}
      </div>
    </fieldset>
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
  selection,
}: {
  rows: ResultRowData[];
  showEmployee: boolean;
  linkProfiles: boolean;
  /** HR only: erase an attempt's answers and result. Leaders never get this. */
  canDelete?: boolean;
  /** Spec 018, HR only: tick people for an export (a row ticks its person). */
  selection?: { ticked: string[]; toggle: (employeeIds: string[], on: boolean) => void };
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ResultRowData | null>(null);
  const release = useReleaseHeldResult();
  const pageIds = rows.map((row) => row.employee.id);
  const tickedSet = new Set(selection?.ticked ?? []);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            {selection ? (
              <TableHead className="w-10">
                <Checkbox
                  aria-label="Tick everyone on this page"
                  checked={pageTickState(selection.ticked, pageIds)}
                  onCheckedChange={(value) => selection.toggle(pageIds, value === true)}
                />
              </TableHead>
            ) : null}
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
              tick={
                selection
                  ? {
                      on: tickedSet.has(row.employee.id),
                      set: (on) => selection.toggle([row.employee.id], on),
                    }
                  : undefined
              }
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
  tick,
}: {
  row: ResultRowData;
  showEmployee: boolean;
  linkProfiles: boolean;
  tick?: { on: boolean; set: (on: boolean) => void };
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
      <TableRow data-state={tick?.on ? "selected" : undefined}>
        {tick ? (
          <TableCell>
            <Checkbox
              aria-label={`Tick ${row.employee.name} for export`}
              checked={tick.on}
              onCheckedChange={(value) => tick.set(value === true)}
            />
          </TableCell>
        ) : null}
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
          <TableCell colSpan={(showEmployee ? 5 : 4) + (tick ? 1 : 0)} className="bg-muted/40">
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
