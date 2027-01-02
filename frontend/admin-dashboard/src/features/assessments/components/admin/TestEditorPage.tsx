import { useAdminText } from "@/i18n/admin-text";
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
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import type { AssessmentKind, Language, Track } from "../../model/contracts";
import type { TestDetail, TestMetadataInput } from "../../model/admin-types";
import { has } from "../../model/admin-access";
import {
  COUNT_ONLY,
  EXIT_LIMIT_OPTIONS,
  exitLimitPatch,
  exitLimitValue,
  hasExitRule,
  parseExitLimit,
} from "../../model/exit-rule";
import {
  KEYS_NOT_FOLLOWED,
  blocking,
  draftProblems,
  itemsForSave,
  keyFollowProblems,
  normalizeItem,
  publishBlock,
} from "../../model/admin-editor";
import {
  CONTENT_WITHHELD_TEXT,
  KIND_TEXT,
  LEVELS,
  TEST_STATE_TEXT,
  TEST_STATE_TONE,
  TRACK_TEXT,
} from "../../model/admin-labels";
import { useAssessmentAccess } from "../../queries/access";
import { TestPeopleTab } from "./TestPeopleTab";
import { TestAudienceTab } from "./TestAudienceTab";
import { errorCode, errorMessage, useTeamOptions } from "../../queries/admin-common";
import {
  useAnswerKeys,
  useMarkers,
  useSubjects,
  useTest,
  useTestActions,
} from "../../queries/admin-bank";
import { AssessmentsPage, Badge, Field, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { AnswerKeysPanel } from "./AnswerKeysPanel";
import { ProblemList, TestItemsEditor, type DraftState } from "./TestItemsEditor";
import { PreviewPanel } from "./TestPreview";
import { TrackerReadinessNote } from "./TrackerReadinessNote";
import { TestImageScope } from "./test-image-scope";

const conflictText = (error: unknown, fallback: string) =>
  errorCode(error) === "HCI_REVISION_CONFLICT"
    ? "Someone else saved this test meanwhile. Reload the page to see their changes."
    : errorMessage(error, fallback);

const NONE = "none";

export function TestEditorPage({ instrumentId }: { instrumentId: string }) {
  const tx = useAdminText();
  const test = useTest(instrumentId);
  // Kept here: saving keys re-reads the test and remounts the editor.
  const [tab, setTab] = useState("questions");
  // The version whose answer keys failed to follow moved options (kept across remounts).
  const [keysNotFollowed, setKeysNotFollowed] = useState<string | null>(null);
  return (
    <AssessmentsPage
      title={test.data?.title ?? tx("Test editor")}
      description={
        test.data
          ? `${test.data.code}${test.data.author ? `, written by ${test.data.author.name}` : ""}`
          : undefined
      }
      actions={
        <Button variant="outline" asChild>
          <Link to="/assessments/bank">
            <ArrowLeft className="h-4 w-4" /> {tx("Test bank")}
          </Link>
        </Button>
      }
    >
      <QueryState query={test} subject={tx("this test")}>
        {(detail) => (
          <Editor
            key={`${detail.instrument_id}:${detail.current_version?.id ?? "none"}:${detail.current_version?.revision ?? 0}`}
            detail={detail}
            tab={tab}
            setTab={setTab}
            keysNotFollowed={keysNotFollowed}
            setKeysNotFollowed={setKeysNotFollowed}
          />
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

function Editor({
  detail,
  tab,
  setTab,
  keysNotFollowed,
  setKeysNotFollowed,
}: {
  detail: TestDetail;
  tab: string;
  setTab: (tab: string) => void;
  keysNotFollowed: string | null;
  setKeysNotFollowed: (versionId: string | null) => void;
}) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const actions = useTestActions(detail.instrument_id);
  const initial = useMemo<DraftState>(
    () => ({
      items: (detail.current_version?.items ?? []).map(normalizeItem),
      passages: (detail.current_version?.passages ?? []).map((passage) => ({
        ...passage,
        text_ar: passage.text_ar ?? "",
      })),
    }),
    [detail],
  );
  const [draft, setDraftState] = useState<DraftState>(initial);
  const [instructions, setInstructions] = useState(detail.current_version?.instructions ?? "");
  const [instructionsAr, setInstructionsAr] = useState(
    detail.current_version?.instructions_ar ?? "",
  );
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<"publish" | "retire" | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const setDraft = (next: DraftState) => {
    setDraftState(next);
    setDirty(true);
  };
  const readOnly = !detail.can_edit;
  // A leader who can be given this test sees its details and versions only.
  const withheld = detail.content_withheld;
  // The People tab shows scores only, so it stays open when questions are withheld.
  const showPeople = detail.kind !== "staff_survey";
  const activeTab =
    (withheld && !["details", "versions", "people"].includes(tab)) ||
    (tab === "people" && !showPeople)
      ? "details"
      : tab;
  const current = detail.current_version;
  const editingPublished = current !== null && current.status !== "draft";
  // versions come newest first; the draft save expects the latest version's revision.
  const latest = detail.versions.reduce<(typeof detail.versions)[number] | null>(
    (found, version) => (!found || version.sequence > found.sequence ? version : found),
    null,
  );
  const nextVersion = (latest?.sequence ?? 0) + 1;
  const published = detail.versions.find((version) => version.status === "published");
  const showKeys = !withheld && (detail.can_view_keys || has(access, "assessments.keys.view_all"));
  const serverProblems = current?.status === "draft" ? current.problems : [];
  // Saved keys (same query as the Answer keys tab) so a moved option keeps its key.
  const savedKeys = useAnswerKeys(detail.instrument_id, current?.id, showKeys && !readOnly);
  const keyMap = useMemo(
    () =>
      Object.fromEntries(
        (savedKeys.data?.answer_keys ?? []).map((row) => [row.item_id, row.answer]),
      ),
    [savedKeys.data],
  );
  const problems = [
    ...draftProblems(draft.items, draft.passages, detail.languages),
    ...keyFollowProblems(draft.items, keyMap),
  ];
  const keysWarning = current !== null && keysNotFollowed === current.id;
  const publishBlocked = publishBlock({ dirty, keysNotFollowed: keysWarning, problems });

  const save = () => {
    const items = draft.items;
    // A promise chain, not mutate callbacks: the editor remounts once the saved test arrives.
    actions.draft
      .mutateAsync({
        expected_revision: latest?.revision ?? 0,
        instructions,
        ...(detail.languages.includes("ar") ? { instructions_ar: instructionsAr } : {}),
        items: itemsForSave(items),
        passages: draft.passages,
      })
      .then(
        async (saved) => {
          setDirty(false);
          toast.success(
            editingPublished ? tx("Saved as draft version {0}.", nextVersion) : tx("Draft saved."),
          );
          const versionId = saved?.current_version?.id;
          if (!versionId || !showKeys) return;
          try {
            if (await actions.followKeys(versionId, items))
              toast.success(tx("Answer keys moved with their options."));
            setKeysNotFollowed(null);
          } catch (error) {
            // A persistent warning on the editor (below), not only a toast.
            setKeysNotFollowed(versionId);
            toast.error(errorMessage(error, KEYS_NOT_FOLLOWED));
          }
        },
        (error) => toast.error(conflictText(error, tx("Couldn't save the draft."))),
      );
  };
  const publish = () => {
    if (publishBlocked) {
      setPublishError(publishBlocked);
      setConfirm(null);
      return;
    }
    publishVersion();
  };
  const publishVersion = () =>
    actions.publish.mutate(current?.revision ?? 0, {
      onSuccess: () => {
        setConfirm(null);
        setPublishError(null);
        toast.success(tx("Published. New requests and assignments use this version."));
      },
      onError: (error) => {
        // 422 ASSESSMENT_PUBLISH_PROBLEMS: the re-read draft lists them below.
        setPublishError(
          errorCode(error) === "ASSESSMENT_PUBLISH_PROBLEMS"
            ? tx("Fix the problems listed below, then publish again.")
            : conflictText(error, tx("Couldn't publish.")),
        );
        setConfirm(null);
      },
    });
  const retire = () =>
    actions.retire.mutate(published?.revision ?? 0, {
      onSuccess: () => {
        setConfirm(null);
        toast.success(
          tx("Retired. It can't be requested or assigned any more; finished results stay."),
        );
      },
      onError: (error) => toast.error(conflictText(error, tx("Couldn't retire the test."))),
    });

  return (
    <TestImageScope.Provider value={detail.instrument_id}>
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge
            status={TEST_STATE_TONE[detail.state]}
            label={tx.label(TEST_STATE_TEXT[detail.state])}
          />
          {current ? (
            <span className="text-muted-foreground">
              {tx("Showing version")} {current.sequence} (
              {TEST_STATE_TEXT[current.status].toLowerCase()}
              {current.status === "draft" && !current.keys_ready
                ? tx(", answer keys incomplete")
                : ""}
              )
            </span>
          ) : null}
          {withheld ? (
            <span className="text-muted-foreground">{CONTENT_WITHHELD_TEXT}</span>
          ) : readOnly ? (
            <span className="text-muted-foreground">
              {tx("View only. Copy it from the bank to make your own version.")}
            </span>
          ) : editingPublished ? (
            <span className="text-muted-foreground">
              {tx("Editing a published test creates draft version")} {nextVersion}
              {tx("; attempts already started keep theirs.")}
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
              <Save className="h-4 w-4" />{" "}
              {editingPublished ? tx("Save as new draft") : tx("Save draft")}
            </Button>
            {current?.status === "draft" ? (
              <Button
                disabled={publishBlocked !== null}
                onClick={() => setConfirm("publish")}
                title={publishBlocked ?? undefined}
                aria-describedby={publishBlocked ? "publish-blocked-reason" : undefined}
              >
                <Send className="h-4 w-4" /> {tx("Publish")}
              </Button>
            ) : null}
            {published ? (
              <Button variant="outline" onClick={() => setConfirm("retire")}>
                <Archive className="h-4 w-4" /> {tx("Retire")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>
      {!readOnly && current?.status === "draft" && publishBlocked ? (
        <p id="publish-blocked-reason" className="sr-only">
          {tx("Publish is unavailable:")} {publishBlocked}
        </p>
      ) : null}
      {keysWarning ? (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <p className="font-medium">{tx("Answer keys may point at the wrong options")}</p>
          <p className="mt-1">{KEYS_NOT_FOLLOWED}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setTab("keys")}>
            {tx("Open Answer keys")}
          </Button>
        </div>
      ) : null}
      {publishError || (serverProblems.length > 0 && !dirty) ? (
        <div
          role={publishError ? "alert" : "status"}
          className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          <p className="font-medium">
            {publishError
              ? tx("The server didn't publish this version.")
              : tx("Before you can publish")}
          </p>
          {publishError ? <p className="mt-1">{publishError}</p> : null}
          {serverProblems.length > 0 ? (
            <ul className="mt-2 grid list-disc gap-1 ps-5">
              {serverProblems.map((problem, index) => (
                <li key={index}>
                  {problem.item_id ? <b>{problem.item_id}: </b> : null}
                  {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <Tabs value={activeTab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="details">{tx("Details")}</TabsTrigger>
          {withheld ? null : (
            <TabsTrigger value="questions">
              {tx("Questions (")}
              {draft.items.length}){dirty ? " *" : ""}
            </TabsTrigger>
          )}
          {withheld ? null : <TabsTrigger value="preview">{tx("Preview as employee")}</TabsTrigger>}
          {showKeys && current ? <TabsTrigger value="keys">{tx("Answer keys")}</TabsTrigger> : null}
          <TabsTrigger value="versions">{tx("Versions")}</TabsTrigger>
          {withheld ? null : (
            <TabsTrigger value="audience">{tx("Audience and delivery")}</TabsTrigger>
          )}
          {showPeople ? <TabsTrigger value="people">{tx("People")}</TabsTrigger> : null}
        </TabsList>
        {withheld ? null : (
          <TabsContent value="audience">
            {activeTab === "audience" ? <TestAudienceTab detail={detail} /> : null}
          </TabsContent>
        )}
        {showPeople ? (
          <TabsContent value="people">
            {activeTab === "people" ? (
              <TestPeopleTab
                instrumentId={detail.instrument_id}
                code={detail.code}
                isHr={Boolean(access?.is_hr)}
                ownDevice={detail.track === "open"}
              />
            ) : null}
          </TabsContent>
        ) : null}
        <TabsContent value="details">
          {withheld ? (
            <Card className="mb-3 p-4 text-sm">
              <p className="font-medium">{tx("Questions hidden")}</p>
              <p className="mt-1 text-muted-foreground">
                {CONTENT_WITHHELD_TEXT}{" "}
                {tx("You can still see its title, subject, level and status.")}
              </p>
            </Card>
          ) : null}
          <MetadataForm detail={detail} readOnly={readOnly} />
        </TabsContent>
        {withheld ? null : (
          <TabsContent value="questions">
            <Card className="mb-3 p-4">
              <label className="grid gap-1.5 text-sm" htmlFor="test-instructions">
                <span className="text-xs font-medium text-muted-foreground">
                  {tx(
                    "Instructions shown before the first question: what this is, how to answer and how long it takes",
                  )}
                </span>
                <Textarea
                  id="test-instructions"
                  rows={3}
                  maxLength={20000}
                  disabled={readOnly}
                  value={instructions}
                  onChange={(event) => {
                    setInstructions(event.target.value);
                    setDirty(true);
                  }}
                />
              </label>
              {detail.languages.includes("ar") && (
                <label className="mt-3 grid gap-1.5 text-sm" htmlFor="test-instructions-ar">
                  <span className="text-xs font-medium text-muted-foreground">
                    {tx("Arabic instructions (shown when the person picks Arabic)")}
                  </span>
                  <Textarea
                    id="test-instructions-ar"
                    rows={3}
                    dir="rtl"
                    lang="ar"
                    maxLength={20000}
                    disabled={readOnly}
                    value={instructionsAr}
                    onChange={(event) => {
                      setInstructionsAr(event.target.value);
                      setDirty(true);
                    }}
                  />
                </label>
              )}
            </Card>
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
        )}
        {withheld ? null : (
          <TabsContent value="preview">
            <PreviewPanel
              instrumentId={detail.instrument_id}
              arabic={detail.languages.includes("ar")}
              showSections={detail.show_sections ?? true}
              dirty={dirty}
            />
          </TabsContent>
        )}
        {showKeys && current ? (
          <TabsContent value="keys">
            <AnswerKeysPanel
              instrumentId={detail.instrument_id}
              versionId={current.id}
              items={draft.items}
              canEdit={detail.can_edit}
              dirty={dirty}
              onSaved={() => setKeysNotFollowed(null)}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="versions">
          <Card className="p-5">
            <ol className="grid gap-2 text-sm">
              {[...detail.versions]
                .sort((a, b) => b.sequence - a.sequence)
                .map((version) => (
                  <li key={version.id} className="flex flex-wrap items-center gap-3">
                    <b>
                      {tx("Version")} {version.sequence}
                    </b>
                    {version.label ? (
                      <span className="text-muted-foreground">{version.label}</span>
                    ) : null}
                    <Badge
                      status={TEST_STATE_TONE[version.status]}
                      label={tx.label(TEST_STATE_TEXT[version.status])}
                    />
                    <span className="text-muted-foreground">
                      {tx("created")} {tx.time(formatDay(version.created_at))}
                      {version.published_at
                        ? tx(", published {0}", tx.time(formatDay(version.published_at)))
                        : ""}
                      , {version.item_count}{" "}
                      {version.item_count === 1 ? tx("question") : tx("questions")}
                      {version.keys_ready ? "" : tx(", keys incomplete")}
                    </span>
                  </li>
                ))}
            </ol>
            {detail.copied_from_instrument_id ? (
              <p className="mt-3 text-xs text-muted-foreground">
                {tx("Copied from")}{" "}
                <Link
                  to="/assessments/bank/$instrumentId"
                  params={{ instrumentId: detail.copied_from_instrument_id }}
                  className="underline"
                >
                  {tx("the original test")}
                </Link>
                .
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
                {confirm === "publish" ? tx("Publish this version?") : tx("Retire this test?")}
              </DialogTitle>
              <DialogDescription>
                {confirm === "publish"
                  ? tx(
                      "Employees can request it and HR can assign it. Attempts already started keep the version they began with. Later edits create a new draft version.",
                    )
                  : tx(
                      "Nobody can request or be assigned it any more. Attempts in progress finish on their own version, and results stay.",
                    )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)}>
                {tx("Cancel")}
              </Button>
              {confirm === "publish" ? (
                <Button
                  loading={actions.publish.isPending}
                  disabled={publishBlocked !== null}
                  title={publishBlocked ?? undefined}
                  onClick={publish}
                >
                  {tx("Publish")}
                </Button>
              ) : (
                <Button variant="destructive" loading={actions.retire.isPending} onClick={retire}>
                  {tx("Retire test")}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </TestImageScope.Provider>
  );
}

function MetadataForm({ detail, readOnly }: { detail: TestDetail; readOnly: boolean }) {
  const tx = useAdminText();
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
    marker: detail.marker?.id ?? "",
    target_team_ids: detail.target_team_ids ?? [],
    show_sections: detail.show_sections ?? true,
    exam_exit_limit: detail.exam_exit_limit ?? null,
  }));
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const passMark = Number(form.pass_mark);
  const timeLimit = form.time_limit ? Number(form.time_limit) : null;
  const passError = !(passMark >= 0 && passMark <= 10) ? tx("Use a mark from 0 to 10.") : null;
  const timeError =
    timeLimit !== null && !(Number.isInteger(timeLimit) && timeLimit >= 1 && timeLimit <= 600)
      ? tx("Use whole minutes from 1 to 600.")
      : form.track === "exam" && timeLimit === null
        ? tx("Exams taken at the exam link need a time limit.")
        : null;
  // Someone marks written answers in mixed mode too, so both pick a marker.
  const personMarks = form.marker_mode !== "auto";
  const markerOptions = useMarkers(personMarks && !readOnly);
  const markers = useMemo(() => {
    const rows = [...(markerOptions.data ?? [])];
    // Keep the saved marker selectable even if he is no longer in the list.
    if (detail.marker && !rows.some((row) => row.id === detail.marker!.id))
      rows.push({ ...detail.marker, role: "team_owner" });
    return rows;
  }, [markerOptions.data, detail.marker]);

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
      marker_admin_user_id: personMarks ? form.marker || null : null,
      expected_revision: detail.revision,
      ...(isHr ? { target_team_ids: form.target_team_ids } : {}),
      // Older servers don't know the setting; send it only when the test reports it.
      ...(detail.show_sections !== undefined ? { show_sections: form.show_sections } : {}),
      // Spec 021: only when the server reports it; null for kinds without the rule.
      ...exitLimitPatch(detail.exam_exit_limit, form.kind, form.exam_exit_limit),
    };
    actions.metadata.mutate(body, {
      onSuccess: () => toast.success(tx("Details saved.")),
      onError: (error) =>
        toast.error(
          errorCode(error) === "ASSESSMENT_MARKER_NOT_FOUND"
            ? tx("Choose an active admin as marker.")
            : conflictText(error, tx("Couldn't save the details.")),
        ),
    });
  };

  return (
    <Card className="p-5">
      <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-3">
        <Field label={tx("Title")} htmlFor="meta-title">
          <Input
            id="meta-title"
            value={form.title}
            maxLength={240}
            onChange={(event) => set({ title: event.target.value })}
          />
        </Field>
        <Field label={tx("Code")} htmlFor="meta-code" hint={tx("The code can't change.")}>
          <Input id="meta-code" value={detail.code} readOnly disabled />
        </Field>
        <Field label={tx("Kind")}>
          <Select
            value={form.kind}
            onValueChange={(value) => set({ kind: value as AssessmentKind })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Kind")}>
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
        <Field label={tx("Subject")}>
          <Select
            value={form.subject_id || NONE}
            onValueChange={(value) => set({ subject_id: value === NONE ? "" : value })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Subject")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tx("No subject")}</SelectItem>
              {(subjects.data ?? []).map((subject) => (
                <SelectItem key={subject.id} value={subject.id}>
                  {subject.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          label={tx("Level")}
          hint={tx("Passing level N unlocks level N+1 in the same subject.")}
        >
          <Select
            value={form.level || NONE}
            onValueChange={(value) => set({ level: value === NONE ? "" : value })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Level")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tx("No level")}</SelectItem>
              {LEVELS.map((level) => (
                <SelectItem key={level} value={String(level)}>
                  {tx("Level")} {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={tx("Where it is taken")}>
          <Select
            value={form.track}
            onValueChange={(value) => set({ track: value as Track })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Track")}>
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
        <Field label={tx("Time limit (minutes)")} htmlFor="meta-time" error={timeError}>
          <Input
            id="meta-time"
            inputMode="numeric"
            value={form.time_limit}
            onChange={(event) => set({ time_limit: event.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field
          label={tx("Pass mark (out of 10)")}
          htmlFor="meta-pass"
          error={passError}
          hint={tx("Default 8.")}
        >
          <Input
            id="meta-pass"
            inputMode="decimal"
            value={form.pass_mark}
            onChange={(event) => set({ pass_mark: event.target.value })}
          />
        </Field>
        <Field label={tx("Languages")}>
          <Select
            value={form.languages.join("+")}
            onValueChange={(value) => set({ languages: value.split("+") as Language[] })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Languages")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="en">{tx("English only")}</SelectItem>
              <SelectItem value="en+ar">{tx("English and Arabic (employee picks one)")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={tx("Marking")} hint={markingHint(form.marker_mode, detail.could_be_mixed)}>
          <Select
            value={form.marker_mode}
            onValueChange={(value) => set({ marker_mode: value as MarkerMode })}
            disabled={readOnly}
          >
            <SelectTrigger aria-label={tx("Marking")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{tx("Automatic from answer keys")}</SelectItem>
              <SelectItem value="mixed">
                {tx("Automatic for choices, a person marks written answers")}
              </SelectItem>
              <SelectItem value="ai">
                {tx("Automatic for choices, AI marks written answers")}
              </SelectItem>
              <SelectItem value="human">{tx("A person marks every question")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {personMarks ? (
          <Field label={tx("Marker")}>
            <Select
              value={form.marker || NONE}
              onValueChange={(value) => set({ marker: value === NONE ? "" : value })}
              disabled={readOnly}
            >
              <SelectTrigger aria-label={tx("Marker")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{tx("Any HR member")}</SelectItem>
                {markers.map((marker) => (
                  <SelectItem key={marker.id} value={marker.id}>
                    {marker.name}
                    {marker.role === "team_owner" ? " " + tx("(team leader)") : " " + tx("(HR)")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        {detail.show_sections !== undefined ? (
          <div className="md:col-span-3">
            <Field
              label={tx("Section names")}
              hint={tx(
                "Off: the person sees only “Question 4”. HR results and reports keep the sections either way.",
              )}
            >
              <label className="flex w-fit items-center gap-2 text-sm">
                <Switch
                  checked={form.show_sections}
                  onCheckedChange={(checked) => set({ show_sections: checked })}
                  disabled={readOnly}
                  aria-label={tx("Show section names to the person answering")}
                />
                {tx("Show section names to the person answering")}
              </label>
            </Field>
          </div>
        ) : null}
        {detail.exam_exit_limit !== undefined && hasExitRule(form.kind) ? (
          <Field
            label={tx("Exits allowed before the exam is submitted")}
            hint={tx(
              "Leaving the exam page (another tab, window or app) for a few seconds or more counts as one exit. Every exit is recorded either way.",
            )}
          >
            <Select
              value={exitLimitValue(form.exam_exit_limit)}
              onValueChange={(value) => set({ exam_exit_limit: parseExitLimit(value) })}
              disabled={readOnly}
            >
              <SelectTrigger aria-label={tx("Exits allowed before the exam is submitted")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXIT_LIMIT_OPTIONS.map((limit) => (
                  <SelectItem key={limit} value={String(limit)}>
                    {limit}
                  </SelectItem>
                ))}
                <SelectItem value={COUNT_ONLY}>{tx("Count only, never submit")}</SelectItem>
              </SelectContent>
            </Select>
            {form.exam_exit_limit !== null ? (
              <TrackerReadinessNote instrumentId={detail.instrument_id} />
            ) : null}
          </Field>
        ) : null}
        {isHr ? (
          <div className="md:col-span-3">
            <Field
              label={tx("Target teams")}
              hint={tx(
                "Which teams this test is meant for. Who gets it is set under Audience and delivery.",
              )}
            >
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {teams.isPending ? (
                  <span className="text-sm text-muted-foreground">{tx("Loading teams…")}</span>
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
            {tx("Save details")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

type MarkerMode = "auto" | "mixed" | "human" | "ai";

/** One line under the Marking field. */
function markingHint(mode: MarkerMode, couldBeMixed?: boolean): string | undefined {
  if (mode === "human" && couldBeMixed)
    return "Choice questions here have answer keys. Switch to mixed so only written answers wait for a person.";
  if (mode === "human") return "A person marks every question, choices included.";
  if (mode === "mixed")
    return "Choices and numbers are scored from the keys. The result waits until written answers are marked.";
  if (mode === "ai")
    return "Choices are scored from the keys. AI marks each written answer twice against its marking guide; answers it can't mark go to the marker below. Every written question needs a marking guide in Answer keys.";
  return undefined;
}
