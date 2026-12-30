// "Add to schedule": from the test bank (tests ticked, the schedule is chosen
// here, or a new one is made), or from a schedule's card (tests chosen here).
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { pickAdminStrings } from "../../../i18n/admin";
import { schedulesAr } from "../../../i18n/questionnaires-schedules-ar";
import { schedulesEn } from "../../../i18n/questionnaires-schedules-en";
import {
  SCHEDULE_LIMITS,
  acceptedIds,
  activeTests,
  listsFromError,
  monthIn,
  outcomeOf,
  sortSchedules,
  testInputs,
  type FormTest,
  type Outcome,
  type Schedule,
} from "../../../model/schedules";
import { useScheduleMutations, useSchedules } from "../../../queries/schedules";
import { QuestionnaireDialog } from "../assign/dialog";
import { OutcomeDialog } from "../assign/OutcomeDialog";
import { failureDetails, failureText, useAssignStrings } from "../assign/strings";
import { TestChecklist } from "../assign/TestChecklist";
import { ChosenTests, ScheduleFormDialog } from "./ScheduleFormDialog";

const NEW = "new";
const roomIn = (schedule: Schedule) => SCHEDULE_LIMITS.tests - activeTests(schedule).length;

export function AddToScheduleDialog({
  schedule: fixed,
  tests: ticked,
  close,
  onDone,
}: {
  /** Set = opened from this schedule's card. */
  schedule?: Schedule;
  /** Tests ticked in the bank. */
  tests?: FormTest[];
  close: () => void;
  onDone?: () => void;
}) {
  const { t, language } = useAssignStrings();
  const strings = pickAdminStrings(language, schedulesEn, schedulesAr);
  const s = strings.add;
  const list = useSchedules(!fixed);
  const { addTests } = useScheduleMutations();
  const [tests, setTests] = useState<FormTest[]>(ticked ?? []);
  const [choice, setChoice] = useState("");
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const sending = useRef(false);

  const open = sortSchedules(list.data?.items ?? []).filter(
    (row) => row.can_edit && row.status !== "ended",
  );
  const picked = choice || (list.data && open.length === 0 ? NEW : "");
  const schedule = fixed ?? open.find((row) => row.id === picked);
  const room = schedule ? roomIn(schedule) : SCHEDULE_LIMITS.tests;
  const tooMany = tests.length > room;
  const isNew = !fixed && picked === NEW;
  const saving = addTests.isPending;

  const save = () => {
    if (!schedule || sending.current) return;
    sending.current = true;
    setError(null);
    const sent = testInputs(tests, schedule.repeat);
    addTests.mutate(
      {
        id: schedule.id,
        body: { tests: sent, publish_ready: true, expected_revision: schedule.revision },
      },
      {
        onSuccess: (result) => {
          const done = outcomeOf(tests, {
            assignedIds: acceptedIds(sent, result),
            published: result.published,
            skipped: result.skipped,
            refused: result.refused,
          });
          if (done.assigned.length > 0) onDone?.();
          if (done.published.length + done.skipped.length + done.refused.length > 0) {
            setOutcome(done);
            return;
          }
          toast.success(s.done(schedule.name));
          close();
        },
        onError: (failure) => {
          const lists = listsFromError(failureDetails(failure));
          if (lists.refused.length + lists.skipped.length > 0)
            setOutcome(outcomeOf(tests, { assignedIds: [], ...lists }));
          else setError(failureText(t, failure, s.failed));
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  if (outcome) return <OutcomeDialog schedule outcome={outcome} close={close} />;
  if (making && list.data)
    return (
      <ScheduleFormDialog
        tests={tests}
        timezone={list.data.timezone}
        thisMonth={monthIn(Date.now(), list.data.timezone)}
        close={close}
        onDone={onDone}
      />
    );

  const form = strings.form;
  const chosen = (
    <ChosenTests
      tests={tests}
      every={schedule ? schedule.repeat === "every_months" : false}
      onceLabel={form.onceLabel}
      onceHint={form.onceHint}
      draftLabel={form.draft}
      removeLabel={form.removeTest}
      questions={t.questions}
      onChange={setTests}
    />
  );
  return (
    <QuestionnaireDialog
      wide
      busy={saving}
      title={fixed ? s.testsTitle(fixed.name) : s.title(t.tests(tests.length))}
      description={fixed ? s.testsText : s.description}
      close={close}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={saving}>
            {t.cancel}
          </Button>
          <Button
            loading={saving}
            disabled={saving || tests.length === 0 || tooMany || (!isNew && !schedule)}
            onClick={isNew ? () => setMaking(true) : save}
          >
            {isNew ? s.next : s.save}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        {fixed ? null : list.isPending ? (
          <p className="text-sm text-muted-foreground" role="status">
            {t.loading}
          </p>
        ) : list.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {failureText(t, list.error, s.failed)}{" "}
            <button type="button" className="underline" onClick={() => void list.refetch()}>
              {t.tryAgain}
            </button>
          </p>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="qs-legend">{s.choose}</legend>
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">{s.none}</p>
            ) : (
              <RadioGroup
                dir={t.dir}
                className="qs-chosen gap-0"
                aria-label={s.choose}
                value={picked}
                onValueChange={setChoice}
              >
                {[...open, null].map((row) => (
                  <label key={row?.id ?? NEW} className="qs-choice">
                    <RadioGroupItem
                      value={row?.id ?? NEW}
                      aria-label={row?.name ?? s.newOne}
                      disabled={row !== null && roomIn(row) === 0}
                    />
                    <span className="min-w-0 flex-1">
                      <b>{row?.name ?? s.newOne}</b>
                      {row ? (
                        <small>
                          {strings.list.days(row.open_day, row.open_days)}. {s.room(roomIn(row))}
                        </small>
                      ) : null}
                    </span>
                  </label>
                ))}
              </RadioGroup>
            )}
          </fieldset>
        )}
        {fixed ? (
          <TestChecklist
            openOnly
            max={Math.max(0, room)}
            hidden={activeTests(fixed).map((test) => test.instrument_id)}
            chosen={tests}
            onToggle={(test, on) =>
              setTests((current) => [
                ...current.filter((row) => row.id !== test.id),
                ...(on ? [test] : []),
              ])
            }
          >
            {chosen}
          </TestChecklist>
        ) : isNew ? null : (
          chosen
        )}
        {tooMany ? (
          <p role="alert" className="text-sm text-destructive">
            {s.tooMany(Math.max(0, room))}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </QuestionnaireDialog>
  );
}
