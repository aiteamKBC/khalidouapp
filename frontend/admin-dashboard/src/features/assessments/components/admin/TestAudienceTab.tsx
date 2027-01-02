// Test editor, "Audience and delivery": who gets this test (its rules) and the
// per-test rules for taking it (approval, attempts, wait, level order,
// must-pass-first, result release). Mounted only while the tab is open.
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { TestDetail } from "../../model/admin-types";
import {
  APPROVAL_TEXT,
  DELIVERY_TEXT,
  RESULT_RELEASE_TEXT,
  approvalChoices,
  canAddRules,
  countText,
  limitsBody,
  limitsChanged,
  limitsDraft,
  limitsProblems,
  timingPhrase,
  type LimitsDraft,
  type ResultRelease,
  type Rule,
  type TestDetailWithRules,
  type TestLimits,
  type ApprovalMode,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { ruleErrorText, useRules, useTestLimits } from "../../queries/assignments";
import { Empty, Field, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { RuleActionsMenu, RuleStatusBadge, TestPicker, type PickedTest } from "./assignments-ui";
import { RuleEditorDialog } from "./RuleEditor";

export function TestAudienceTab({ detail }: { detail: TestDetail }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const full = detail as TestDetailWithRules;
  const test: PickedTest = {
    id: detail.instrument_id,
    code: detail.code,
    title: detail.title,
    track: detail.track,
    kind: detail.kind,
  };
  if (detail.kind === "staff_survey")
    return (
      <Card className="p-5 text-sm">
        <p className="font-medium">{tx("The staff survey always goes to everyone")}</p>
        <p className="mt-1 text-muted-foreground">
          {tx(
            "It opens on the 10th of each month for seven days and can't be narrowed. Its timing is set in Schedule.",
          )}
        </p>
      </Card>
    );
  return (
    <div className="grid gap-4">
      <RulesCard
        test={test}
        canAdd={canAddRules(access, detail)}
        published={detail.state === "published"}
      />
      <LimitsCard detail={full} test={test} isHr={Boolean(access?.is_hr)} />
    </div>
  );
}

function RulesCard({
  test,
  canAdd,
  published,
}: {
  test: PickedTest;
  canAdd: boolean;
  published: boolean;
}) {
  const tx = useAdminText();
  const rules = useRules({
    status: "",
    delivery: "",
    instrument_id: test.id,
    source: "",
    search: "",
    page: 1,
    page_size: 50,
  });
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">{tx("Who gets this test")}</h2>
          <p className="text-xs text-muted-foreground">
            {published
              ? tx(
                  "Each audience below gets the test in its own way. Ending one never removes results.",
                )
              : tx("You can set this up now; nobody gets the test until it is published.")}
          </p>
        </div>
        {canAdd ? (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> {tx("Add audience")}
          </Button>
        ) : null}
      </div>
      <div className="p-2">
        <QueryState query={rules} subject={tx("who gets this test")}>
          {(page) =>
            page.items.length === 0 ? (
              <div className="p-2">
                <Empty title={tx("Nobody gets this test yet")}>
                  {canAdd
                    ? test.track === "exam"
                      ? tx(
                          "Add an audience. By default the chosen teams can request it and take it at the exam link with a code from HR.",
                        )
                      : tx("Add an audience. By default the chosen teams are given it directly.")
                    : null}
                </Empty>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {page.items.map((rule) => (
                  <li
                    key={rule.id}
                    className="flex flex-wrap items-start justify-between gap-3 px-3 py-3"
                  >
                    <div className="min-w-0 text-sm">
                      <p className="font-medium">{rule.audience_phrase}</p>
                      <p className="text-xs text-muted-foreground">
                        {tx.label(DELIVERY_TEXT[rule.delivery])}. {timingPhrase(rule, formatDay)}
                        {tx(". Reached")}{" "}
                        {countText(rule.reached_count, rule.last_evaluated_at).toLowerCase()}
                        {rule.last_evaluated_at !== null
                          ? tx(", done {0}", rule.completed_count)
                          : ""}
                        .
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <RuleStatusBadge rule={rule} />
                      <RuleActionsMenu rule={rule} onEdit={setEditing} />
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </QueryState>
        {rules.data && rules.data.total > rules.data.items.length ? (
          <p className="px-3 pb-2 text-xs text-muted-foreground">
            {tx("Showing")} {rules.data.items.length} {tx("of")} {rules.data.total}
            {tx(". See every one in Assignments.")}
          </p>
        ) : null}
      </div>
      {editing ? (
        <RuleEditorDialog
          test={test}
          rule={editing === "new" ? undefined : editing}
          close={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

function LimitsCard({
  detail,
  test,
  isHr,
}: {
  detail: TestDetailWithRules;
  test: PickedTest;
  isHr: boolean;
}) {
  const tx = useAdminText();
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{tx("Rules for taking this test")}</h2>
        <p className="text-xs text-muted-foreground">
          {tx("Apply to everyone, whichever audience they come from.")}
        </p>
      </div>
      <div className="p-5">
        {detail.limits ? (
          <LimitsForm
            key={`${detail.revision}:${JSON.stringify(detail.limits)}`}
            limits={detail.limits}
            revision={detail.revision}
            test={test}
            isHr={isHr}
            canEdit={detail.can_edit || isHr}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {tx("The server hasn't sent these settings for this test. Reload the page later.")}
          </p>
        )}
      </div>
    </Card>
  );
}

function LimitsForm({
  limits,
  revision,
  test,
  isHr,
  canEdit,
}: {
  limits: TestLimits;
  revision: number;
  test: PickedTest;
  isHr: boolean;
  canEdit: boolean;
}) {
  const tx = useAdminText();
  const save = useTestLimits(test.id);
  const [form, setForm] = useState<LimitsDraft>(() => limitsDraft(limits));
  const [prerequisite, setPrerequisite] = useState<PickedTest | null>(null);
  const set = (patch: Partial<LimitsDraft>) => setForm((current) => ({ ...current, ...patch }));
  const choices = approvalChoices(isHr, test.track);
  // Keep a stored value the viewer can't choose visible (read only), never silently changed.
  const approvals: ApprovalMode[] = choices.includes(form.approval_mode)
    ? choices
    : [...choices, form.approval_mode];
  const problems = limitsProblems(form, test.id);
  const body = limitsBody(limits, form, revision);
  const changed = limitsChanged(body);
  const submit = () =>
    save.mutate(body, {
      onSuccess: () => toast.success(tx("Rules for taking this test saved.")),
      onError: (error) => toast.error(ruleErrorText(error, tx("Couldn't save these rules."))),
    });
  return (
    <fieldset disabled={!canEdit} className="grid gap-4 md:grid-cols-2">
      <Field
        label={tx("Who approves a request")}
        hint={tx(
          "A team with no leader skips the leader. A leader asking for himself skips himself.",
        )}
      >
        <Select
          value={form.approval_mode}
          onValueChange={(value) => set({ approval_mode: value as ApprovalMode })}
        >
          <SelectTrigger aria-label={tx("Who approves a request")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {approvals.map((mode) => (
              <SelectItem key={mode} value={mode} disabled={!choices.includes(mode)}>
                {tx.label(APPROVAL_TEXT[mode])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={tx("Results")}
        hint={
          form.result_release === "hr_review"
            ? tx("People see “Result waiting for HR review” until HR releases it from Results.")
            : undefined
        }
      >
        <Select
          value={form.result_release}
          onValueChange={(value) => set({ result_release: value as ResultRelease })}
        >
          <SelectTrigger aria-label={tx("Results")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(RESULT_RELEASE_TEXT) as ResultRelease[]).map((value) => (
              <SelectItem key={value} value={value}>
                {tx.label(RESULT_RELEASE_TEXT[value])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={tx("Attempts allowed")}
        htmlFor="limit-attempts"
        hint={tx("Leave empty for no limit. Reset attempts don't count.")}
      >
        <Input
          id="limit-attempts"
          inputMode="numeric"
          placeholder={tx("No limit")}
          value={form.max_attempts}
          onChange={(event) => set({ max_attempts: event.target.value.replace(/\D/g, "") })}
        />
      </Field>
      <Field
        label={tx("Days to wait before trying again")}
        htmlFor="limit-wait"
        hint={tx("Counted from the last submitted attempt. Leave empty for no wait.")}
      >
        <Input
          id="limit-wait"
          inputMode="numeric"
          placeholder={tx("No wait")}
          value={form.retake_wait_days}
          onChange={(event) => set({ retake_wait_days: event.target.value.replace(/\D/g, "") })}
        />
      </Field>
      <Field
        label={tx("Must first pass")}
        hint={
          form.prerequisite_instrument_id && !prerequisite
            ? tx("A test is already required. Pick another to change it, or clear it.")
            : tx("Leave empty when nothing must be passed first.")
        }
      >
        <div className="grid gap-2">
          <TestPicker
            label={tx("Test to pass first")}
            value={prerequisite}
            excludeId={test.id}
            onChange={(next) => {
              setPrerequisite(next);
              set({ prerequisite_instrument_id: next?.id ?? "" });
            }}
          />
          {form.prerequisite_instrument_id ? (
            <div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPrerequisite(null);
                  set({ prerequisite_instrument_id: "" });
                }}
              >
                {tx("Clear")}
              </Button>
            </div>
          ) : null}
        </div>
      </Field>
      <Field
        label={tx("Level order")}
        hint={tx("On: level N must be passed before level N+1 in the same subject.")}
      >
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={form.level_order}
            onCheckedChange={(checked) => set({ level_order: checked })}
            aria-label={tx("Level order")}
          />
          {form.level_order ? tx("Levels unlock in order") : tx("Any level can be taken")}
        </label>
      </Field>
      {problems.length > 0 ? (
        <ul
          role="alert"
          className="grid list-disc gap-0.5 ps-5 text-sm text-destructive md:col-span-2"
        >
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {canEdit ? (
        <div className="flex justify-end md:col-span-2">
          <Button
            disabled={!changed || problems.length > 0}
            loading={save.isPending}
            onClick={submit}
          >
            {tx("Save rules for taking")}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}
