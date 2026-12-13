// "Assign tests" from the People page or a person's profile: a rule for the
// named people (POST /assessments/rules with a people audience).
import { useState } from "react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  DELIVERY_HINT,
  DELIVERY_TEXT,
  confirmCount,
  defaultDelivery,
  draftProblems,
  draftToBody,
  needsConfirmation,
  newRuleDraft,
  peopleAudience,
  type Delivery,
  type RuleDraft,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { newRequestKey } from "../../queries/admin-common";
import { confirmDetails, ruleErrorText, useRuleActions } from "../../queries/assignments";
import { Field } from "./AdminParts";
import { ConfirmReachDialog, TestPicker, type PickedTest } from "./assignments-ui";
import { DueFields } from "./RuleEditor";

export function AssignTestsDialog({
  employeeIds,
  who,
  close,
  onDone,
}: {
  employeeIds: string[];
  /** "Sara Ali" or "12 people", for the title. */
  who: string;
  close: () => void;
  onDone?: () => void;
}) {
  const access = useAssessmentAccess().data;
  const actions = useRuleActions();
  const [test, setTest] = useState<PickedTest | null>(null);
  const [draft, setDraftState] = useState<RuleDraft>(() =>
    newRuleDraft("open", peopleAudience(employeeIds)),
  );
  const set = (patch: Partial<RuleDraft>) => setDraftState((current) => ({ ...current, ...patch }));
  const [confirm, setConfirm] = useState<{ count: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requestKey] = useState(newRequestKey);
  const problems = [
    ...new Set([
      ...(test ? [] : ["Choose a test."]),
      ...draftProblems(draft, {
        isHr: Boolean(access?.is_hr),
        ledTeamIds: access?.leader_team_ids ?? [],
        instrumentId: test?.id,
      }),
    ]),
  ];
  const count = employeeIds.length;

  const save = (confirmed?: number) => {
    setError(null);
    if (!test || problems.length > 0) return;
    if (confirmed === undefined && needsConfirmation(count)) {
      setConfirm({ count });
      return;
    }
    actions.create.mutate(
      {
        ...draftToBody(draft),
        ...(confirmed !== undefined ? { confirm_count: confirmed } : {}),
        instrument_id: test.id,
        request_key: requestKey,
      },
      {
        onSuccess: () => {
          toast.success(
            draft.delivery === "assigned"
              ? `${test.title} given to ${who}.`
              : `${test.title} is now available to ${who}.`,
          );
          onDone?.();
          close();
        },
        onError: (failure) => {
          const details = confirmDetails(failure);
          if (details) setConfirm({ count: confirmCount(details, count) });
          else {
            setConfirm(null);
            setError(ruleErrorText(failure, "Couldn't assign the test."));
          }
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => (!open && !actions.create.isPending ? close() : undefined)}
    >
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-auto">
        <DialogHeader>
          <DialogTitle>Assign a test to {who}</DialogTitle>
          <DialogDescription>
            Archived, inactive and not-hired people are skipped, and so is the test's author. You
            can change or end this later in Assessments, Assignments.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Test">
            <TestPicker
              value={test}
              onChange={(next) => {
                setTest(next);
                if (next) set({ delivery: defaultDelivery(next.track) });
              }}
            />
          </Field>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">How</legend>
            <RadioGroup
              value={draft.delivery}
              onValueChange={(value) => set({ delivery: value as Delivery })}
              className="grid gap-2 sm:grid-cols-2"
              aria-label="How they get it"
            >
              {(["assigned", "on_request"] as const).map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 text-sm"
                >
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{DELIVERY_TEXT[value]}</span>
                    <span className="block text-xs text-muted-foreground">
                      {DELIVERY_HINT[value]}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
            {draft.delivery === "assigned" ? <DueFields draft={draft} set={set} /> : null}
          </fieldset>
          {test && problems.length > 0 ? (
            <ul className="grid list-disc gap-0.5 ps-5 text-sm text-destructive" role="alert">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={actions.create.isPending}>
            Cancel
          </Button>
          <Button
            disabled={problems.length > 0}
            loading={actions.create.isPending}
            onClick={() => save()}
          >
            Assign
          </Button>
        </DialogFooter>
        {confirm ? (
          <ConfirmReachDialog
            count={confirm.count}
            everyone={false}
            testTitle={test?.title ?? "the test"}
            delivery={draft.delivery}
            saving={actions.create.isPending}
            onConfirm={(value) => save(value)}
            onCancel={() => setConfirm(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
