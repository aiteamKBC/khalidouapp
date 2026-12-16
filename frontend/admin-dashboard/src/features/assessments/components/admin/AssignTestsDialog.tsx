// "Assign tests" from the People page, a person's profile or a team's Tests tab
// (spec 015 section 6): several tests at once, one assigned rule per test
// (POST /assessments/rules/bulk-assign). The reach is shown before saving and
// always confirmed; the server checks every limit again.
import { useState } from "react";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ApiClientError } from "../../api/http";
import {
  BULK_LIMITS,
  bulkBody,
  bulkProblems,
  changedReach,
  localDay,
  peopleCount,
  reachText,
  testsCount,
  type BulkAssignBody,
  type BulkPreview,
  type BulkTarget,
} from "../../model/assignments";
import { NO_WINDOW, windowBody, ZONE_PENDING } from "../../model/own-device";
import { useCompanyZone } from "../../queries/own-device";
import { useAssessmentAccess } from "../../queries/access";
import { usePublishedTests } from "../../queries/admin-bank";
import { errorCode, newRequestKey } from "../../queries/admin-common";
import { ruleErrorText, useBulkPreview, useRuleActions } from "../../queries/assignments";
import { Field } from "./AdminParts";
import { formatDay, useDebounced } from "./admin-ui";
import type { PickedTest } from "./assignments-ui";
import { ExamWindowFields } from "./ExamWindowFields";

/** Spec 022: the exam window joins the body only when one is set. */
function withWindow(
  body: BulkAssignBody,
  slot: { available_from: string | null; available_until: string | null },
): BulkAssignBody {
  if (slot.available_from) body.available_from = slot.available_from;
  if (slot.available_until) body.available_until = slot.available_until;
  return body;
}

type Step = "choose" | "confirm";

export function AssignTestsDialog({
  target,
  who,
  close,
  onDone,
}: {
  target: BulkTarget;
  /** "Sara Ali", "12 people" or "Sales", for the title. */
  who: string;
  close: () => void;
  onDone?: () => void;
}) {
  const actions = useRuleActions();
  const [tests, setTests] = useState<PickedTest[]>([]);
  const [dueOn, setDueOn] = useState("");
  const [slot, setSlot] = useState(NO_WINDOW);
  const zone = useCompanyZone();
  const timing = windowBody(slot.from, slot.until, zone.timeZone);
  const [step, setStep] = useState<Step>("choose");
  const [error, setError] = useState<string | null>(null);
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const today = localDay(new Date().toISOString());
  const testIds = tests.map((test) => test.id);
  const problems = [...bulkProblems(target, testIds, dueOn, today), ...timing.problems];
  // The window fields say themselves that the zone is loading.
  const shownProblems = problems.filter((problem) => problem !== ZONE_PENDING);
  const body =
    problems.length === 0 ? withWindow(bulkBody(target, testIds, dueOn), timing.body) : null;
  const preview = useBulkPreview(body);
  const shown = preview.settling ? undefined : preview.data;
  const ready =
    body !== null &&
    shown !== undefined &&
    !preview.isFetching &&
    shown.refused.length === 0 &&
    shown.reach > 0;
  const saving = actions.bulk.isPending;

  const toggle = (test: PickedTest, on: boolean) =>
    setTests((current) => [...current.filter((row) => row.id !== test.id), ...(on ? [test] : [])]);

  const save = () => {
    if (!body || !shown) return;
    setError(null);
    actions.bulk.mutate(
      { ...body, confirmed_reach: shown.reach, request_key: requestKey },
      {
        onSuccess: (result) => {
          toast.success(`${testsCount(result.rules.length)} assigned to ${who}.`);
          onDone?.();
          close();
        },
        onError: (failure) => {
          // Nothing was saved: the next try is a new request.
          setRequestKey(newRequestKey());
          setStep("choose");
          const code = errorCode(failure);
          const details = failure instanceof ApiClientError ? failure.details : undefined;
          if (code === "ASSESSMENT_REACH_CHANGED") {
            const reach = changedReach(details);
            setError(
              reach === null
                ? "Who this reaches has changed. Check the list and review again."
                : `Who this reaches has changed: it now reaches ${peopleCount(reach)}. Check the list and review again.`,
            );
          } else if (code === "ASSESSMENT_BULK_REFUSED") {
            setError("Some tests can't be assigned. Remove them and try again.");
          } else {
            setError(ruleErrorText(failure, "Couldn't assign the tests."));
          }
          void preview.refetch();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => (!open && !saving ? close() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-auto">
        {step === "choose" ? (
          <>
            <DialogHeader>
              <DialogTitle>Assign tests to {who}</DialogTitle>
              <DialogDescription>
                Each test is given directly and appears in their to-do. Archived, inactive and
                not-hired people are skipped. You can change or end each one later in Assessments,
                Assignments.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5">
              <TestChecklist chosen={tests} onToggle={toggle} />
              <Field label="Due date (optional)" htmlFor="bulk-due-on">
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
                      No due date
                    </Button>
                  ) : null}
                </div>
              </Field>
              <ExamWindowFields
                value={slot}
                onChange={setSlot}
                zone={zone}
                idPrefix="bulk-window"
              />
              {tests.length > 0 && shownProblems.length > 0 ? (
                <ul className="grid list-disc gap-0.5 ps-5 text-sm text-destructive" role="alert">
                  {shownProblems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              ) : null}
              {body ? (
                <ReachPanel
                  preview={shown}
                  updating={preview.isFetching}
                  failed={preview.isError && !preview.settling}
                  failure={preview.error}
                  retry={() => void preview.refetch()}
                  tests={tests}
                  remove={(id) => setTests((current) => current.filter((row) => row.id !== id))}
                />
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={!ready}
                onClick={() => {
                  setError(null);
                  setStep("confirm");
                }}
              >
                Review
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                Assign {testsCount(tests.length)} to {peopleCount(shown?.reach ?? 0)}?
              </DialogTitle>
              <DialogDescription>
                Each of them is given these tests directly and sees them in their to-do
                {body?.due_at ? `, due ${formatDay(body.due_at)}` : ", with no due date"}.
              </DialogDescription>
            </DialogHeader>
            <ul className="grid gap-1 rounded-lg border border-border p-3 text-sm">
              {tests.map((test) => (
                <li key={test.id} className="flex justify-between gap-3">
                  <span className="font-medium">{test.title}</span>
                  <span className="text-xs text-muted-foreground">{test.code}</span>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep("choose")} disabled={saving}>
                Go back
              </Button>
              <Button loading={saving} onClick={save}>
                {`Assign ${testsCount(tests.length)} to ${peopleCount(shown?.reach ?? 0)}`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Published tests this admin may give, ticked one by one (at most 20).
 * Leaders only get tests they wrote (the bank sends them nothing else);
 * the staff survey never takes a rule.
 */
function TestChecklist({
  chosen,
  onToggle,
}: {
  chosen: PickedTest[];
  onToggle: (test: PickedTest, on: boolean) => void;
}) {
  const access = useAssessmentAccess().data;
  const [search, setSearch] = useState("");
  const settled = useDebounced(search, 300);
  const tests = usePublishedTests("", true, settled);
  const rows = (tests.data?.data ?? []).filter(
    (row) =>
      row.kind !== "staff_survey" && (access?.is_hr || (row.can_edit && !row.content_withheld)),
  );
  const chosenIds = new Set(chosen.map((test) => test.id));
  const full = chosen.length >= BULK_LIMITS.tests;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-semibold">Tests</legend>
      {chosen.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Chosen tests">
          {chosen.map((test) => (
            <li
              key={test.id}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 py-0.5 ps-2 pe-1 text-xs"
            >
              {test.title}
              <button
                type="button"
                className="rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                aria-label={`Remove ${test.title}`}
                onClick={() => onToggle(test, false)}
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          Tick one or more published tests, up to {BULK_LIMITS.tests}.
        </p>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          aria-label="Search tests"
          placeholder="Search title or code"
          className="ps-8"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="max-h-56 overflow-auto rounded-lg border border-border">
        {tests.isError ? (
          <p className="p-3 text-sm text-destructive">
            Couldn't load tests.{" "}
            <button type="button" className="underline" onClick={() => void tests.refetch()}>
              Try again
            </button>
          </p>
        ) : tests.isPending ? (
          <p className="p-3 text-sm text-muted-foreground">Loading tests…</p>
        ) : rows.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">
            {settled
              ? "No published test matches this search."
              : access?.is_hr
                ? "No published tests yet."
                : "You have no published tests yet. Only tests you wrote can be assigned."}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((row) => {
              const on = chosenIds.has(row.instrument_id);
              return (
                <li key={row.instrument_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                    <Checkbox
                      checked={on}
                      disabled={!on && full}
                      onCheckedChange={(value) =>
                        onToggle(
                          {
                            id: row.instrument_id,
                            code: row.code,
                            title: row.title,
                            track: row.track,
                            kind: row.kind,
                          },
                          value === true,
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                    <span className="text-xs text-muted-foreground">{row.code}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {full ? (
        <p className="text-xs text-muted-foreground">
          That's {BULK_LIMITS.tests} tests, the most at once.
        </p>
      ) : null}
    </fieldset>
  );
}

/** "This reaches N people", the list (first 50), and the tests the server refuses. */
function ReachPanel({
  preview,
  updating,
  failed,
  failure,
  retry,
  tests,
  remove,
}: {
  preview: BulkPreview | undefined;
  updating: boolean;
  failed: boolean;
  failure: unknown;
  retry: () => void;
  tests: PickedTest[];
  remove: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const titles = new Map(tests.map((test) => [test.id, test.title]));
  if (failed) {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">
        <p className="text-destructive">
          {ruleErrorText(failure, "Couldn't count who this reaches.")}
        </p>
        <button type="button" className="mt-1 underline" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (!preview) {
    return (
      <p
        className="rounded-lg border border-border p-3 text-sm text-muted-foreground"
        aria-live="polite"
      >
        Counting who this reaches…
      </p>
    );
  }
  const more = preview.reach - preview.people.length;
  return (
    <section
      className="grid gap-2 rounded-lg border border-border p-3"
      aria-live="polite"
      aria-label="Who this reaches"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {reachText(preview.reach)}
          {updating ? (
            <span className="ms-2 text-xs font-normal text-muted-foreground">Updating…</span>
          ) : null}
        </p>
        {preview.people.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen((value) => !value)}>
            {open ? "Hide the list" : "See the list"}
          </Button>
        ) : null}
      </div>
      {preview.reach === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nobody here can be given these tests. They may be archived, not hired or outside your
          teams.
        </p>
      ) : null}
      {open && preview.people.length > 0 ? (
        <>
          <ul className="max-h-48 divide-y divide-border overflow-auto rounded-md border border-border text-sm">
            {preview.people.map((person) => (
              <li key={person.employee_id} className="flex justify-between gap-3 px-3 py-1.5">
                <span>{person.name}</span>
                <span className="text-xs text-muted-foreground">{person.team ?? "No team"}</span>
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <p className="text-xs text-muted-foreground">
              Showing the first {preview.people.length}, and {peopleCount(more)} more.
            </p>
          ) : null}
        </>
      ) : null}
      {preview.refused.length > 0 ? (
        <div role="alert" className="grid gap-1.5 border-t border-border pt-2">
          <p className="text-sm font-medium text-destructive">
            {preview.refused.length === 1
              ? "One test can't be assigned. Remove it to continue."
              : `${preview.refused.length} tests can't be assigned. Remove them to continue.`}
          </p>
          <ul className="grid gap-1 text-sm">
            {preview.refused.map((row) => (
              <li
                key={row.instrument_id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  <span className="font-medium">{titles.get(row.instrument_id) ?? "A test"}</span>
                  <span className="text-muted-foreground">: {row.reason}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => remove(row.instrument_id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
