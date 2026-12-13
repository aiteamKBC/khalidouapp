// Shared pieces of the "Who is this for?" screens: test picker, status badge,
// rule actions (pause, resume, end, duplicate) and the reach confirmation.
import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import type { AssessmentKind, Track } from "../../model/contracts";
import {
  DELIVERY_TEXT,
  RULE_STATUS_TEXT,
  RULE_STATUS_TONE,
  ruleActions,
  type Delivery,
  type Rule,
  type RuleAction,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { newRequestKey } from "../../queries/admin-common";
import { usePublishedTests } from "../../queries/admin-bank";
import { ruleErrorText, useRuleActions } from "../../queries/assignments";
import { Badge } from "./AdminParts";
import { useDebounced } from "./admin-ui";

export type PickedTest = {
  id: string;
  code: string;
  title: string;
  track: Track;
  kind: AssessmentKind;
};

export function RuleStatusBadge({ rule }: { rule: Pick<Rule, "status"> }) {
  return <Badge status={RULE_STATUS_TONE[rule.status]} label={RULE_STATUS_TEXT[rule.status]} />;
}

/**
 * Published tests this admin may give (one bounded page, narrowed by search).
 * Leaders only get tests they wrote; the staff survey never takes a rule.
 */
export function TestPicker({
  value,
  onChange,
  excludeId,
  label = "Test",
}: {
  value: PickedTest | null;
  onChange: (test: PickedTest | null) => void;
  excludeId?: string;
  label?: string;
}) {
  const access = useAssessmentAccess().data;
  const [search, setSearch] = useState("");
  const settled = useDebounced(search, 300);
  const tests = usePublishedTests("", true, settled);
  const rows = (tests.data?.data ?? []).filter(
    (row) =>
      row.kind !== "staff_survey" &&
      row.instrument_id !== excludeId &&
      (access?.is_hr || (row.can_edit && !row.content_withheld)),
  );
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
      <Input
        aria-label={`Search ${label.toLowerCase()}s`}
        placeholder="Search title or code"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {tests.isError ? (
        <p className="text-sm text-destructive">
          Couldn't load tests.{" "}
          <button type="button" className="underline" onClick={() => void tests.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <Select
          value={value?.id ?? ""}
          onValueChange={(id) => {
            const row = rows.find((entry) => entry.instrument_id === id);
            onChange(
              row
                ? {
                    id: row.instrument_id,
                    code: row.code,
                    title: row.title,
                    track: row.track,
                    kind: row.kind,
                  }
                : null,
            );
          }}
        >
          <SelectTrigger aria-label={label}>
            <SelectValue
              placeholder={
                tests.isPending
                  ? "Loading tests…"
                  : rows.length === 0
                    ? "No published tests match"
                    : "Choose a published test"
              }
            >
              {value ? `${value.title} (${value.code})` : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {rows.map((row) => (
              <SelectItem key={row.instrument_id} value={row.instrument_id}>
                {row.title} ({row.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

const ACTION_TEXT: Record<RuleAction, { done: string; failed: string }> = {
  pause: {
    done: "Paused. Nobody new gets the test until you resume it.",
    failed: "Couldn't pause.",
  },
  resume: { done: "Resumed.", failed: "Couldn't resume." },
  end: {
    done: "Ended. Requests, attempts and results are kept.",
    failed: "Couldn't end the rule.",
  },
};

/** Row menu: edit, pause or resume, duplicate, end (with a confirmation). */
export function RuleActionsMenu({ rule, onEdit }: { rule: Rule; onEdit?: (rule: Rule) => void }) {
  const allowed = ruleActions(rule);
  const actions = useRuleActions();
  const [ending, setEnding] = useState(false);
  if (!allowed.edit && !allowed.duplicate) return null;
  const change = (action: RuleAction) =>
    actions.status.mutate(
      { id: rule.id, body: { action, expected_revision: rule.revision } },
      {
        onSuccess: () => {
          toast.success(ACTION_TEXT[action].done);
          setEnding(false);
        },
        onError: (error) => toast.error(ruleErrorText(error, ACTION_TEXT[action].failed)),
      },
    );
  const duplicate = () =>
    actions.duplicate.mutate(
      { id: rule.id, requestKey: newRequestKey() },
      {
        onSuccess: () => toast.success("Copied as a paused rule. Edit it, then resume it."),
        onError: (error) => toast.error(ruleErrorText(error, "Couldn't copy the rule.")),
      },
    );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={`Actions for ${rule.instrument.title}`}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {allowed.edit && onEdit ? (
            <DropdownMenuItem onSelect={() => onEdit(rule)}>Edit</DropdownMenuItem>
          ) : null}
          {allowed.pause ? (
            <DropdownMenuItem onSelect={() => change("pause")}>Pause</DropdownMenuItem>
          ) : null}
          {allowed.resume ? (
            <DropdownMenuItem onSelect={() => change("resume")}>Resume</DropdownMenuItem>
          ) : null}
          {allowed.duplicate ? (
            <DropdownMenuItem onSelect={duplicate}>Duplicate</DropdownMenuItem>
          ) : null}
          {allowed.end ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onSelect={() => setEnding(true)}>
                End
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {ending ? (
        <Dialog open onOpenChange={(open) => (!open ? setEnding(false) : undefined)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>End this rule?</DialogTitle>
              <DialogDescription>
                {rule.instrument.title}, for {rule.audience_phrase}. Nobody new gets the test from
                this rule and it leaves their list. Requests, attempts and results already made are
                kept. An ended rule can't be restarted; duplicate it instead.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEnding(false)}>
                Keep it
              </Button>
              <Button
                variant="destructive"
                loading={actions.status.isPending}
                onClick={() => change("end")}
              >
                End rule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** The count check before saving a rule that reaches more than 50 people or everyone. */
export function ConfirmReachDialog({
  count,
  everyone,
  testTitle,
  delivery,
  saving,
  onConfirm,
  onCancel,
}: {
  count: number | null;
  everyone: boolean;
  testTitle: string;
  delivery: Delivery;
  saving: boolean;
  onConfirm: (count: number) => void;
  onCancel: () => void;
}) {
  const people = count === null ? "" : `${count} ${count === 1 ? "person" : "people"}`;
  return (
    <Dialog open onOpenChange={(open) => (!open ? onCancel() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {count === null
              ? "Check who this reaches first"
              : everyone
                ? `This goes to everyone: ${people}`
                : `This reaches ${people}`}
          </DialogTitle>
          <DialogDescription>
            {count === null
              ? "The count couldn't be loaded, so this can't be saved yet. Close this and try again in a moment."
              : delivery === "assigned"
                ? `Each of them is given ${testTitle} directly and sees it in their to-do.`
                : `Each of them can find ${testTitle} in their list and start or request it.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Go back
          </Button>
          {count !== null ? (
            <Button loading={saving} onClick={() => onConfirm(count)}>
              {`Save for ${people}`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
