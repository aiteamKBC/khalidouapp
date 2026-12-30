// Make or edit a named schedule: tests, who, when; a live preview of the next
// three openings and the reach; then a confirmation that names the count.
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { pickAdminStrings } from "../../../i18n/admin";
import { schedulesAr } from "../../../i18n/questionnaires-schedules-ar";
import { schedulesEn } from "../../../i18n/questionnaires-schedules-en";
import { confirmCount } from "../../../model/assignments";
import {
  acceptedIds,
  assignableCount,
  dayIn,
  dayText,
  draftFromSchedule,
  lastDay,
  listsFromError,
  newScheduleDraft,
  outcomeOf,
  questionTotal,
  scheduleProblems,
  scheduleTiming,
  testInputs,
  type DraftProblem,
  type FormTest,
  type Outcome,
  type Schedule,
  type ScheduleDraft,
  type SchedulePreview,
} from "../../../model/schedules";
import { useAssessmentAccess } from "../../../queries/access";
import { errorCode, newRequestKey } from "../../../queries/admin-common";
import { useScheduleMutations, useSchedulePreview } from "../../../queries/schedules";
import { Field } from "../../admin/AdminParts";
import { AudiencePicker } from "../assign/AudiencePicker";
import { QuestionnaireDialog } from "../assign/dialog";
import { OutcomeDialog } from "../assign/OutcomeDialog";
import { failureDetails, failureText, useAssignStrings } from "../assign/strings";
import { TestChecklist } from "../assign/TestChecklist";
import { TestLists } from "../assign/TestLists";
import "./schedules.css";

const REACH_CODES = ["ASSESSMENT_RULE_CONFIRM", "ASSESSMENT_REACH_CHANGED"];

export function ScheduleFormDialog({
  schedule,
  tests,
  timezone,
  thisMonth,
  close,
  onDone,
}: {
  /** Set = edit this one (its tests are changed on its card). */
  schedule?: Schedule;
  /** Tests already ticked, for a new schedule. */
  tests?: FormTest[];
  timezone: string;
  /** "YYYY-MM" in the company timezone: the first month offered. */
  thisMonth: string;
  close: () => void;
  onDone?: () => void;
}) {
  const { t, language } = useAssignStrings();
  const s = pickAdminStrings(language, schedulesEn, schedulesAr).form;
  const access = useAssessmentAccess().data;
  const isHr = Boolean(access?.is_hr);
  const editing = Boolean(schedule);
  const { create, update } = useScheduleMutations();
  const [draft, setDraft] = useState<ScheduleDraft>(() =>
    schedule ? draftFromSchedule(schedule) : newScheduleDraft(thisMonth, isHr, tests),
  );
  const set = (patch: Partial<ScheduleDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const [tried, setTried] = useState(false);
  // After a refused Review: bring the first problem into view.
  const form = useRef<HTMLDivElement>(null);
  const showFirstProblem = () =>
    window.requestAnimationFrame(() => {
      const first = form.current?.querySelector<HTMLElement>("[aria-invalid=true], [role=alert]");
      first?.focus();
      first?.scrollIntoView({ block: "center" });
    });
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // One key per dialog and a lock set in the click: never saved twice.
  const [requestKey] = useState(newRequestKey);
  const sending = useRef(false);

  const problems = scheduleProblems(draft, {
    isHr,
    ledTeamIds: access?.leader_team_ids ?? [],
    editing,
  });
  // The preview doesn't need a name, so it shows as soon as the rest is right.
  const blocking = problems.filter((problem) => problem !== "name");
  const sent = testInputs(draft.tests, draft.repeat);
  const timing = scheduleTiming(draft);
  const preview = useSchedulePreview(
    blocking.length === 0
      ? {
          ...timing,
          name: timing.name || "-",
          tests: sent,
          publish_ready: true,
          ...(schedule ? { schedule_id: schedule.id } : {}),
        }
      : null,
  );
  const shown = preview.settling ? undefined : preview.data;
  const going = assignableCount(sent.length, shown);
  const saving = create.isPending || update.isPending;
  const fieldError = (...codes: DraftProblem[]) => {
    const found = tried ? problems.find((problem) => codes.includes(problem)) : undefined;
    return found ? s.problems[found] : null;
  };

  const review = () => {
    setTried(true);
    setError(null);
    if (problems.length > 0) showFirstProblem();
    if (problems.length === 0 && shown && !preview.isFetching && (editing || going > 0))
      setConfirming(true);
  };

  const failed = (failure: unknown) => {
    setConfirming(false);
    const code = errorCode(failure) ?? "";
    const details = failureDetails(failure);
    if (REACH_CODES.includes(code)) {
      const count = confirmCount(details, null);
      setError(s.changed(count === null ? null : t.people(count)));
    } else {
      const lists = listsFromError(details);
      if (lists.refused.length + lists.skipped.length > 0)
        setOutcome(outcomeOf(draft.tests, { assignedIds: [], ...lists }));
      else setError(failureText(t, failure, s.saveFailed));
    }
    void preview.refetch();
  };
  const settled = () => {
    sending.current = false;
  };

  const save = () => {
    if (!shown || sending.current) return;
    sending.current = true;
    const body = { ...timing, confirm_count: shown.count };
    if (schedule)
      update.mutate(
        { id: schedule.id, body: { ...body, expected_revision: schedule.revision } },
        {
          onSuccess: (saved) => {
            toast.success(s.saved(saved.name));
            onDone?.();
            close();
          },
          onError: failed,
          onSettled: settled,
        },
      );
    else
      create.mutate(
        { ...body, tests: sent, publish_ready: true, request_key: requestKey },
        {
          onSuccess: (result) => {
            const done = outcomeOf(draft.tests, {
              assignedIds: acceptedIds(sent, result),
              published: result.published,
              skipped: result.skipped,
              refused: result.refused,
            });
            if (result.schedule) onDone?.();
            if (
              !result.schedule ||
              done.published.length + done.skipped.length + done.refused.length > 0
            ) {
              setOutcome(done);
              return;
            }
            toast.success(s.saved(result.schedule.name));
            close();
          },
          onError: failed,
          onSettled: settled,
        },
      );
  };

  if (outcome) return <OutcomeDialog schedule outcome={outcome} close={close} />;

  if (confirming && shown) {
    const first = shown.windows[0];
    return (
      <QuestionnaireDialog
        busy={saving}
        title={s.confirmTitle(t.people(shown.count))}
        description={
          first
            ? s.confirmText(
                timing.name,
                dayText(dayIn(Date.parse(first.opens_at), timezone), language, true),
              )
            : s.confirmTextNone(timing.name)
        }
        close={close}
        footer={
          <>
            <Button variant="outline" disabled={saving} onClick={() => setConfirming(false)}>
              {t.goBack}
            </Button>
            <Button loading={saving} disabled={saving} onClick={save}>
              {s.saveFor(t.people(shown.count))}
            </Button>
          </>
        }
      />
    );
  }

  const every = draft.repeat === "every_months";
  return (
    <QuestionnaireDialog
      wide
      title={editing ? s.editTitle : s.createTitle}
      description={editing ? s.editDescription : s.description}
      close={close}
      footer={
        <>
          <Button variant="outline" onClick={close}>
            {t.cancel}
          </Button>
          <Button
            // Clickable while something is missing: the click says what.
            disabled={
              problems.length === 0 && (!shown || preview.isFetching || (!editing && going === 0))
            }
            onClick={review}
          >
            {s.review}
          </Button>
        </>
      }
    >
      <div ref={form} className="grid gap-6">
        <Field label={s.name} htmlFor="schedule-name" error={fieldError("name")}>
          <Input
            id="schedule-name"
            autoFocus
            maxLength={160}
            placeholder={s.namePlaceholder}
            value={draft.name}
            aria-invalid={Boolean(fieldError("name"))}
            onChange={(event) => set({ name: event.target.value })}
          />
        </Field>

        {editing ? null : (
          <div className="grid gap-2">
            <TestChecklist
              openOnly
              chosen={draft.tests}
              onToggle={(test, on) =>
                setDraft((current) => ({
                  ...current,
                  tests: [
                    ...current.tests.filter((row) => row.id !== test.id),
                    ...(on ? [test] : []),
                  ],
                }))
              }
            >
              <ChosenTests
                tests={draft.tests}
                every={every}
                onceLabel={s.onceLabel}
                onceHint={s.onceHint}
                draftLabel={s.draft}
                removeLabel={s.removeTest}
                questions={t.questions}
                onChange={(next) => set({ tests: next })}
              />
            </TestChecklist>
            {fieldError("tests_none", "tests_many") ? (
              <p role="alert" className="text-xs text-destructive">
                {fieldError("tests_none", "tests_many")}
              </p>
            ) : null}
          </div>
        )}

        <div className="grid gap-2">
          <AudiencePicker value={draft} onChange={set} />
          {fieldError("audience", "audience_scope") ? (
            <p role="alert" className="text-xs text-destructive">
              {fieldError("audience", "audience_scope")}
            </p>
          ) : null}
        </div>

        <fieldset className="grid gap-4">
          <legend className="qs-legend">{s.when}</legend>
          <RadioGroup
            dir={t.dir}
            className="flex flex-wrap gap-x-5 gap-y-2"
            aria-label={s.repeat}
            value={draft.repeat}
            onValueChange={(repeat) => set({ repeat: repeat as ScheduleDraft["repeat"] })}
          >
            <label className="flex items-center gap-2 text-sm">
              <RadioGroupItem value="every_months" aria-label={s.repeatEvery} /> {s.repeatEvery}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <RadioGroupItem value="once" aria-label={s.repeatOnce} /> {s.repeatOnce}
            </label>
          </RadioGroup>
          <div className="grid gap-4 sm:grid-cols-3">
            <NumberInput
              id="schedule-open-day"
              label={s.openDay}
              hint={s.openDayHint}
              error={fieldError("open_day")}
              value={draft.openDay}
              onChange={(openDay) => set({ openDay })}
            />
            <NumberInput
              id="schedule-open-days"
              label={s.openDays}
              hint={s.openDaysHint}
              error={fieldError("open_days")}
              value={draft.openDays}
              onChange={(openDays) => set({ openDays })}
            />
            {every ? (
              <NumberInput
                id="schedule-every"
                label={s.everyMonths}
                hint={s.everyMonthsHint}
                error={fieldError("repeat_months")}
                value={draft.repeatMonths}
                onChange={(repeatMonths) => set({ repeatMonths })}
              />
            ) : null}
            <Field label={s.firstMonth} htmlFor="schedule-first" error={fieldError("first_month")}>
              <Input
                id="schedule-first"
                type="month"
                value={draft.firstMonth}
                onChange={(event) => set({ firstMonth: event.target.value })}
              />
            </Field>
            {every ? (
              <Field label={s.lastMonth} htmlFor="schedule-last" error={fieldError("last_month")}>
                <Input
                  id="schedule-last"
                  type="month"
                  min={draft.firstMonth || undefined}
                  value={draft.lastMonth}
                  onChange={(event) => set({ lastMonth: event.target.value })}
                />
              </Field>
            ) : null}
          </div>
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <NumberInput
              id="schedule-remind"
              label={s.remind}
              error={fieldError("remind")}
              value={draft.remindDaysBefore}
              onChange={(remindDaysBefore) => set({ remindDaysBefore })}
            />
            <label className="flex items-center gap-2 pb-2 text-sm">
              <Checkbox
                checked={draft.remindOverdue}
                onCheckedChange={(checked) => set({ remindOverdue: checked === true })}
              />
              {s.remindOverdue}
            </label>
          </div>
        </fieldset>

        <section className="qs-preview" aria-label={s.preview} aria-live="polite">
          <h3>{s.preview}</h3>
          {blocking.length > 0 ? (
            <p>{s.previewWaiting}</p>
          ) : preview.isError && !preview.settling ? (
            <p className="text-destructive">
              {failureText(t, preview.error, s.previewFailed)}{" "}
              <button type="button" className="underline" onClick={() => void preview.refetch()}>
                {t.tryAgain}
              </button>
            </p>
          ) : !shown ? (
            <p>{t.reach.counting}</p>
          ) : (
            <PreviewBody
              preview={shown}
              draft={draft}
              editing={editing}
              timezone={timezone}
              language={language}
              s={s}
            />
          )}
        </section>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </QuestionnaireDialog>
  );
}

function NumberInput({
  id,
  label,
  hint,
  error,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  error: string | null;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Input
        id={id}
        inputMode="numeric"
        className="w-24"
        maxLength={2}
        value={value}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
      />
    </Field>
  );
}

/** The chosen tests with "once per person" beside each (also when adding tests). */
export function ChosenTests({
  tests,
  every,
  onceLabel,
  onceHint,
  draftLabel,
  removeLabel,
  questions,
  onChange,
}: {
  tests: FormTest[];
  /** The schedule repeats, so "once" is a real choice. */
  every: boolean;
  onceLabel: string;
  onceHint: string;
  draftLabel: string;
  removeLabel: (title: string) => string;
  questions: (count: number) => string;
  onChange: (tests: FormTest[]) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <ul className="qs-chosen">
        {tests.map((test) => (
          <li key={test.id}>
            <span className="min-w-0 flex-1">
              <b>{test.title}</b>
              <small>
                {test.code}
                {test.itemCount !== undefined ? `, ${questions(test.itemCount)}` : ""}
                {test.state === "draft" ? `, ${draftLabel}` : ""}
              </small>
            </span>
            {every ? (
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={test.once}
                  aria-label={`${onceLabel}: ${test.title}`}
                  onCheckedChange={(checked) =>
                    onChange(
                      tests.map((row) =>
                        row.id === test.id ? { ...row, once: checked === true } : row,
                      ),
                    )
                  }
                />
                {onceLabel}
              </label>
            ) : null}
            <button
              type="button"
              className="qs-icon-button"
              aria-label={removeLabel(test.title)}
              onClick={() => onChange(tests.filter((row) => row.id !== test.id))}
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {every ? <p className="text-xs text-muted-foreground">{onceHint}</p> : null}
    </div>
  );
}

function PreviewBody({
  preview,
  draft,
  editing,
  timezone,
  language,
  s,
}: {
  preview: SchedulePreview;
  draft: ScheduleDraft;
  editing: boolean;
  timezone: string;
  language: "en" | "ar";
  s: (typeof schedulesEn)["form"];
}) {
  const { t } = useAssignStrings();
  const left = new Set([...preview.refused, ...preview.skipped].map((row) => row.instrument_id));
  const load = questionTotal(draft.tests.filter((test) => !left.has(test.id)));
  return (
    <>
      <p className="font-medium text-foreground">
        {preview.count === 0 ? t.reach.nobody : t.reach.reaches(t.people(preview.count))}
      </p>
      {load > 0 ? <p>{s.load(t.questions(load))}</p> : null}
      <p className="font-medium">{s.openings}</p>
      {preview.windows.length === 0 ? (
        <p className="text-destructive">{s.noOpenings}</p>
      ) : (
        <ol className="qs-windows">
          {preview.windows.map((window) => (
            <li key={window.period}>
              {s.window(
                dayText(dayIn(Date.parse(window.opens_at), timezone), language, true),
                dayText(lastDay(window.closes_at, timezone), language, true),
              )}
            </li>
          ))}
        </ol>
      )}
      {editing ? null : (
        <TestLists
          t={t}
          before
          schedule
          lists={outcomeOf(draft.tests, {
            assignedIds: [],
            published: preview.to_publish.map((row) => row.instrument_id),
            skipped: preview.skipped,
            refused: preview.refused,
          })}
        />
      )}
    </>
  );
}
