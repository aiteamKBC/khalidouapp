import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Copy, Pencil, Plus } from "lucide-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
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
import { Checkbox } from "@/components/ui/checkbox";
import type { AssessmentKind, BankRow, Subject, Track } from "../../model/contracts";
import type { BankFilters } from "../../model/admin-types";
import { has } from "../../model/admin-access";
import {
  KIND_TEXT,
  TEST_STATE_TEXT as STATE_TEXT,
  TEST_STATE_TONE as STATE_TONE,
  TRACK_TEXT,
} from "../../model/admin-labels";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage } from "../../queries/admin-common";
import { useBank, useCreateTest, useSubjectActions, useSubjects } from "../../queries/admin-bank";
import { CODE_PATTERN, CopyTestDialog } from "./CopyTestDialog";
import { AssessmentsPage, Badge, Empty, Field, Pager, QueryState, RtlText } from "./AdminParts";
import { formatDay, useDebounced } from "./admin-ui";
import type { BankRowWithAudience } from "../../model/assignments";
import { familyChoice } from "../../model/questionnaire-settings";
import { SCHEDULE_LIMITS, untickable, type FormTest } from "../../model/schedules";
import { assignEn } from "../../i18n/questionnaires-assign-en";
import { BankSelection } from "../questionnaires/assign/BankSelection";
import { useAssignStrings } from "../questionnaires/assign/strings";

const formTest = (row: BankRow): FormTest => ({
  id: row.instrument_id,
  code: row.code,
  title: row.title,
  itemCount: row.item_count,
  state: row.state,
  track: row.track,
  once: false,
});

/** Active rules joined by the server ("Not assigned" when none). */
function AudiencePhrase({ row }: { row: BankRowWithAudience }) {
  if (row.kind === "staff_survey") return <>Everyone</>;
  if (!row.audience_phrase) return <span className="text-muted-foreground">—</span>;
  return row.audience_phrase === "Not assigned" ? (
    <span className="text-muted-foreground">Not assigned</span>
  ) : (
    <>{row.audience_phrase}</>
  );
}

/** Spec 024: where a questionnaire's results are shown; empty for exams. */
function FamilyName({ row }: { row: BankRowWithAudience }) {
  const name =
    assignEn.family.short[
      familyChoice({ family: row.family ?? null, family_group: row.family_group ?? null })
    ];
  return name ? <>{name}</> : <span className="text-muted-foreground">None</span>;
}

function TickCell({
  row,
  why,
  on,
  full,
  onChange,
}: {
  row: BankRow;
  why: ReturnType<typeof untickable>;
  on: boolean;
  full: boolean;
  onChange: (on: boolean) => void;
}) {
  const { t } = useAssignStrings();
  const reason = why ? t.bar.why[why] : full && !on ? t.bar.full(SCHEDULE_LIMITS.tests) : undefined;
  return (
    <span title={reason}>
      <Checkbox
        aria-label={reason ? `${t.bar.tick(row.title)}. ${reason}` : t.bar.tick(row.title)}
        checked={on}
        disabled={Boolean(reason)}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
    </span>
  );
}

const ANY = "any";
const initialFilters: BankFilters = {
  search: "",
  subject_id: "",
  level: "",
  track: "",
  kind: "",
  state: "",
  mine: false,
  page: 1,
};

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
      <SelectTrigger aria-label={label} className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>Any {label.toLowerCase()}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function BankPage() {
  const access = useAssessmentAccess().data;
  const [filters, setFilters] = useState<BankFilters>(initialFilters);
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText, 300);
  const [creating, setCreating] = useState(false);
  const bank = useBank({ ...filters, search });
  const subjects = useSubjects();
  const [copying, setCopying] = useState<BankRow | null>(null);
  const navigate = useNavigate();
  const { t } = useAssignStrings();
  // Kept across pages and filters, so tests from several pages go out together.
  const [ticked, setTicked] = useState<FormTest[]>([]);
  const tick = (rows: BankRow[], on: boolean) =>
    setTicked((current) => {
      const ids = new Set(rows.map((row) => row.instrument_id));
      const rest = current.filter((test) => !ids.has(test.id));
      return on ? [...rest, ...rows.map(formTest)].slice(0, SCHEDULE_LIMITS.tests) : rest;
    });
  const tickedIds = new Set(ticked.map((test) => test.id));
  const full = ticked.length >= SCHEDULE_LIMITS.tests;
  const canCreate = has(access, "assessments.bank.create");
  const canCopy = has(access, "assessments.bank.copy");
  const set = (patch: Partial<BankFilters>) =>
    setFilters((current) => ({ ...current, page: 1, ...patch }));

  return (
    <AssessmentsPage
      title="Test bank"
      description={
        access?.is_hr
          ? "Every test in the company. New and imported tests start as drafts; publish after previewing them as an employee would."
          : "The tests you wrote. New and imported tests start as drafts; publish after previewing them as an employee would."
      }
      actions={
        canCreate ? (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New test
          </Button>
        ) : null
      }
    >
      <Tabs defaultValue="tests">
        <TabsList className="mb-3">
          <TabsTrigger value="tests">Tests</TabsTrigger>
          <TabsTrigger value="subjects">Subjects and levels</TabsTrigger>
        </TabsList>
        <TabsContent value="tests">
          <Card className="mb-3 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-60"
                placeholder="Search title or code"
                aria-label="Search tests"
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                  set({ search: event.target.value });
                }}
              />
              <FilterSelect
                label="Subject"
                value={filters.subject_id}
                onChange={(subject_id) => set({ subject_id })}
                options={(subjects.data ?? []).map((subject) => ({
                  value: subject.id,
                  label: subject.name,
                }))}
              />
              <FilterSelect
                label="Level"
                value={filters.level}
                onChange={(level) => set({ level })}
                options={[1, 2, 3, 4, 5, 6].map((level) => ({
                  value: String(level),
                  label: `Level ${level}`,
                }))}
              />
              <FilterSelect
                label="Track"
                value={filters.track}
                onChange={(track) => set({ track: track as BankFilters["track"] })}
                options={Object.entries(TRACK_TEXT).map(([value, label]) => ({ value, label }))}
              />
              <FilterSelect
                label="Kind"
                value={filters.kind}
                onChange={(kind) => set({ kind: kind as BankFilters["kind"] })}
                options={Object.entries(KIND_TEXT).map(([value, label]) => ({ value, label }))}
              />
              <FilterSelect
                label="State"
                value={filters.state}
                onChange={(state) => set({ state: state as BankFilters["state"] })}
                options={Object.entries(STATE_TEXT).map(([value, label]) => ({ value, label }))}
              />
              {access?.is_hr ? (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={filters.mine}
                    onCheckedChange={(checked) => set({ mine: checked === true })}
                  />
                  Written by me
                </label>
              ) : null}
            </div>
          </Card>
          <BankSelection tests={ticked} clear={() => setTicked([])} />
          <Card className="p-0">
            <QueryState query={bank} subject="the test bank">
              {(result) => {
                const tickable = result.data.filter((row) => !untickable(access, row));
                const pageTicked = tickable.filter((row) => tickedIds.has(row.instrument_id));
                return result.data.length === 0 ? (
                  <div className="p-4">
                    <Empty
                      title={
                        access?.is_hr
                          ? "No tests match these filters"
                          : "You have no tests here yet"
                      }
                    >
                      {canCreate ? "Create a test or import one from Excel or Word." : null}
                    </Empty>
                  </div>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-8">
                            <Checkbox
                              aria-label={t.bar.tickPage}
                              disabled={tickable.length === 0 || (full && pageTicked.length === 0)}
                              checked={
                                pageTicked.length === 0
                                  ? false
                                  : pageTicked.length === tickable.length || "indeterminate"
                              }
                              onCheckedChange={(checked) => tick(tickable, checked === true)}
                            />
                          </TableHead>
                          <TableHead>Test</TableHead>
                          <TableHead>Subject / level</TableHead>
                          <TableHead>Track</TableHead>
                          <TableHead>{assignEn.family.column}</TableHead>
                          <TableHead>Who gets it</TableHead>
                          <TableHead>State</TableHead>
                          <TableHead>Author</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {result.data.map((row) => (
                          <TableRow key={row.instrument_id}>
                            <TableCell>
                              <TickCell
                                row={row}
                                why={untickable(access, row)}
                                on={tickedIds.has(row.instrument_id)}
                                full={full}
                                onChange={(on) => tick([row], on)}
                              />
                            </TableCell>
                            <TableCell>
                              <Link
                                to="/assessments/bank/$instrumentId"
                                params={{ instrumentId: row.instrument_id }}
                                className="font-medium hover:underline"
                              >
                                {row.title}
                              </Link>
                              <div className="text-xs text-muted-foreground">
                                {row.code}, {KIND_TEXT[row.kind].toLowerCase()}, {row.item_count}{" "}
                                {row.item_count === 1 ? "question" : "questions"}
                              </div>
                            </TableCell>
                            <TableCell className="text-sm">
                              {row.subject?.name ?? (
                                <span className="text-muted-foreground">No subject</span>
                              )}
                              {row.level ? (
                                <span className="text-muted-foreground">, level {row.level}</span>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-sm">{TRACK_TEXT[row.track]}</TableCell>
                            <TableCell className="text-sm">
                              <FamilyName row={row} />
                            </TableCell>
                            <TableCell className="max-w-xs text-sm">
                              <AudiencePhrase row={row} />
                            </TableCell>
                            <TableCell>
                              <Badge status={STATE_TONE[row.state]} label={STATE_TEXT[row.state]} />
                              {row.has_draft ? (
                                <div className="mt-0.5 text-xs text-muted-foreground">
                                  New draft waiting to be published
                                </div>
                              ) : null}
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                Updated {formatDay(row.updated_at)}
                              </div>
                            </TableCell>
                            <TableCell className="text-sm">{row.author?.name ?? "—"}</TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex gap-2">
                                <Button size="sm" variant="outline" asChild>
                                  <Link
                                    to="/assessments/bank/$instrumentId"
                                    params={{ instrumentId: row.instrument_id }}
                                  >
                                    <Pencil className="h-4 w-4" /> {row.can_edit ? "Edit" : "View"}
                                  </Link>
                                </Button>
                                {canCopy && !row.content_withheld ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setCopying(row)}
                                    title={
                                      row.can_edit
                                        ? "Copy into a new draft"
                                        : "You can't edit this test; copy it to make your own version"
                                    }
                                  >
                                    <Copy className="h-4 w-4" /> Copy
                                  </Button>
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <div className="px-4 pb-3">
                      <Pager
                        meta={result.meta}
                        onPage={(page) => setFilters((current) => ({ ...current, page }))}
                      />
                    </div>
                  </>
                );
              }}
            </QueryState>
          </Card>
        </TabsContent>
        <TabsContent value="subjects">
          <SubjectsPanel canWrite={canCreate || has(access, "assessments.subjects.manage")} />
        </TabsContent>
      </Tabs>
      {copying ? (
        <CopyTestDialog
          source={copying}
          close={() => setCopying(null)}
          copied={(detail) => {
            setCopying(null);
            toast.success(`Copied as a new draft: ${detail.code}.`);
            void navigate({
              to: "/assessments/bank/$instrumentId",
              params: { instrumentId: detail.instrument_id },
            });
          }}
        />
      ) : null}
      {creating ? (
        <CreateDialog
          subjects={subjects.data ?? []}
          close={() => setCreating(false)}
          created={(id) =>
            void navigate({ to: "/assessments/bank/$instrumentId", params: { instrumentId: id } })
          }
        />
      ) : null}
    </AssessmentsPage>
  );
}

function CreateDialog({
  subjects,
  close,
  created,
}: {
  subjects: Subject[];
  close: () => void;
  created: (id: string) => void;
}) {
  const create = useCreateTest();
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [track, setTrack] = useState<Track>("exam");
  const [kind, setKind] = useState<AssessmentKind>("exam");
  const [subjectId, setSubjectId] = useState("");
  const [level, setLevel] = useState("");
  const codeError =
    code && !CODE_PATTERN.test(code)
      ? "Capital letters, digits, - and _ only, starting with a letter."
      : null;
  const ready = CODE_PATTERN.test(code) && title.trim().length > 0;
  const submit = () =>
    create.mutate(
      {
        code,
        title: title.trim(),
        track,
        assessment_kind: kind,
        subject_id: subjectId || null,
        level: level ? Number(level) : null,
      },
      {
        onSuccess: (detail) => {
          toast.success("Draft created.");
          close();
          created(detail.instrument_id);
        },
      },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New test</DialogTitle>
          <DialogDescription>
            You become its author. You can change everything except the code later.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Code" htmlFor="new-code" error={codeError} hint="For example PYS-02">
            <Input
              id="new-code"
              value={code}
              maxLength={40}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </Field>
          <Field label="Title" htmlFor="new-title">
            <Input
              id="new-title"
              value={title}
              maxLength={240}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="Where it is taken">
            <Select value={track} onValueChange={(value) => setTrack(value as Track)}>
              <SelectTrigger aria-label="Track">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TRACK_TEXT).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Kind">
            <Select value={kind} onValueChange={(value) => setKind(value as AssessmentKind)}>
              <SelectTrigger aria-label="Kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(KIND_TEXT).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Subject">
            <Select
              value={subjectId || ANY}
              onValueChange={(value) => setSubjectId(value === ANY ? "" : value)}
            >
              <SelectTrigger aria-label="Subject">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>No subject</SelectItem>
                {subjects
                  .filter((subject) => subject.is_active)
                  .map((subject) => (
                    <SelectItem key={subject.id} value={subject.id}>
                      {subject.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Level">
            <Select
              value={level || ANY}
              onValueChange={(value) => setLevel(value === ANY ? "" : value)}
            >
              <SelectTrigger aria-label="Level">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>No level</SelectItem>
                {[1, 2, 3, 4, 5, 6].map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    Level {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        {create.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(create.error, "Couldn't create the test.")}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!ready} loading={create.isPending} onClick={submit}>
            Create draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SubjectsPanel({ canWrite }: { canWrite: boolean }) {
  const subjects = useSubjects();
  const actions = useSubjectActions();
  const [editing, setEditing] = useState<{
    subject: Subject | null;
    code: string;
    name: string;
    name_ar: string;
  } | null>(null);
  const save = () => {
    if (!editing) return;
    const done = { onSuccess: () => setEditing(null) };
    if (editing.subject)
      actions.update.mutate(
        {
          id: editing.subject.id,
          body: {
            name: editing.name.trim(),
            name_ar: editing.name_ar.trim(),
            expected_revision: editing.subject.revision,
          },
        },
        done,
      );
    else
      actions.create.mutate(
        { code: editing.code, name: editing.name.trim(), name_ar: editing.name_ar.trim() },
        done,
      );
  };
  const saveError = actions.create.error ?? actions.update.error;
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">Subjects</h2>
          <p className="text-xs text-muted-foreground">
            A subject groups levels 1 to 6. Set a test's level in its editor; passing level N
            unlocks N+1.
          </p>
        </div>
        {canWrite ? (
          <Button
            size="sm"
            onClick={() => setEditing({ subject: null, code: "", name: "", name_ar: "" })}
          >
            <Plus className="h-4 w-4" /> Add subject
          </Button>
        ) : null}
      </div>
      <QueryState query={subjects} subject="subjects">
        {(rows) =>
          rows.length === 0 ? (
            <div className="p-4">
              <Empty title="No subjects yet">Add one, such as Python or AI.</Empty>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Arabic name</TableHead>
                  <TableHead>Status</TableHead>
                  {canWrite ? <TableHead className="text-right">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((subject) => (
                  <TableRow key={subject.id}>
                    <TableCell className="font-mono-numeric text-sm">{subject.code}</TableCell>
                    <TableCell className="font-medium">{subject.name}</TableCell>
                    <TableCell>
                      {subject.name_ar ? <RtlText>{subject.name_ar}</RtlText> : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        status={subject.is_active ? "active" : "inactive"}
                        label={subject.is_active ? "Active" : "Hidden"}
                      />
                    </TableCell>
                    {canWrite ? (
                      <TableCell className="text-right">
                        <div className="inline-flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditing({
                                subject,
                                code: subject.code,
                                name: subject.name,
                                name_ar: subject.name_ar,
                              })
                            }
                          >
                            Rename
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              actions.update.mutate(
                                {
                                  id: subject.id,
                                  body: {
                                    is_active: !subject.is_active,
                                    expected_revision: subject.revision,
                                  },
                                },
                                {
                                  onError: (error) =>
                                    toast.error(
                                      errorMessage(error, "Couldn't change the subject."),
                                    ),
                                },
                              )
                            }
                          >
                            {subject.is_active ? "Hide" : "Show"}
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        }
      </QueryState>
      {editing ? (
        <Dialog open onOpenChange={(open) => (!open ? setEditing(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editing.subject ? "Rename subject" : "Add subject"}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-3">
              {!editing.subject ? (
                <Field label="Code" htmlFor="subject-code" hint="Capital letters, for example PY">
                  <Input
                    id="subject-code"
                    value={editing.code}
                    maxLength={40}
                    onChange={(event) =>
                      setEditing({ ...editing, code: event.target.value.toUpperCase() })
                    }
                  />
                </Field>
              ) : null}
              <Field label="Name" htmlFor="subject-name">
                <Input
                  id="subject-name"
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                />
              </Field>
              <Field label="Arabic name" htmlFor="subject-name-ar">
                <Input
                  id="subject-name-ar"
                  dir="rtl"
                  lang="ar"
                  className="asm-rtl"
                  value={editing.name_ar}
                  onChange={(event) => setEditing({ ...editing, name_ar: event.target.value })}
                />
              </Field>
            </div>
            {saveError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(saveError, "Couldn't save the subject.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                disabled={
                  !editing.name.trim() || (!editing.subject && !CODE_PATTERN.test(editing.code))
                }
                loading={actions.create.isPending || actions.update.isPending}
                onClick={save}
              >
                Save subject
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
