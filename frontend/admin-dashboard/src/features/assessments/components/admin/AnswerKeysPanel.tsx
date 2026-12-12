import { useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AnswerKeyRow, AnswerKeys, EditorItem } from "../../model/admin-types";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useAnswerKeys, useTestActions } from "../../queries/admin-bank";
import { ErrorNote } from "./AdminParts";

export function AnswerKeysPanel({
  instrumentId,
  versionId,
  items,
  canEdit,
  dirty,
}: {
  instrumentId: string;
  versionId: string;
  items: EditorItem[];
  canEdit: boolean;
  dirty: boolean;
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
    />
  );
}

function KeysForm({
  instrumentId,
  data,
  items,
  canEdit,
  dirty,
}: {
  instrumentId: string;
  data: AnswerKeys;
  items: EditorItem[];
  canEdit: boolean;
  dirty: boolean;
}) {
  const actions = useTestActions(instrumentId);
  const [rows, setRows] = useState<Record<string, AnswerKeyRow>>(() =>
    Object.fromEntries(data.answer_keys.map((row) => [row.item_id, row])),
  );
  const [rubric, setRubric] = useState(data.rubric);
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
        },
      },
      {
        onSuccess: () => toast.success("Answer keys saved."),
        onError: (error) => toast.error(errorMessage(error, "Couldn't save the answer keys.")),
      },
    );
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Answer keys</h3>
          <p className="max-w-xl text-xs text-muted-foreground">
            Never shown to employees. Choice questions take a letter (A-D); typed numbers take the
            exact value, such as 3/4 or 12.50. Free-text and scale questions have no key.
          </p>
        </div>
        {editable ? (
          <Button
            loading={actions.keys.isPending}
            disabled={dirty}
            onClick={save}
            title={dirty ? "Save the questions first" : undefined}
          >
            Save answer keys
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
        {scored.map((item) => (
          <div
            key={item.original_id}
            className="grid items-start gap-2 md:grid-cols-[4rem_1fr_9rem_1fr]"
          >
            <b className="pt-2 text-sm">{item.original_id}</b>
            <span className="truncate pt-2 text-sm text-muted-foreground">{item.prompt}</span>
            <Input
              aria-label={`Answer for ${item.original_id}`}
              value={rows[item.original_id]?.answer ?? ""}
              placeholder={item.kind === "single_choice" ? "A-D" : "Value"}
              onChange={(event) =>
                set(item.original_id, {
                  answer:
                    item.kind === "single_choice"
                      ? event.target.value.toUpperCase().slice(0, 1)
                      : event.target.value,
                })
              }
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
        {items.some((item) => item.kind === "free_text") ? (
          <label className="mt-3 grid gap-1.5 text-sm">
            <span className="text-xs font-medium text-muted-foreground">
              Marking guide for written answers (never shown to employees)
            </span>
            <Textarea rows={4} value={rubric} onChange={(event) => setRubric(event.target.value)} />
          </label>
        ) : null}
      </fieldset>
    </Card>
  );
}
