import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Save, Send, Archive } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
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
import type { AssessmentKind, Language, Track } from "../../model/contracts";
import type { TestDetail, TestMetadataInput } from "../../model/admin-types";
import { has } from "../../model/admin-access";
import { blocking, draftProblems, normalizeItem } from "../../model/admin-editor";
import {
  KIND_TEXT,
  LEVELS,
  TEST_STATE_TEXT,
  TEST_STATE_TONE,
  TRACK_TEXT,
} from "../../model/admin-labels";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage, useTeamOptions } from "../../queries/admin-common";
import { useSubjects, useTest, useTestActions } from "../../queries/admin-bank";
import { AssessmentsPage, Badge, Field, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { AnswerKeysPanel } from "./AnswerKeysPanel";
import { ProblemList, TestItemsEditor, type DraftState } from "./TestItemsEditor";
import { PreviewPanel } from "./TestPreview";

const NONE = "none";

export function TestEditorPage({ instrumentId }: { instrumentId: string }) {
  const test = useTest(instrumentId);
  return (
    <AssessmentsPage
      title={test.data?.title ?? "Test editor"}
      description={
        test.data
          ? `${test.data.code}${test.data.author ? `, written by ${test.data.author.name}` : ""}`
          : undefined
      }
      actions={
        <Button variant="outline" asChild>
          <Link to="/assessments/bank">
            <ArrowLeft className="h-4 w-4" /> Test bank
          </Link>
        </Button>
      }
    >
      <QueryState query={test} subject="this test">
        {(detail) => (
          <Editor
            key={`${detail.instrument_id}:${detail.current?.version_id ?? "none"}:${detail.current?.revision ?? 0}`}
            detail={detail}
          />
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

function Editor({ detail }: { detail: TestDetail }) {
  const access = useAssessmentAccess().data;
  const actions = useTestActions(detail.instrument_id);
  const initial = useMemo<DraftState>(
    () => ({
      items: (detail.current?.items ?? []).map(normalizeItem),
      passages: (detail.current?.passages ?? []).map((passage) => ({
        ...passage,
        text_ar: passage.text_ar ?? "",
      })),
    }),
    [detail],
  );
  const [draft, setDraftState] = useState<DraftState>(initial);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<"publish" | "retire" | null>(null);
  const [serverProblems, setServerProblems] = useState<string | null>(null);
  const setDraft = (next: DraftState) => {
    setDraftState(next);
    setDirty(true);
  };
  const problems = draftProblems(draft.items, draft.passages, detail.languages);
  const readOnly = !detail.can_edit;
  const current = detail.current;
  const editingPublished = current?.status === "published";
  const nextVersion = Math.max(0, ...detail.versions.map((version) => version.number)) + 1;
  const showKeys =
    has(access, "assessments.keys.view_all") || (detail.can_edit && current?.status === "draft");

  const save = () =>
    actions.draft.mutate(
      {
        items: draft.items,
        passages: draft.passages,
        expected_revision: current?.revision ?? detail.revision,
      },
      {
        onSuccess: () => {
          setDirty(false);
          toast.success(
            editingPublished ? `Saved as draft version ${nextVersion}.` : "Draft saved.",
          );
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't save the draft.")),
      },
    );
  const publish = () =>
    actions.publish.mutate(current?.revision ?? detail.revision, {
      onSuccess: () => {
        setConfirm(null);
        setServerProblems(null);
        toast.success("Published. New requests and assignments use this version.");
      },
      onError: (error) => {
        setServerProblems(errorMessage(error, "Couldn't publish."));
        setConfirm(null);
      },
    });
  const retire = () =>
    actions.retire.mutate(detail.revision, {
      onSuccess: () => {
        setConfirm(null);
        toast.success(
          "Retired. It can't be requested or assigned any more; finished results stay.",
        );
      },
      onError: (error) => toast.error(errorMessage(error, "Couldn't retire the test.")),
    });

  return (
    <>
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge status={TEST_STATE_TONE[detail.state]} label={TEST_STATE_TEXT[detail.state]} />
          {current ? (
            <span className="text-muted-foreground">
              Showing version{" "}
              {detail.versions.find((version) => version.id === current.version_id)?.number ?? "?"}{" "}
              ({TEST_STATE_TEXT[current.status].toLowerCase()})
            </span>
          ) : null}
          {readOnly ? (
            <span className="text-muted-foreground">
              View only. Copy it from the bank to make your own version.
            </span>
          ) : editingPublished ? (
            <span className="text-muted-foreground">
              Editing a published test creates draft version {nextVersion}; attempts already started
              keep theirs.
            </span>
          ) : null}
        </div>
        {!readOnly ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!dirty || blocking(problems)}
              loading={actions.draft.isPending}
              onClick={save}
            >
              <Save className="h-4 w-4" /> {editingPublished ? "Save as new draft" : "Save draft"}
            </Button>
            {current?.status === "draft" ? (
              <Button
                disabled={dirty || blocking(problems)}
                onClick={() => setConfirm("publish")}
                title={dirty ? "Save the draft first" : undefined}
              >
                <Send className="h-4 w-4" /> Publish
              </Button>
            ) : null}
            {detail.state === "published" ? (
              <Button variant="outline" onClick={() => setConfirm("retire")}>
                <Archive className="h-4 w-4" /> Retire
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>
      {serverProblems ? (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          <p className="font-medium">The server didn't publish this version.</p>
          <p className="mt-1">{serverProblems}</p>
        </div>
      ) : null}

      <Tabs defaultValue="questions">
        <TabsList className="mb-3">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="questions">
            Questions ({draft.items.length}){dirty ? " *" : ""}
          </TabsTrigger>
          <TabsTrigger value="preview">Preview as employee</TabsTrigger>
          {showKeys && current ? <TabsTrigger value="keys">Answer keys</TabsTrigger> : null}
          <TabsTrigger value="versions">Versions</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <MetadataForm detail={detail} readOnly={readOnly} />
        </TabsContent>
        <TabsContent value="questions">
          <TestItemsEditor
            draft={draft}
            setDraft={setDraft}
            readOnly={readOnly}
            arabic={detail.languages.includes("ar")}
            problems={problems}
            upload={(file) => actions.upload.mutateAsync(file)}
          />
          <div className="mt-3">
            <ProblemList problems={problems.filter((problem) => problem.item_id === null)} />
          </div>
        </TabsContent>
        <TabsContent value="preview">
          <PreviewPanel instrumentId={detail.instrument_id} dirty={dirty} />
        </TabsContent>
        {showKeys && current ? (
          <TabsContent value="keys">
            <AnswerKeysPanel
              instrumentId={detail.instrument_id}
              versionId={current.version_id}
              items={draft.items}
              canEdit={detail.can_edit}
              dirty={dirty}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="versions">
          <Card className="p-5">
            <ol className="grid gap-2 text-sm">
              {[...detail.versions]
                .sort((a, b) => b.number - a.number)
                .map((version) => (
                  <li key={version.id} className="flex flex-wrap items-center gap-3">
                    <b>Version {version.number}</b>
                    <Badge
                      status={TEST_STATE_TONE[version.status]}
                      label={TEST_STATE_TEXT[version.status]}
                    />
                    <span className="text-muted-foreground">
                      created {formatDay(version.created_at)}
                      {version.published_at ? `, published ${formatDay(version.published_at)}` : ""}
                    </span>
                  </li>
                ))}
            </ol>
            {detail.copied_from ? (
              <p className="mt-3 text-xs text-muted-foreground">
                Copied from {detail.copied_from.code}.
              </p>
            ) : null}
          </Card>
        </TabsContent>
      </Tabs>

      {confirm ? (
        <Dialog open onOpenChange={(open) => (!open ? setConfirm(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {confirm === "publish" ? "Publish this version?" : "Retire this test?"}
              </DialogTitle>
              <DialogDescription>
                {confirm === "publish"
                  ? "Employees can request it and HR can assign it. Attempts already started keep the version they began with. Later edits create a new draft version."
                  : "Nobody can request or be assigned it any more. Attempts in progress finish on their own version, and results stay."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              {confirm === "publish" ? (
                <Button loading={actions.publish.isPending} onClick={publish}>
                  Publish
                </Button>
              ) : (
                <Button variant="destructive" loading={actions.retire.isPending} onClick={retire}>
                  Retire test
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function MetadataForm({ detail, readOnly }: { detail: TestDetail; readOnly: boolean }) {
  const access = useAssessmentAccess().data;
  const isHr = Boolean(access?.is_hr);
  const subjects = useSubjects();
  const teams = useTeamOptions();
  const actions = useTestActions(detail.instrument_id);
  const [form, setForm] = useState(() => ({
    title: detail.title,
    subject_id: detail.subject?.id ?? "",
    level: detail.level ? String(detail.level) : "",
    track: detail.track,
    kind: detail.kind,
    time_limit: detail.time_limit_minutes ? String(detail.time_limit_minutes) : "",
    pass_mark: String(detail.pass_mark ?? 8),
    languages: detail.languages,
    marker_mode: detail.marker_mode,
    marker: detail.marker_admin_user_id ?? "",
    target_team_ids: detail.target_team_ids ?? [],
  }));
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const passMark = Number(form.pass_mark);
  const timeLimit = form.time_limit ? Number(form.time_limit) : null;
  const passError = !(passMark >= 0 && passMark <= 10) ? "Use a mark from 0 to 10." : null;
  const timeError =
    timeLimit !== null && !(Number.isInteger(timeLimit) && timeLimit >= 1 && timeLimit <= 600)
      ? "Use whole minutes from 1 to 600."
      : form.track === "exam" && timeLimit === null
        ? "Exams on an exam device need a time limit."
        : null;
  const markers = useMemo(() => {
    const seen = new Map<string, string>();
    (teams.data ?? []).forEach((team) =>
      team.owners.forEach((owner) => owner.name && seen.set(owner.id, owner.name)),
    );
    return [...seen]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [teams.data]);

  const save = () => {
    const body: TestMetadataInput = {
      title: form.title.trim(),
      subject_id: form.subject_id || null,
      level: form.level ? Number(form.level) : null,
      track: form.track,
      assessment_kind: form.kind,
      time_limit_minutes: timeLimit,
      pass_mark: Math.round(passMark * 10) / 10,
      languages: form.languages,
      marker_mode: form.marker_mode,
      marker_admin_user_id: form.marker_mode === "human" ? form.marker || null : null,
      expected_revision: detail.revision,
      ...(isHr ? { target_team_ids: form.target_team_ids } : {}),
    };
    actions.metadata.mutate(body, {
      onSuccess: () => toast.success("Details saved."),
      onError: (error) => toast.error(errorMessage(error, "Couldn't save the details.")),
    });
  };

  return (
    <Card className="p-5">
      <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-3">
        <Field label="Title" htmlFor="meta-title">
          <Input
            id="meta-title"
            value={form.title}
            maxLength={240}
            onChange={(event) => set({ title: event.target.value })}
          />
        </Field>
        <Field label="Code" htmlFor="meta-code" hint="The code can't change.">
          <Input id="meta-code" value={detail.code} readOnly disabled />
        </Field>
        <Field label="Kind">
          <Select
            value={form.kind}
            onValueChange={(value) => set({ kind: value as AssessmentKind })}
            disabled={readOnly}
          >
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
            value={form.subject_id || NONE}
            onValueChange={(value) => set({ subject_id: value === NONE ? "" : value })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label="Subject">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No subject</SelectItem>
              {(subjects.data ?? []).map((subject) => (
                <SelectItem key={subject.id} value={subject.id}>
                  {subject.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Level" hint="Passing level N unlocks level N+1 in the same subject.">
          <Select
            value={form.level || NONE}
            onValueChange={(value) => set({ level: value === NONE ? "" : value })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label="Level">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No level</SelectItem>
              {LEVELS.map((level) => (
                <SelectItem key={level} value={String(level)}>
                  Level {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Where it is taken">
          <Select
            value={form.track}
            onValueChange={(value) => set({ track: value as Track })}
            disabled={readOnly}
          >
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
        <Field label="Time limit (minutes)" htmlFor="meta-time" error={timeError}>
          <Input
            id="meta-time"
            inputMode="numeric"
            value={form.time_limit}
            onChange={(event) => set({ time_limit: event.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field
          label="Pass mark (out of 10)"
          htmlFor="meta-pass"
          error={passError}
          hint="Default 8."
        >
          <Input
            id="meta-pass"
            inputMode="decimal"
            value={form.pass_mark}
            onChange={(event) => set({ pass_mark: event.target.value })}
          />
        </Field>
        <Field label="Languages">
          <Select
            value={form.languages.join("+")}
            onValueChange={(value) => set({ languages: value.split("+") as Language[] })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label="Languages">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="en">English only</SelectItem>
              <SelectItem value="en+ar">English and Arabic (employee picks one)</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field
          label="Marking"
          hint={
            form.marker_mode === "human"
              ? "Free-text answers are always marked by a person."
              : undefined
          }
        >
          <Select
            value={form.marker_mode}
            onValueChange={(value) => set({ marker_mode: value as "auto" | "human" })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label="Marking">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Automatic from answer keys</SelectItem>
              <SelectItem value="human">A person marks it</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {form.marker_mode === "human" ? (
          <Field label="Marker">
            <Select
              value={form.marker || NONE}
              onValueChange={(value) => set({ marker: value === NONE ? "" : value })}
              disabled={readOnly}
            >
              <SelectTrigger aria-label="Marker">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Any HR member</SelectItem>
                {markers.map((marker) => (
                  <SelectItem key={marker.id} value={marker.id}>
                    {marker.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        {isHr ? (
          <div className="md:col-span-3">
            <Field
              label="Target teams"
              hint="Which teams this test is meant for. Who may request it is set in Access & mapping."
            >
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {teams.isPending ? (
                  <span className="text-sm text-muted-foreground">Loading teams…</span>
                ) : null}
                {(teams.data ?? []).map((team) => (
                  <label key={team.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={form.target_team_ids.includes(team.id)}
                      onCheckedChange={(checked) =>
                        set({
                          target_team_ids: checked
                            ? [...form.target_team_ids, team.id]
                            : form.target_team_ids.filter((id) => id !== team.id),
                        })
                      }
                    />
                    {team.name}
                  </label>
                ))}
              </div>
            </Field>
          </div>
        ) : null}
      </fieldset>
      {!readOnly ? (
        <div className="mt-4 flex justify-end">
          <Button
            disabled={Boolean(passError || timeError) || !form.title.trim()}
            loading={actions.metadata.isPending}
            onClick={save}
          >
            Save details
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
