import { useState } from "react";
import { Lock } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type { AnswerKeyRow, AnswerKeys, EditorItem } from "../../model/admin-types";
import { itemSettings } from "../../model/admin-results";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useAnswerKeys, useTestActions } from "../../queries/admin-bank";
import { ErrorNote } from "./AdminParts";

const MAX_WEIGHT = 20;
const MAX_GUIDE = 4000;
const NO_KEY = "none";

/** A choice key is one of the question's own option letters (A to H). */
function ChoiceKey({
  item,
  value,
  onChange,
}: {
  item: EditorItem;
  value: string;
  onChange: (value: string) => void;
}) {
  const letters = item.choices.map((choice) => choice.id);
  const stale = value !== "" && !letters.includes(value);
  const staleId = `key-${item.original_id}-no-option`;
  return (
    <div className="grid gap-1">
      <Select
        value={value || NO_KEY}
        onValueChange={(next) => onChange(next === NO_KEY ? "" : next)}
      >
        <SelectTrigger
          aria-label={`Answer for ${item.original_id}`}
          aria-invalid={stale}
          aria-describedby={stale ? staleId : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_KEY}>No key yet</SelectItem>
          {stale ? (
            <SelectItem value={value} disabled>
              {value} (no such option)
            </SelectItem>
          ) : null}
          {letters.map((letter) => (
            <SelectItem key={letter} value={letter}>
              Option {letter}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {stale ? (
        <span id={staleId} className="text-xs text-destructive">
          This question has no option {value}. Pick one of {letters.join(", ")}.
        </span>
      ) : null}
    </div>
  );
}

function WeightInput({
  itemId,
  value,
  problem,
  onChange,
}: {
  itemId: string;
  value: string;
  problem: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1">
      <Input
        aria-label={`Weight for ${itemId}`}
        aria-invalid={problem !== null}
        title="Counts as this many questions"
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
      />
      {problem ? <span className="text-xs text-destructive">{problem}</span> : null}
    </div>
  );
}

export function AnswerKeysPanel({
  instrumentId,
  versionId,
  items,
  canEdit,
  dirty,
  onSaved,
}: {
  instrumentId: string;
  versionId: string;
  items: EditorItem[];
  canEdit: boolean;
  dirty: boolean;
  onSaved?: () => void;
}) {
  const keys = useAnswerKeys(instrumentId, versionId, true);
  if (keys.isPending) return <p className="text-sm text-muted-foreground">Loading answer keys…</p>;
  if (keys.isError) {
    if (errorCode(keys.error) === "ASSESSMENT_KEYS_FORBIDDEN")
      return (
        <Card className="flex items-start gap-3 p-5 text-sm">
          <Lock className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <div>
            <p className="font-medium">Answer keys are hidden for this version</p>
            <p className="mt-1 text-muted-foreground">
              HR can see every key. A team leader sees keys only for a test he wrote, and only while
              that version is still a draft.
            </p>
          </div>
        </Card>
      );
    return <ErrorNote error={keys.error} subject="answer keys" retry={() => void keys.refetch()} />;
  }
  return (
    <KeysForm
      key={`${keys.data.version_id}:${keys.data.revision}`}
      instrumentId={instrumentId}
      data={keys.data}
      items={items}
      canEdit={canEdit}
      dirty={dirty}
      onSaved={onSaved}
    />
  );
}

function KeysForm({
  instrumentId,
  data,
  items,
  canEdit,
  dirty,
  onSaved,
}: {
  instrumentId: string;
  data: AnswerKeys;
  items: EditorItem[];
  canEdit: boolean;
  dirty: boolean;
  onSaved?: () => void;
}) {
  const actions = useTestActions(instrumentId);
  const [rows, setRows] = useState<Record<string, AnswerKeyRow>>(() =>
    Object.fromEntries(data.answer_keys.map((row) => [row.item_id, row])),
  );
  const [rubric, setRubric] = useState(data.rubric);
  const [settings, setSettings] = useState<Record<string, { weight: string; guide: string }>>(() =>
    Object.fromEntries(
      data.item_settings.map((row) => [
        row.item_id,
        { weight: String(row.weight), guide: row.marking_guide },
      ]),
    ),
  );
  const written = items.filter((item) => item.kind === "free_text");
  const weightOf = (itemId: string) => settings[itemId]?.weight ?? "1";
  const weightProblem = (itemId: string) => {
    const value = Number(weightOf(itemId));
    return Number.isInteger(value) && value >= 1 && value <= MAX_WEIGHT
      ? null
      : `Use a whole number from 1 to ${MAX_WEIGHT}.`;
  };
  const setSetting = (itemId: string, patch: Partial<{ weight: string; guide: string }>) =>
    setSettings((current) => ({
      ...current,
      [itemId]: { ...(current[itemId] ?? { weight: "1", guide: "" }), ...patch },
    }));
  const weightsValid = [...items]
    .filter((item) => item.kind !== "scale")
    .every((item) => weightProblem(item.original_id) === null);
  // Keys change only on a draft version; a published version's keys are read-only.
  const editable = canEdit && data.version_status === "draft";
  const scored = items.filter((item) => item.kind !== "free_text" && item.kind !== "scale");
  const set = (itemId: string, patch: Partial<AnswerKeyRow>) =>
    setRows((current) => ({
      ...current,
      [itemId]: {
        ...(current[itemId] ?? { item_id: itemId, answer: "", rationale: "" }),
        ...patch,
      },
    }));
  const save = () =>
    actions.keys.mutate(
      {
        versionId: data.version_id,
        body: {
          expected_revision: data.revision,
          answer_keys: Object.values(rows)
            .filter((row) => row.answer.trim())
            .map((row) => ({ ...row, answer: row.answer.trim() })),
          scoring_methodology: data.scoring_methodology,
          rubric,
          item_settings: itemSettings(settings, written),
        },
      },
      {
        onSuccess: () => {
          onSaved?.();
          toast.success("Answer keys saved.");
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't save the answer keys.")),
      },
    );
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Answer keys, weights and marking guides</h3>
          <p className="max-w-xl text-xs text-muted-foreground">
            Never shown to employees. Choice questions take one of their option letters (A to H);
            typed numbers take the exact value, such as 3/4 or 12.50. A weight says how many
            questions this one counts as (1 unless you change it). Written questions take a marking
            guide instead of a key.
          </p>
        </div>
        {editable ? (
          <Button
            loading={actions.keys.isPending}
            disabled={dirty || !weightsValid}
            onClick={save}
            title={
              dirty ? "Save the questions first" : !weightsValid ? "Fix the weights" : undefined
            }
          >
            Save keys and guides
          </Button>
        ) : null}
      </div>
      {dirty ? (
        <p className="mb-2 text-sm text-warning-foreground">
          Save your question changes before editing keys.
        </p>
      ) : null}
      <p className="mb-3 text-xs text-muted-foreground">
        {data.keys_ready
          ? "Every auto-marked question has a key."
          : "Some auto-marked questions still need a key before publishing."}
        {!editable && canEdit && data.version_status !== "draft"
          ? " Keys of a published version can't change; edit the test to make a new draft."
          : ""}
      </p>
      <fieldset disabled={!editable || dirty} className="grid gap-2">
        {scored.length === 0 ? (
          <p className="text-sm text-muted-foreground">No auto-marked questions in this version.</p>
        ) : null}
        {scored.length > 0 ? (
          <div
            aria-hidden="true"
            className="hidden gap-2 text-xs font-medium text-muted-foreground md:grid md:grid-cols-[4rem_1fr_9rem_5.5rem_1fr]"
          >
            <span>Question</span>
            <span />
            <span>Key</span>
            <span>Weight</span>
            <span>Why (HR only)</span>
          </div>
        ) : null}
        {scored.map((item) => (
          <div
            key={item.original_id}
            className="grid items-start gap-2 md:grid-cols-[4rem_1fr_9rem_5.5rem_1fr]"
          >
            <b className="pt-2 text-sm">{item.original_id}</b>
            <span className="truncate pt-2 text-sm text-muted-foreground">{item.prompt}</span>
            {item.kind === "single_choice" ? (
              <ChoiceKey
                item={item}
                value={rows[item.original_id]?.answer ?? ""}
                onChange={(answer) => set(item.original_id, { answer })}
              />
            ) : (
              <Input
                aria-label={`Answer for ${item.original_id}`}
                value={rows[item.original_id]?.answer ?? ""}
                placeholder="Value"
                onChange={(event) => set(item.original_id, { answer: event.target.value })}
              />
            )}
            <WeightInput
              itemId={item.original_id}
              value={weightOf(item.original_id)}
              problem={weightProblem(item.original_id)}
              onChange={(weight) => setSetting(item.original_id, { weight })}
            />
            <Textarea
              aria-label={`Rationale for ${item.original_id}`}
              rows={1}
              placeholder="Why (optional, HR only)"
              value={rows[item.original_id]?.rationale ?? ""}
              onChange={(event) => set(item.original_id, { rationale: event.target.value })}
            />
          </div>
        ))}
        {written.length > 0 ? (
          <section aria-labelledby="written-guides" className="mt-4 grid gap-3">
            <div>
              <h4 id="written-guides" className="text-sm font-semibold">
                Written questions
              </h4>
              <p className="max-w-xl text-xs text-muted-foreground">
                A person marks these. The guide says what a good answer contains and how the marks
                are split. The marker sees it, and AI uses it when asked to suggest a mark.
              </p>
            </div>
            {written.map((item) => (
              <div
                key={item.original_id}
                className="grid items-start gap-2 rounded-md border border-border p-3 md:grid-cols-[4rem_1fr_5.5rem]"
              >
                <b className="pt-2 text-sm">{item.original_id}</b>
                <span className="pt-2 text-sm text-muted-foreground">{item.prompt}</span>
                <WeightInput
                  itemId={item.original_id}
                  value={weightOf(item.original_id)}
                  problem={weightProblem(item.original_id)}
                  onChange={(weight) => setSetting(item.original_id, { weight })}
                />
                <label className="grid gap-1 text-sm md:col-span-3">
                  <span className="text-xs font-medium text-muted-foreground">
                    Marking guide for {item.original_id}
                  </span>
                  <Textarea
                    rows={3}
                    maxLength={MAX_GUIDE}
                    placeholder="For example: names two trade-offs (2 marks each); one example earns the last mark."
                    value={settings[item.original_id]?.guide ?? ""}
                    onChange={(event) =>
                      setSetting(item.original_id, { guide: event.target.value })
                    }
                  />
                </label>
              </div>
            ))}
            <label className="grid gap-1.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">
                Notes for markers on the whole test (optional)
              </span>
              <Textarea
                rows={3}
                value={rubric}
                onChange={(event) => setRubric(event.target.value)}
              />
            </label>
          </section>
        ) : null}
      </fieldset>
    </Card>
  );
}
