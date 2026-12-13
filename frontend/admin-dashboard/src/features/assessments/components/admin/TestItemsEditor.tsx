import { useState } from "react";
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
import type { TableBlock } from "../../model/contracts";
import type { EditorChoice, EditorItem, ItemKind, Passage } from "../../model/admin-types";
import {
  CHOICE_IDS,
  KIND_LABEL,
  SCALE_MAX,
  SCALE_MIN,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  addColumn,
  addRow,
  blankChoice,
  blankItem,
  blankTable,
  nextPassageId,
  removeColumn,
  removeRow,
  setCell,
  withKind,
  type EditorProblem,
} from "../../model/admin-editor";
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
          <nav className="asm-item-list" aria-label="Questions">
            {items.map((item, position) => (
              <button
                key={position}
                type="button"
                aria-current={position === at}
                data-problem={flagged.has(item.original_id)}
                onClick={() => setIndex(position)}
              >
                <b>{item.original_id || "?"}</b>
                <span className="truncate">{item.prompt || "Untitled question"}</span>
              </button>
            ))}
            {items.length === 0 ? (
              <p className="p-2 text-sm text-muted-foreground">No questions yet.</p>
            ) : null}
          </nav>
          {!readOnly ? (
            <div className="mt-2 grid gap-2 border-t border-border pt-2">
              <Select value={newKind} onValueChange={(value) => setNewKind(value as ItemKind)}>
                <SelectTrigger aria-label="Type of new question">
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
                <Plus className="h-4 w-4" /> Add question
              </Button>
            </div>
          ) : null}
        </Card>

        {current ? (
          <Card className="p-5">
            <fieldset disabled={readOnly} className="grid gap-4">
              <legend className="sr-only">Question {current.original_id}</legend>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-28">
                  <Field label="ID" htmlFor="item-id">
                    <Input
                      id="item-id"
                      value={current.original_id}
                      maxLength={120}
                      onChange={(event) => update({ original_id: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="w-56">
                  <Field label="Type">
                    <Select
                      value={current.kind}
                      onValueChange={(kind) => update(withKind(current, kind as ItemKind))}
                      disabled={readOnly}
                    >
                      <SelectTrigger aria-label="Question type">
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
                  <Field label="Section (display group)" htmlFor="item-section">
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
                      aria-label="Move up"
                      onClick={() => move(-1)}
                      disabled={at === 0}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Move down"
                      onClick={() => move(1)}
                      disabled={at === items.length - 1}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete question"
                      onClick={remove}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className={`grid gap-3 ${arabic ? "md:grid-cols-2" : ""}`}>
                <Field label="Question (English)" htmlFor="item-prompt">
                  <Textarea
                    id="item-prompt"
                    rows={4}
                    value={current.prompt}
                    onChange={(event) => update({ prompt: event.target.value })}
                  />
                </Field>
                {arabic ? (
                  <Field label="Question (Arabic)" htmlFor="item-prompt-ar">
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
                <Field label="Shared passage">
                  <Select
                    value={current.passage_id ?? NONE}
                    onValueChange={(value) => update({ passage_id: value === NONE ? null : value })}
                    disabled={readOnly}
                  >
                    <SelectTrigger aria-label="Shared passage">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No passage</SelectItem>
                      {draft.passages.map((passage) => (
                        <SelectItem key={passage.id} value={passage.id}>
                          {passage.id}: {passage.text.slice(0, 40) || "empty"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <ImageField
                  label="Image on the question"
                  assetId={current.stimulus_asset_id}
                  readOnly={readOnly}
                  upload={upload}
                  onChange={(id) => update({ stimulus_asset_id: id })}
                />
              </div>

              <TableField
                label="Table in the question"
                table={current.table}
                readOnly={readOnly}
                onChange={(table) => update({ table })}
              />
              {arabic && current.table ? (
                <TableField
                  label="Arabic table"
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
                  arabic={arabic}
                  readOnly={readOnly}
                  upload={upload}
                  onChange={(choices) => update({ choices })}
                />
              ) : null}

              {current.kind === "numeric_entry" ? (
                <Field
                  label="Answer format"
                  hint="Exact accepts whole numbers and fractions such as 3/4."
                >
                  <Select
                    value={current.numeric_format}
                    onValueChange={(value) =>
                      update({ numeric_format: value as EditorItem["numeric_format"] })
                    }
                    disabled={readOnly}
                  >
                    <SelectTrigger aria-label="Answer format" className="w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="exact">Exact (whole number or fraction)</SelectItem>
                      <SelectItem value="two_decimal">Two decimal places</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}

              {current.kind === "scale" ? (
                <ScaleField item={current} arabic={arabic} update={update} />
              ) : null}

              {current.kind === "free_text" ? (
                <p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">
                  A person marks this answer from the Marking screen before the result is released.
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
              ? "This test has no questions."
              : "Pick a question type and add the first question."}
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
  if (problems.length === 0) return null;
  return (
    <ul className="grid gap-1 text-sm" aria-label="Problems">
      {problems.map((problem, index) => (
        <li
          key={index}
          className={problem.level === "error" ? "text-destructive" : "text-warning-foreground"}
        >
          {problem.item_id ? <b>{problem.item_id}: </b> : null}
          {problem.message}
          {problem.level === "warning" ? " (warning)" : ""}
        </li>
      ))}
    </ul>
  );
}

function ChoicesField({
  choices,
  arabic,
  readOnly,
  upload,
  onChange,
}: {
  choices: EditorChoice[];
  arabic: boolean;
  readOnly: boolean;
  upload: (file: File) => Promise<{ id: string }>;
  onChange: (choices: EditorChoice[]) => void;
}) {
  const set = (id: string, patch: Partial<EditorChoice>) =>
    onChange(choices.map((choice) => (choice.id === id ? { ...choice, ...patch } : choice)));
  const missing = CHOICE_IDS.find((id) => !choices.some((choice) => choice.id === id));
  return (
    <div className="grid gap-2">
      <p className="text-xs font-medium text-muted-foreground">
        Options (the correct one is set in Answer keys)
      </p>
      {choices.map((choice) => (
        <div key={choice.id} className="grid gap-2 rounded-md border border-border p-3">
          <div
            className={`grid items-start gap-2 ${arabic ? "md:grid-cols-[2rem_1fr_1fr_auto]" : "md:grid-cols-[2rem_1fr_auto]"}`}
          >
            <b className="pt-2 text-center text-[var(--admin-plum-2)]">{choice.id}</b>
            <Input
              aria-label={`Option ${choice.id} in English`}
              value={choice.text}
              onChange={(event) => set(choice.id, { text: event.target.value })}
            />
            {arabic ? (
              <Input
                aria-label={`Option ${choice.id} in Arabic`}
                dir="rtl"
                lang="ar"
                className="asm-rtl"
                value={choice.text_ar}
                onChange={(event) => set(choice.id, { text_ar: event.target.value })}
              />
            ) : null}
            {!readOnly && choices.length > 2 ? (
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Remove option ${choice.id}`}
                onClick={() => onChange(choices.filter((entry) => entry.id !== choice.id))}
              >
                <X />
              </Button>
            ) : null}
          </div>
          <ImageField
            label={`Image for option ${choice.id}`}
            compact
            assetId={choice.stimulus_asset_id}
            readOnly={readOnly}
            upload={upload}
            onChange={(id) => set(choice.id, { stimulus_asset_id: id })}
          />
        </div>
      ))}
      {!readOnly && missing ? (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          onClick={() =>
            onChange([...choices, blankChoice(missing)].sort((a, b) => a.id.localeCompare(b.id)))
          }
        >
          <Plus className="h-4 w-4" /> Add option {missing}
        </Button>
      ) : null}
    </div>
  );
}

function ScaleField({
  item,
  arabic,
  update,
}: {
  item: EditorItem;
  arabic: boolean;
  update: (patch: Partial<EditorItem>) => void;
}) {
  const labels = item.scale_labels ?? { min: "", max: "", min_ar: "", max_ar: "" };
  const setLabel = (patch: Partial<typeof labels>) =>
    update({ scale_labels: { ...labels, ...patch } });
  const range = Array.from(
    { length: SCALE_MAX - SCALE_MIN + 1 },
    (_, offset) => SCALE_MIN + offset,
  );
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-3">
        {(["scale_min", "scale_max"] as const).map((key) => (
          <div key={key} className="w-32">
            <Field label={key === "scale_min" ? "Lowest point" : "Highest point"}>
              <Select
                value={String(item[key] ?? "")}
                onValueChange={(value) => update({ [key]: Number(value) })}
              >
                <SelectTrigger aria-label={key === "scale_min" ? "Lowest point" : "Highest point"}>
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
          Offer "Not applicable" (left out of averages)
        </label>
      </div>
      <div className={`grid gap-3 ${arabic ? "md:grid-cols-2" : "md:grid-cols-2"}`}>
        <Field label="Low end in words" htmlFor="scale-min">
          <Input
            id="scale-min"
            placeholder="Never"
            value={labels.min}
            onChange={(event) => setLabel({ min: event.target.value })}
          />
        </Field>
        <Field label="High end in words" htmlFor="scale-max">
          <Input
            id="scale-max"
            placeholder="Always"
            value={labels.max}
            onChange={(event) => setLabel({ max: event.target.value })}
          />
        </Field>
        {arabic ? (
          <>
            <Field label="Low end in Arabic" htmlFor="scale-min-ar">
              <Input
                id="scale-min-ar"
                dir="rtl"
                lang="ar"
                className="asm-rtl"
                value={labels.min_ar}
                onChange={(event) => setLabel({ min_ar: event.target.value })}
              />
            </Field>
            <Field label="High end in Arabic" htmlFor="scale-max-ar">
              <Input
                id="scale-max-ar"
                dir="rtl"
                lang="ar"
                className="asm-rtl"
                value={labels.max_ar}
                onChange={(event) => setLabel({ max_ar: event.target.value })}
              />
            </Field>
          </>
        ) : null}
      </div>
    </div>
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
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      toast.error("Use a PNG or JPEG image.");
      return;
    }
    setBusy(true);
    try {
      const asset = await upload(file);
      onChange(asset.id);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't upload the image."));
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
              Remove image
            </Button>
          ) : null}
        </div>
      ) : !readOnly ? (
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">
          <ImagePlus className="h-4 w-4" />
          {busy
            ? "Uploading…"
            : compact
              ? `Add ${label.toLowerCase()}`
              : "Add image (PNG or JPEG, up to 8 MB)"}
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
        <span className="text-sm text-muted-foreground">No image</span>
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
        <Plus className="h-4 w-4" /> Add {label.toLowerCase()}
      </Button>
    );
  return (
    <div className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label} ({table.headers.length} of {TABLE_MAX_COLUMNS} columns, {table.rows.length} of{" "}
          {TABLE_MAX_ROWS} rows)
        </span>
        {!readOnly ? (
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={table.headers.length >= TABLE_MAX_COLUMNS}
              onClick={() => onChange(addColumn(table))}
            >
              Add column
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={table.rows.length >= TABLE_MAX_ROWS}
              onClick={() => onChange(addRow(table))}
            >
              Add row
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
              Remove table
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
                      aria-label={`Header ${column + 1}`}
                      className={`font-semibold ${rtl ? "asm-rtl" : ""}`}
                      maxLength={500}
                      value={header}
                      onChange={(event) => onChange(setCell(table, -1, column, event.target.value))}
                    />
                    {!readOnly && table.headers.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Remove column ${column + 1}`}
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
                      aria-label={`Row ${rowIndex + 1}, column ${column + 1}`}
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
                      aria-label={`Remove row ${rowIndex + 1}`}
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
  const set = (id: string, patch: Partial<Passage>) =>
    onChange(passages.map((passage) => (passage.id === id ? { ...passage, ...patch } : passage)));
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">Shared passages</h3>
          <p className="text-xs text-muted-foreground">
            A passage stays pinned above every question that points to it.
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
            <Plus className="h-4 w-4" /> Add passage
          </Button>
        ) : null}
      </div>
      {passages.length === 0 ? <p className="text-sm text-muted-foreground">No passages.</p> : null}
      <fieldset disabled={readOnly} className="grid gap-3">
        {passages.map((passage) => (
          <div
            key={passage.id}
            className={`grid gap-2 ${arabic ? "md:grid-cols-[3rem_1fr_1fr_auto]" : "md:grid-cols-[3rem_1fr_auto]"}`}
          >
            <b className="pt-2 text-sm">{passage.id}</b>
            <Textarea
              aria-label={`Passage ${passage.id} in English`}
              rows={4}
              value={passage.text}
              onChange={(event) => set(passage.id, { text: event.target.value })}
            />
            {arabic ? (
              <Textarea
                aria-label={`Passage ${passage.id} in Arabic`}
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
                aria-label={`Remove passage ${passage.id}`}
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
