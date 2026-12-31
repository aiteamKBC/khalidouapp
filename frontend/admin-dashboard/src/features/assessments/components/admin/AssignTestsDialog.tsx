// Several tests at once, one assigned rule per test (POST
// /assessments/rules/bulk-assign, specs 015 and 024). Opened for people or a
// team (the tests are chosen here) or for tests ticked in the bank (the people
// are chosen here). A test that can't go out never stops the others: each
// refusal and each "already assigned" is listed with its reason.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import {
  BULK_LIMITS,
  bulkBody,
  bulkIssues,
  changedReach,
  localDay,
  type BulkAssignBody,
  type BulkPreview,
  type BulkTarget,
} from "../../model/assignments";
import { NO_WINDOW, windowBody, ZONE_PENDING } from "../../model/own-device";
import {
  assignableCount,
  dayText,
  listsFromError,
  newAudience,
  outcomeOf,
  type AudienceDraft,
  type FormTest,
  type Outcome,
} from "../../model/schedules";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, newRequestKey } from "../../queries/admin-common";
import { useBulkPreview, useRuleActions } from "../../queries/assignments";
import { useCompanyZone } from "../../queries/own-device";
import { AudiencePicker } from "../questionnaires/assign/AudiencePicker";
import { QuestionnaireDialog } from "../questionnaires/assign/dialog";
import { OutcomeDialog } from "../questionnaires/assign/OutcomeDialog";
import { failureDetails, failureText, useAssignStrings } from "../questionnaires/assign/strings";
import { TestChecklist } from "../questionnaires/assign/TestChecklist";
import { TestLists } from "../questionnaires/assign/TestLists";
import { ExamWindowFields } from "./ExamWindowFields";
import { Field } from "./AdminParts";

const targetOf = (audience: AudienceDraft): BulkTarget =>
  audience.who === "everyone"
    ? { everyone: true }
    : audience.who === "teams"
      ? { teamIds: audience.teamIds }
      : { employeeIds: audience.employeeIds };

/** Spec 022: the exam window joins the body only when one is set. */
function withWindow(
  body: BulkAssignBody,
  slot: { available_from: string | null; available_until: string | null },
): BulkAssignBody {
  if (slot.available_from) body.available_from = slot.available_from;
  if (slot.available_until) body.available_until = slot.available_until;
  return body;
}

/** Titles typed for own-device tests that are still chosen; exams keep their own. */
const chosenTitles = (tests: FormTest[], typed: Record<string, string>) =>
  Object.fromEntries(
    tests
      .filter((test) => test.track === "open" && typed[test.id]?.trim())
      .map((test) => [test.id, typed[test.id].trim()]),
  );

export function AssignTestsDialog({
  target: fixedTarget,
  who,
  tests: fixedTests,
  close,
  onDone,
}: {
  /** People or a team already chosen; the tests are chosen here. */
  target?: BulkTarget;
  /** "Sara Ali" or "Sales", for the title; several people are counted instead. */
  who?: string;
  /** Tests ticked in the bank; the people are chosen here. */
  tests?: FormTest[];
  close: () => void;
  onDone?: () => void;
}) {
  const { t, language } = useAssignStrings();
  const s = t.dialog;
  const isHr = Boolean(useAssessmentAccess().data?.is_hr);
  const actions = useRuleActions();
  const [tests, setTests] = useState<FormTest[]>(fixedTests ?? []);
  const [audience, setAudience] = useState(() => newAudience(isHr));
  const target = fixedTarget ?? targetOf(audience);
  const [dueOn, setDueOn] = useState("");
  const [slot, setSlot] = useState(NO_WINDOW);
  const [typedTitles, setTypedTitles] = useState<Record<string, string>>({});
  const titles = chosenTitles(tests, typedTitles);
  const zone = useCompanyZone();
  // The window is for exams; it goes (with what was typed) when none is chosen.
  const hasExam = tests.some((test) => test.track !== "open");
  const timing = windowBody(
    hasExam ? slot.from : "",
    hasExam ? slot.until : "",
    hasExam ? zone.timeZone : "UTC",
  );
  const [step, setStep] = useState<"choose" | "confirm">("choose");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // One key for the dialog's whole life, and a lock set in the click itself:
  // neither a double click nor a retry after a lost answer assigns twice.
  const [requestKey] = useState(newRequestKey);
  const sending = useRef(false);

  const today = localDay(new Date().toISOString());
  const testIds = tests.map((test) => test.id);
  const issues = bulkIssues(target, testIds, dueOn, today);
  const problems = [
    ...issues.map((issue) => t.issues[issue]),
    // The window fields say themselves that the zone is loading.
    ...timing.problems
      .filter((problem) => problem !== ZONE_PENDING)
      .map((problem) => t.windowFields.problems[problem] ?? problem),
  ];
  const body =
    issues.length === 0 && timing.problems.length === 0
      ? withWindow({ ...bulkBody(target, testIds, dueOn), publish_ready: true }, timing.body)
      : null;
  const preview = useBulkPreview(body);
  const shown = preview.settling ? undefined : preview.data;
  const going = assignableCount(tests.length, shown);
  const ready = body !== null && shown !== undefined && !preview.isFetching && going > 0;
  const saving = actions.bulk.isPending;
  const reach = t.people(shown?.reach ?? 0);
  // "Everyone" says here whether people hired later are included, before saving.
  const later = !("everyone" in target)
    ? null
    : timing.body.available_from || timing.body.available_until
      ? s.laterWindow
      : dueOn
        ? s.laterDue
        : s.laterAll;
  const touched = fixedTests
    ? audience.teamIds.length + audience.employeeIds.length > 0
    : tests.length > 0;

  const title = fixedTarget
    ? s.title(
        "employeeIds" in fixedTarget && (fixedTarget.employeeIds.length > 1 || !who)
          ? t.people(fixedTarget.employeeIds.length)
          : (who ?? ""),
      )
    : s.titleTests(t.tests(tests.length));

  const save = () => {
    if (!body || !shown || sending.current) return;
    sending.current = true;
    setError(null);
    actions.bulk.mutate(
      {
        ...body,
        ...(Object.keys(titles).length > 0 ? { titles } : {}),
        confirmed_reach: shown.reach,
        request_key: requestKey,
      },
      {
        onSuccess: (result) => {
          const done = outcomeOf(tests, {
            assignedIds: result.rules.map((rule) => rule.instrument_id),
            published: result.published,
            skipped: result.skipped,
            refused: result.refused,
          });
          onDone?.();
          if (done.published.length + done.skipped.length + done.refused.length > 0) {
            setOutcome(done);
            return;
          }
          toast.success(s.done(t.tests(done.assigned.length)));
          close();
        },
        onError: (failure) => {
          const code = errorCode(failure);
          const details = failureDetails(failure);
          if (code === "ASSESSMENT_BULK_NOTHING") {
            setOutcome(outcomeOf(tests, { assignedIds: [], ...listsFromError(details) }));
            return;
          }
          setStep("choose");
          if (code === "ASSESSMENT_REACH_CHANGED") {
            const count = changedReach(details);
            setError(s.changed(count === null ? null : t.people(count)));
          } else setError(failureText(t, failure, s.failed));
          void preview.refetch();
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  if (outcome) return <OutcomeDialog outcome={outcome} close={close} />;

  if (step === "confirm")
    return (
      <QuestionnaireDialog
        wide
        busy={saving}
        title={s.confirmTitle(t.tests(going), reach)}
        description={s.confirmText(dueOn ? dayText(dueOn, language, true) : null)}
        close={close}
        footer={
          <>
            <Button variant="outline" onClick={() => setStep("choose")} disabled={saving}>
              {t.goBack}
            </Button>
            <Button loading={saving} disabled={saving || !shown} onClick={save}>
              {s.save(t.tests(going), reach)}
            </Button>
          </>
        }
      >
        {later ? <LaterNote text={later} /> : null}
        {shown ? <ChosenLists tests={tests} preview={shown} titles={titles} withGoing /> : null}
      </QuestionnaireDialog>
    );

  return (
    <QuestionnaireDialog
      wide
      title={title}
      description={s.description}
      close={close}
      footer={
        <>
          <Button variant="outline" onClick={close}>
            {t.cancel}
          </Button>
          <Button
            disabled={!ready}
            onClick={() => {
              setError(null);
              setStep("confirm");
            }}
          >
            {s.review}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        {fixedTests ? (
          <AudiencePicker
            value={audience}
            onChange={(patch) => setAudience((current) => ({ ...current, ...patch }))}
          />
        ) : (
          <TestChecklist
            chosen={tests}
            max={BULK_LIMITS.tests}
            onToggle={(test, on) =>
              setTests((current) => [
                ...current.filter((row) => row.id !== test.id),
                ...(on ? [test] : []),
              ])
            }
          />
        )}
        <Field label={s.due} htmlFor="bulk-due-on">
          <div className="flex items-center gap-2">
            <Input
              id="bulk-due-on"
              type="date"
              className="w-44"
              min={today}
              value={dueOn}
              onChange={(event) => setDueOn(event.target.value)}
            />
            {dueOn ? (
              <Button size="sm" variant="ghost" onClick={() => setDueOn("")}>
                {s.noDue}
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">{s.dueHint}</p>
        </Field>
        <AssignHelp isHr={isHr} />
        {hasExam ? (
          <ExamWindowFields
            value={slot}
            onChange={setSlot}
            zone={zone}
            idPrefix="bulk-window"
            s={t.windowFields}
          />
        ) : null}
        {tests.some((test) => test.track === "open") ? (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">{s.titles}</legend>
            <p className="text-xs text-muted-foreground">{s.titlesHint}</p>
            {tests
              .filter((test) => test.track === "open")
              .map((test) => (
                <Input
                  key={test.id}
                  aria-label={s.titleFor(test.title)}
                  placeholder={test.title}
                  maxLength={240}
                  value={typedTitles[test.id] ?? ""}
                  onChange={(event) =>
                    setTypedTitles((current) => ({ ...current, [test.id]: event.target.value }))
                  }
                />
              ))}
          </fieldset>
        ) : null}
        {later ? <LaterNote text={later} /> : null}
        {touched && problems.length > 0 ? (
          <ul className="grid list-disc gap-0.5 ps-5 text-sm text-destructive" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        {body ? (
          <ReachPanel
            preview={shown}
            updating={preview.isFetching}
            failure={preview.isError && !preview.settling ? preview.error : null}
            retry={() => void preview.refetch()}
            tests={tests}
          />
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

/** What this dialog leaves to another screen, and where that is. */
function AssignHelp({ isHr }: { isHr: boolean }) {
  const { help } = useAssignStrings().t.dialog;
  const rows = [
    [help.close, help.closeText],
    [help.care, help.careText],
    [help.conduct, help.conductText],
  ];
  return (
    <details className="rounded-lg border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{help.title}</summary>
      <dl className="mt-3 grid gap-3">
        {rows.map(([name, text]) => (
          <div key={name}>
            <dt className="font-medium">{name}</dt>
            <dd className="text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
      {isHr ? (
        <Link
          to="/assessments/settings"
          search={{ tab: "questionnaires" }}
          className="mt-3 inline-block underline underline-offset-4"
        >
          {help.careLink}
        </Link>
      ) : null}
    </details>
  );
}

const LaterNote = ({ text }: { text: string }) => (
  <p role="note" className="rounded-lg border border-border p-3 text-sm">
    {text}
  </p>
);

function ChosenLists({
  tests,
  preview,
  titles = {},
  withGoing = false,
}: {
  tests: FormTest[];
  preview: BulkPreview;
  titles?: Record<string, string>;
  withGoing?: boolean;
}) {
  const { t } = useAssignStrings();
  const left = new Set(
    [...preview.refused, ...(preview.skipped ?? [])].map((row) => row.instrument_id),
  );
  const going = tests.filter((test) => !left.has(test.id));
  return (
    <>
      {withGoing ? (
        <ul className="grid gap-1 rounded-lg border border-border p-3 text-sm">
          {going.map((test) => (
            <li key={test.id} className="flex justify-between gap-3">
              <span>
                <span className="font-medium">{test.title}</span>
                {titles[test.id] ? (
                  <span className="block text-xs text-muted-foreground">
                    {t.dialog.shownAs(titles[test.id])}
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">{test.code}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <TestLists
        t={t}
        before
        lists={outcomeOf(tests, {
          assignedIds: [],
          published: preview.to_publish?.map((row) => row.instrument_id),
          skipped: preview.skipped,
          refused: preview.refused,
        })}
      />
    </>
  );
}

/** "This reaches N people", the list (first 50), and the tests left alone. */
function ReachPanel({
  preview,
  updating,
  failure,
  retry,
  tests,
}: {
  preview: BulkPreview | undefined;
  updating: boolean;
  failure: unknown;
  retry: () => void;
  tests: FormTest[];
}) {
  const { t } = useAssignStrings();
  const s = t.reach;
  const [open, setOpen] = useState(false);
  if (failure)
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
        <p className="text-destructive">{failureText(t, failure, s.failed)}</p>
        <button type="button" className="mt-1 underline" onClick={retry}>
          {t.tryAgain}
        </button>
      </div>
    );
  if (!preview)
    return (
      <p
        className="rounded-lg border border-border p-3 text-sm text-muted-foreground"
        aria-live="polite"
      >
        {s.counting}
      </p>
    );
  const more = preview.reach - preview.people.length;
  return (
    <section
      className="grid gap-3 rounded-lg border border-border p-3"
      aria-live="polite"
      aria-label={s.label}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {preview.reach === 0 ? s.nobody : s.reaches(t.people(preview.reach))}
          {updating ? (
            <span className="ms-2 text-xs font-normal text-muted-foreground">{t.updating}</span>
          ) : null}
        </p>
        {preview.people.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? s.hide : s.see}
          </Button>
        ) : null}
      </div>
      {preview.reach === 0 ? <p className="text-sm text-muted-foreground">{s.nobodyHint}</p> : null}
      {open && preview.people.length > 0 ? (
        <>
          <ul className="max-h-48 divide-y divide-border overflow-auto rounded-md border border-border text-sm">
            {preview.people.map((person) => (
              <li key={person.employee_id} className="flex justify-between gap-3 px-3 py-1.5">
                <span>{person.name}</span>
                <span className="text-xs text-muted-foreground">{person.team ?? s.noTeam}</span>
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <p className="text-xs text-muted-foreground">
              {s.more(preview.people.length, t.people(more))}
            </p>
          ) : null}
        </>
      ) : null}
      {assignableCount(tests.length, preview) === 0 ? (
        <p className="text-sm font-medium text-destructive">{s.nothing}</p>
      ) : null}
      <ChosenLists tests={tests} preview={preview} />
    </section>
  );
}
