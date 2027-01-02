import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2, X } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import type { TableBlock } from "../../model/contracts";
import type { EditorChoice, EditorItem, ItemKind, Passage } from "../../model/admin-types";
import {
  KIND_LABEL,
  MAX_CHOICES,
  MIN_CHOICES,
  SCALE_MAX,
  SCALE_MIN,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  addColumn,
  addChoice,
  addRow,
  blankItem,
  blankTable,
  moveChoice,
  nextPassageId,
  removeChoice,
  removeColumn,
  removeRow,
  setCell,
  withKind,
  type EditorProblem,
} from "../../model/admin-editor";
import {
  copyLabelsToEveryScale,
  labelsEveryPoint,
  otherScaleCount,
  pointCount,
  resizePoints,
  setEndLabel,
  setPointLabel,
  withEndsOnly,
  withEveryPoint,
} from "../../model/scale-points";
import { errorMessage } from "../../queries/admin-common";
import { Field } from "./AdminParts";
import { TestImage } from "./TestPreview";

const NONE = "none";

export type DraftState = { items: EditorItem[]; passages: Passage[] };

export function TestItemsEditor({
  draft,
  setDraft,
  readOnly,
  arabic,
  problems,
  upload,
}: {
  draft: DraftState;
  setDraft: (next: DraftState) => void;
  readOnly: boolean;
  arabic: boolean;
  problems: EditorProblem[];
  upload: (file: File) => Promise<{ id: string }>;
}) {
  const tx = useAdminText();
  const [index, setIndex] = useState(0);
  const [newKind, setNewKind] = useState<ItemKind>("single_choice");
  const items = draft.items;
  const current = items[Math.min(index, items.length - 1)];
  const at = Math.min(index, items.length - 1);
  const flagged = new Set(
    problems.filter((problem) => problem.level === "error").map((problem) => problem.item_id),
  );

  const setItems = (next: EditorItem[]) => setDraft({ ...draft, items: next });
  const update = (patch: Partial<EditorItem>) =>
    setItems(items.map((item, position) => (position === at ? { ...item, ...patch } : item)));
  const add = () => {
    setItems([...items, blankItem(newKind, items)]);
    setIndex(items.length);
  };
  const move = (delta: number) => {
    const target = at + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[at], next[target]] = [next[target], next[at]];
    setItems(next);
    setIndex(target);
  };
  const remove = () => {
    setItems(items.filter((_, position) => position !== at));
    setIndex(Math.max(0, at - 1));
  };

  return (
    <div className="grid gap-4">
      <div className="asm-editor">
        <Card className="p-2">
          <nav className="asm-item-list" aria-label={tx("Questions")}>
            {items.map((item, position) => (
              <button
                key={position}
                type="button"
                aria-current={position === at}
                data-problem={flagged.has(item.original_id)}
                onClick={() => setIndex(position)}
              >
                <b>{item.original_id || "?"}</b>
                <span className="truncate">{item.prompt || tx("Untitled question")}</span>
              </button>
            ))}
            {items.length === 0 ? (
              <p className="p-2 text-sm text-muted-foreground">{tx("No questions yet.")}</p>
            ) : null}
          </nav>
          {!readOnly ? (
            <div className="mt-2 grid gap-2 border-t border-border pt-2">
              <Select value={newKind} onValueChange={(value) => setNewKind(value as ItemKind)}>
                <SelectTrigger aria-label={tx("Type of new question")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(KIND_LABEL) as ItemKind[]).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {KIND_LABEL[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={add}>
                <Plus className="h-4 w-4" /> {tx("Add question")}
              </Button>
            </div>
          ) : null}
        </Card>

        {current ? (
          <Card className="p-5">
            <fieldset disabled={readOnly} className="grid gap-4">
              <legend className="sr-only">
                {tx("Question")} {current.original_id}
              </legend>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-28">
                  <Field label={tx("ID")} htmlFor="item-id">
                    <Input
                      id="item-id"
                      value={current.original_id}
                      maxLength={120}
                      onChange={(event) => update({ original_id: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="w-56">
                  <Field label={tx("Type")}>
                    <Select
                      value={current.kind}
                      onValueChange={(kind) => update(withKind(current, kind as ItemKind))}
                      disabled={readOnly}
                    >
                      <SelectTrigger aria-label={tx("Question type")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(KIND_LABEL) as ItemKind[]).map((kind) => (
                          <SelectItem key={kind} value={kind}>
                            {KIND_LABEL[kind]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <div className="min-w-40 flex-1">
                  <Field label={tx("Section (display group)")} htmlFor="item-section">
                    <Input
                      id="item-section"
                      value={current.section}
                      onChange={(event) => update({ section: event.target.value })}
                    />
                  </Field>
                </div>
                {!readOnly ? (
                  <div className="flex gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={tx("Move up")}
                      onClick={() => move(-1)}
                      disabled={at === 0}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={tx("Move down")}
                      onClick={() => move(1)}
                      disabled={at === items.length - 1}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={tx("Delete question")}
                      onClick={remove}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className={`grid gap-3 ${arabic ? "md:grid-cols-2" : ""}`}>
                <Field label={tx("Question (English)")} htmlFor="item-prompt">
                  <Textarea
                    id="item-prompt"
                    rows={4}
                    value={current.prompt}
                    onChange={(event) => update({ prompt: event.target.value })}
                  />
                </Field>
                {arabic ? (
                  <Field label={tx("Question (Arabic)")} htmlFor="item-prompt-ar">
                    <Textarea
                      id="item-prompt-ar"
                      dir="rtl"
                      lang="ar"
                      className="asm-rtl"
                      rows={4}
                      value={current.prompt_ar}
                      onChange={(event) => update({ prompt_ar: event.target.value })}
                    />
                  </Field>
                ) : null}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <Field label={tx("Shared passage")}>
                  <Select
                    value={current.passage_id ?? NONE}
                    onValueChange={(value) => update({ passage_id: value === NONE ? null : value })}
                    disabled={readOnly}
                  >
                    <SelectTrigger aria-label={tx("Shared passage")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{tx("No passage")}</SelectItem>
                      {draft.passages.map((passage) => (
                        <SelectItem key={passage.id} value={passage.id}>
                          {passage.id}: {passage.text.slice(0, 40) || tx("empty")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <ImageField
                  label={tx("Image on the question")}
                  assetId={current.stimulus_asset_id}
                  readOnly={readOnly}
                  upload={upload}
                  onChange={(id) => update({ stimulus_asset_id: id })}
                />
              </div>

              <TableField
                label={tx("Table in the question")}
                table={current.table}
                readOnly={readOnly}
                onChange={(table) => update({ table })}
              />
              {arabic && current.table ? (
                <TableField
                  label={tx("Arabic table")}
                  rtl
                  table={current.table_ar}
                  readOnly={readOnly}
                  onChange={(table) => update({ table_ar: table })}
                  seed={current.table}
                />
              ) : null}

              {current.kind === "single_choice" ? (
                <ChoicesField
                  choices={current.choices}
                  hasPicture={Boolean(current.stimulus_asset_id)}
                  arabic={arabic}
                  readOnly={readOnly}
                  upload={upload}
                  onChange={(choices) => update({ choices })}
                />
              ) : null}

              {current.kind === "numeric_entry" ? (
                <Field
                  label={tx("Answer format")}
                  hint={tx("Exact accepts whole numbers and fractions such as 3/4.")}
                >
                  <Select
                    value={current.numeric_format}
                    onValueChange={(value) =>
                      update({ numeric_format: value as EditorItem["numeric_format"] })
                    }
                    disabled={readOnly}
                  >
                    <SelectTrigger aria-label={tx("Answer format")} className="w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="exact">
                        {tx("Exact (whole number or fraction)")}
                      </SelectItem>
                      <SelectItem value="two_decimal">{tx("Two decimal places")}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              {current.kind === "scale" ? (
                <ScaleField
                  item={current}
                  arabic={arabic}
                  readOnly={readOnly}
                  otherScales={otherScaleCount(items, current.original_id)}
                  update={update}
                  copyToAll={() => {
                    const result = copyLabelsToEveryScale(items, current.original_id);
                    setItems(result.items);
                    toast.success(
                      result.skipped
                        ? tx(
                            "Labels copied to {0} questions; {1} with a different scale were left as they were.",
                            result.copied,
                            result.skipped,
                          )
                        : tx(
                            "Labels copied to {0} {1}.",
                            result.copied,
                            result.copied === 1 ? "question" : "questions",
                          ),
                    );
                  }}
                />
              ) : null}

              {current.kind === "free_text" ? (
                <p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">
                  {tx(
                    "A person marks this answer from the Marking screen before the result is released.",
                  )}
                </p>
              ) : null}

              <ProblemList
                problems={problems.filter((problem) => problem.item_id === current.original_id)}
              />
            </fieldset>
          </Card>
        ) : (
          <Card className="p-6 text-sm text-muted-foreground">
            {readOnly
              ? tx("This test has no questions.")
              : tx("Pick a question type and add the first question.")}
          </Card>
        )}
      </div>
      <PassagesField
        passages={draft.passages}
        arabic={arabic}
        readOnly={readOnly}
        onChange={(passages) => setDraft({ ...draft, passages })}
      />
    </div>
  );
}

export function ProblemList({ problems }: { problems: EditorProblem[] }) {
  const tx = useAdminText();
  if (problems.length === 0) return null;
  return (
    <ul className="grid gap-1 text-sm" aria-label={tx("Problems")}>
      {problems.map((problem, index) => (
        <li
          key={index}
          className={problem.level === "error" ? "text-destructive" : "text-warning-foreground"}
        >
          {problem.item_id ? <b>{problem.item_id}: </b> : null}
          {problem.message}
          {problem.level === "warning" ? " " + tx("(warning)") : ""}
        </li>
      ))}
    </ul>
  );
}

function ChoicesField({
  choices,
  hasPicture,
  arabic,
  readOnly,
  upload,
  onChange,
}: {
  choices: EditorChoice[];
  hasPicture: boolean;
  arabic: boolean;
  readOnly: boolean;
  upload: (file: File) => Promise<{ id: string }>;
  onChange: (choices: EditorChoice[]) => void;
}) {
  const tx = useAdminText();
  const list = useRef<HTMLDivElement>(null);
  // After a move, focus stays on the same button of the option that moved.
  const [focus, setFocus] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!focus || !list.current) return;
    const [position, direction] = focus.split(":");
    const row = list.current.querySelector(`[data-option="${position}"]`);
    const button =
      row?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]:not(:disabled)`) ??
      row?.querySelector<HTMLButtonElement>("[data-move]:not(:disabled)");
    button?.focus();
    setFocus(null);
  }, [focus]);
  const set = (index: number, patch: Partial<EditorChoice>) =>
    onChange(
      choices.map((choice, position) => (position === index ? { ...choice, ...patch } : choice)),
    );
  const move = (index: number, delta: number) => {
    const next = moveChoice(choices, index, delta);
    onChange(next);
    setFocus(`${index + delta}:${delta < 0 ? "up" : "down"}`);
    setSaid(tx("Option moved to {0}.", next[index + delta].id));
  };
  const remove = (index: number) => {
    onChange(removeChoice(choices, index));
    setSaid(tx("Option {0} removed; the options after it moved up a letter.", choices[index].id));
  };
  return (
    <div className="grid gap-2" ref={list}>
      <p className="text-xs font-medium text-muted-foreground">
        {tx("Options,")} {MIN_CHOICES} {tx("to")} {MAX_CHOICES}{" "}
        {tx(
          "(the correct one is set in Answer keys). Leave an option's text empty when the question's picture shows it.",
        )}
      </p>
      {choices.map((choice, index) => {
        const empty = !choice.text.trim();
        const hintId = `option-${index}-hint`;
        return (
          <div
            key={choice.uid ?? `${index}`}
            data-option={index}
            className="grid gap-2 rounded-md border border-border p-3"
          >
            <div
              className={`grid items-start gap-2 ${arabic ? "md:grid-cols-[2rem_1fr_1fr_auto]" : "md:grid-cols-[2rem_1fr_auto]"}`}
            >
              <b className="pt-2 text-center text-[var(--admin-plum-2)]">{choice.id}</b>
              <div className="grid gap-1">
                <Input
                  aria-label={tx("Option {0} in English", choice.id)}
                  aria-describedby={empty ? hintId : undefined}
                  value={choice.text}
                  onChange={(event) => set(index, { text: event.target.value })}
                />
                {empty ? (
                  <span
                    id={hintId}
                    className={`text-xs ${hasPicture ? "text-muted-foreground" : "text-destructive"}`}
                  >
                    {tx("Letter only: the picture shows this option")}
                    {hasPicture ? "." : tx(". Add an image on the question first.")}
                  </span>
                ) : null}
              </div>
              {arabic ? (
                <Input
                  aria-label={tx("Option {0} in Arabic", choice.id)}
                  dir="rtl"
                  lang="ar"
                  className="asm-rtl"
                  value={choice.text_ar}
                  onChange={(event) => set(index, { text_ar: event.target.value })}
                />
              ) : null}
              {!readOnly ? (
                <div className="flex gap-0.5">
                  <Button
                    size="icon"
                    variant="ghost"
                    data-move="up"
                    aria-label={tx("Move option {0} up", choice.id)}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    data-move="down"
                    aria-label={tx("Move option {0} down", choice.id)}
                    disabled={index === choices.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={tx("Remove option {0}", choice.id)}
                    disabled={choices.length <= MIN_CHOICES}
                    title={
                      choices.length <= MIN_CHOICES
                        ? tx("A question needs at least {0} options", MIN_CHOICES)
                        : undefined
                    }
                    onClick={() => remove(index)}
                  >
                    <X />
                  </Button>
                </div>
              ) : null}
            </div>
            <ImageField
              label={tx("Image for option {0}", choice.id)}
              compact
              assetId={choice.stimulus_asset_id}
              readOnly={readOnly}
              upload={upload}
              onChange={(id) => set(index, { stimulus_asset_id: id })}
            />
          </div>
        );
      })}
      {!readOnly ? (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={choices.length >= MAX_CHOICES}
          title={
            choices.length >= MAX_CHOICES
              ? tx("At most {0} options (A to H)", MAX_CHOICES)
              : undefined
          }
          onClick={() => {
            onChange(addChoice(choices));
            setSaid(tx("Option {0} added.", String.fromCharCode(65 + choices.length)));
          }}
        >
          <Plus className="h-4 w-4" /> {tx("Add option")}
        </Button>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </div>
  );
}

function ScaleField({
  item,
  arabic,
  readOnly,
  otherScales,
  update,
  copyToAll,
}: {
  item: EditorItem;
  arabic: boolean;
  readOnly: boolean;
  /** Other scale questions in this test (the copy action changes them). */
  otherScales: number;
  update: (patch: Partial<EditorItem>) => void;
  copyToAll: () => void;
}) {
  const tx = useAdminText();
  const labels = item.scale_labels ?? { min: "", max: "", min_ar: "", max_ar: "" };
  const count = pointCount(item.scale_min, item.scale_max);
  const everyPoint = labelsEveryPoint(labels);
  const [confirmCopy, setConfirmCopy] = useState(false);
  const setLabels = (next: typeof labels) => update({ scale_labels: next });
  const setEnd = (end: "min" | "max", text: string, ar: boolean) =>
    setLabels(setEndLabel(labels, end, text, ar));
  const range = Array.from(
    { length: SCALE_MAX - SCALE_MIN + 1 },
    (_, offset) => SCALE_MIN + offset,
  );
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-3">
        {(["scale_min", "scale_max"] as const).map((key) => (
          <div key={key} className="w-32">
            <Field label={key === "scale_min" ? tx("Lowest point") : tx("Highest point")}>
              <Select
                value={String(item[key] ?? "")}
                onValueChange={(value) => {
                  const bounds = { scale_min: item.scale_min, scale_max: item.scale_max };
                  bounds[key] = Number(value);
                  update({
                    [key]: Number(value),
                    scale_labels: resizePoints(
                      labels,
                      pointCount(bounds.scale_min, bounds.scale_max),
                    ),
                  });
                }}
              >
                <SelectTrigger
                  aria-label={key === "scale_min" ? tx("Lowest point") : tx("Highest point")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {range.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        ))}
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <Checkbox
            checked={item.allow_na}
            onCheckedChange={(checked) => update({ allow_na: checked === true })}
          />
          {tx('Offer "Not applicable" (left out of averages)')}
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch
          checked={everyPoint}
          onCheckedChange={(on) =>
            setLabels(on ? withEveryPoint(labels, count, arabic) : withEndsOnly(labels))
          }
          aria-label={tx("Label every point")}
        />
        {tx("Label every point")}
        <span className="text-xs text-muted-foreground">
          {everyPoint
            ? tx("Each number shows its own label. Turn off to keep only the two ends.")
            : tx("Off: only the lowest and highest points are named.")}
        </span>
      </label>
      {everyPoint ? (
        <PointLabelRows
          labels={labels}
          count={count}
          low={item.scale_min ?? SCALE_MIN}
          arabic={arabic}
          onChange={(index, text, ar) => setLabels(setPointLabel(labels, index, text, ar, count))}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={tx("Low end in words")} htmlFor="scale-min">
            <Input
              id="scale-min"
              placeholder={tx("Never")}
              value={labels.min}
              onChange={(event) => setEnd("min", event.target.value, false)}
            />
          </Field>
          <Field label={tx("High end in words")} htmlFor="scale-max">
            <Input
              id="scale-max"
              placeholder={tx("Always")}
              value={labels.max}
              onChange={(event) => setEnd("max", event.target.value, false)}
            />
          </Field>
          {arabic ? (
            <>
              <Field label={tx("Low end in Arabic")} htmlFor="scale-min-ar">
                <Input
                  id="scale-min-ar"
                  dir="rtl"
                  lang="ar"
                  className="asm-rtl"
                  value={labels.min_ar}
                  onChange={(event) => setEnd("min", event.target.value, true)}
                />
              </Field>
              <Field label={tx("High end in Arabic")} htmlFor="scale-max-ar">
                <Input
                  id="scale-max-ar"
                  dir="rtl"
                  lang="ar"
                  className="asm-rtl"
                  value={labels.max_ar}
                  onChange={(event) => setEnd("max", event.target.value, true)}
                />
              </Field>
            </>
          ) : null}
        </div>
      )}
      {everyPoint && !readOnly ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={otherScales === 0}
            title={
              otherScales === 0 ? tx("This is the only scale question in the test") : undefined
            }
            onClick={() => setConfirmCopy(true)}
          >
            {tx("Copy these labels to every scale question in this test")}
          </Button>
        </div>
      ) : null}
      <Dialog open={confirmCopy} onOpenChange={setConfirmCopy}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx("Copy these labels to every scale question?")}</DialogTitle>
            <DialogDescription>
              {tx("The point labels of")} {otherScales} {tx("other scale")}{" "}
              {otherScales === 1 ? tx("question") : tx("questions")}{" "}
              {tx("in this test will be replaced with these")}
              {arabic ? tx(", English and Arabic") : ""}
              {tx(
                ". Scales with a different number of points are left as they are. Nothing is saved until you save the draft.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCopy(false)}>
              {tx("Cancel")}
            </Button>
            <Button
              onClick={() => {
                setConfirmCopy(false);
                copyToAll();
              }}
            >
              {tx("Copy labels")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** One row per scale point: its number, the English label and, if offered, Arabic. */
function PointLabelRows({
  labels,
  count,
  low,
  arabic,
  onChange,
}: {
  labels: NonNullable<EditorItem["scale_labels"]>;
  count: number;
  low: number;
  arabic: boolean;
  onChange: (index: number, text: string, arabic: boolean) => void;
}) {
  const tx = useAdminText();
  const english = labels.points ?? [];
  const translated = labels.points_ar ?? [];
  const endName = (index: number) =>
    index === 0 ? "lowest point" : index === count - 1 ? "highest point" : "";
  return (
    <fieldset className="asm-point-labels" data-arabic={arabic || undefined}>
      <legend className="text-xs font-medium text-muted-foreground">
        {tx("Point labels (the first and last are the scale's two ends)")}
      </legend>
      <div className="asm-point-head" aria-hidden="true">
        <span>{tx("Point")}</span>
        <span>{tx("English")}</span>
        {arabic ? <span>{tx("Arabic")}</span> : null}
      </div>
      {Array.from({ length: count }, (_, index) => {
        const point = low + index;
        const end = endName(index);
        return (
          <div key={point} className="asm-point-row" data-end={end ? true : undefined}>
            <span className="asm-point-number">
              {point}
              {end ? <small>{index === 0 ? tx("Low end") : tx("High end")}</small> : null}
            </span>
            <Input
              aria-label={tx("Label for point {0}{1}", point, end ? `, the ${end}` : "")}
              value={english[index] ?? ""}
              onChange={(event) => onChange(index, event.target.value, false)}
            />
            {arabic ? (
              <Input
                aria-label={tx("Arabic label for point {0}", point)}
                dir="rtl"
                lang="ar"
                className="asm-rtl"
                value={translated[index] ?? ""}
                onChange={(event) => onChange(index, event.target.value, true)}
              />
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
}

function ImageField({
  label,
  assetId,
  readOnly,
  upload,
  onChange,
  compact = false,
}: {
  label: string;
  assetId: string | null;
  readOnly: boolean;
  upload: (file: File) => Promise<{ id: string }>;
  onChange: (id: string | null) => void;
  compact?: boolean;
}) {
  const tx = useAdminText();
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      toast.error(tx("Use a PNG or JPEG image."));
      return;
    }
    setBusy(true);
    try {
      const asset = await upload(file);
      onChange(asset.id);
    } catch (error) {
      toast.error(errorMessage(error, tx("Couldn't upload the image.")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-1.5">
      {!compact ? <span className="text-xs font-medium text-muted-foreground">{label}</span> : null}
      {assetId ? (
        <div className="flex items-start gap-2">
          <TestImage assetId={assetId} alt={label} />
          {!readOnly ? (
            <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
              {tx("Remove image")}
            </Button>
          ) : null}
        </div>
      ) : !readOnly ? (
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">
          <ImagePlus className="h-4 w-4" />
          {busy
            ? tx("Uploading…")
            : compact
              ? tx("Add {0}", label.toLowerCase())
              : tx("Add image (PNG or JPEG, up to 8 MB)")}
          <input
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              void pick(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
      ) : compact ? null : (
        <span className="text-sm text-muted-foreground">{tx("No image")}</span>
      )}
    </div>
  );
}

function TableField({
  label,
  table,
  readOnly,
  onChange,
  rtl = false,
  seed,
}: {
  label: string;
  table: TableBlock | null;
  readOnly: boolean;
  onChange: (table: TableBlock | null) => void;
  rtl?: boolean;
  seed?: TableBlock;
}) {
  const tx = useAdminText();
  if (!table)
    return readOnly ? null : (
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        onClick={() =>
          onChange(seed ? blankTable(seed.headers.length, seed.rows.length) : blankTable())
        }
      >
        <Plus className="h-4 w-4" /> {tx("Add")} {label.toLowerCase()}
      </Button>
    );
  return (
    <div className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label} ({table.headers.length} {tx("of")} {TABLE_MAX_COLUMNS} {tx("columns,")}{" "}
          {table.rows.length} {tx("of")} {TABLE_MAX_ROWS} {tx("rows)")}
        </span>
        {!readOnly ? (
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={table.headers.length >= TABLE_MAX_COLUMNS}
              onClick={() => onChange(addColumn(table))}
            >
              {tx("Add column")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={table.rows.length >= TABLE_MAX_ROWS}
              onClick={() => onChange(addRow(table))}
            >
              {tx("Add row")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
              {tx("Remove table")}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="asm-table-editor overflow-x-auto" dir={rtl ? "rtl" : undefined}>
        <table className="border-collapse text-sm">
          <thead>
            <tr>
              {table.headers.map((header, column) => (
                <th key={column} className="p-0.5">
                  <div className="flex items-center gap-0.5">
                    <Input
                      aria-label={tx("Header {0}", column + 1)}
                      className={`font-semibold ${rtl ? "asm-rtl" : ""}`}
                      maxLength={500}
                      value={header}
                      onChange={(event) => onChange(setCell(table, -1, column, event.target.value))}
                    />
                    {!readOnly && table.headers.length > 1 ? (
                      <button
                        type="button"
                        aria-label={tx("Remove column {0}", column + 1)}
                        className="p-1 text-muted-foreground"
                        onClick={() => onChange(removeColumn(table, column))}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, column) => (
                  <td key={column} className="p-0.5">
                    <Input
                      aria-label={tx("Row {0}, column {1}", rowIndex + 1, column + 1)}
                      className={rtl ? "asm-rtl" : ""}
                      maxLength={500}
                      value={cell}
                      onChange={(event) =>
                        onChange(setCell(table, rowIndex, column, event.target.value))
                      }
                    />
                  </td>
                ))}
                {!readOnly ? (
                  <td>
                    <button
                      type="button"
                      aria-label={tx("Remove row {0}", rowIndex + 1)}
                      className="p-1 text-muted-foreground"
                      onClick={() => onChange(removeRow(table, rowIndex))}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PassagesField({
  passages,
  arabic,
  readOnly,
  onChange,
}: {
  passages: Passage[];
  arabic: boolean;
  readOnly: boolean;
  onChange: (passages: Passage[]) => void;
}) {
  const tx = useAdminText();
  const set = (id: string, patch: Partial<Passage>) =>
    onChange(passages.map((passage) => (passage.id === id ? { ...passage, ...patch } : passage)));
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">{tx("Shared passages")}</h3>
          <p className="text-xs text-muted-foreground">
            {tx("A passage stays pinned above every question that points to it.")}
          </p>
        </div>
        {!readOnly ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onChange([...passages, { id: nextPassageId(passages), text: "", text_ar: "" }])
            }
          >
            <Plus className="h-4 w-4" /> {tx("Add passage")}
          </Button>
        ) : null}
      </div>
      {passages.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tx("No passages.")}</p>
      ) : null}
      <fieldset disabled={readOnly} className="grid gap-3">
        {passages.map((passage) => (
          <div
            key={passage.id}
            className={`grid gap-2 ${arabic ? "md:grid-cols-[3rem_1fr_1fr_auto]" : "md:grid-cols-[3rem_1fr_auto]"}`}
          >
            <b className="pt-2 text-sm">{passage.id}</b>
            <Textarea
              aria-label={tx("Passage {0} in English", passage.id)}
              rows={4}
              value={passage.text}
              onChange={(event) => set(passage.id, { text: event.target.value })}
            />
            {arabic ? (
              <Textarea
                aria-label={tx("Passage {0} in Arabic", passage.id)}
                dir="rtl"
                lang="ar"
                className="asm-rtl"
                rows={4}
                value={passage.text_ar}
                onChange={(event) => set(passage.id, { text_ar: event.target.value })}
              />
            ) : null}
            {!readOnly ? (
              <Button
                size="icon"
                variant="ghost"
                aria-label={tx("Remove passage {0}", passage.id)}
                onClick={() => onChange(passages.filter((entry) => entry.id !== passage.id))}
              >
                <Trash2 />
              </Button>
            ) : null}
          </div>
        ))}
      </fieldset>
    </Card>
  );
}
