import { useAdminText } from "@/i18n/admin-text";
import { useContext, useState } from "react";
import type { TableBlock } from "../../model/contracts";
import type { EditorItem, Passage } from "../../model/admin-types";
import { normalizeItem } from "../../model/admin-editor";
import { isLetterRow, sectionLabel } from "../../model/choice-display";
import { langAttr, textDirection } from "../../model/employeeLanguage";
import { pointText, scaleDisplay } from "../../model/scale-points";
import { useTestImage, useTestPreview } from "../../queries/admin-bank";
import { Empty, QueryState } from "./AdminParts";
import { TestImageScope } from "./test-image-scope";

export function TestImage({ assetId, alt }: { assetId: string; alt: string }) {
  const tx = useAdminText();
  const instrumentId = useContext(TestImageScope);
  const image = useTestImage(instrumentId, assetId);
  if (image.isPending)
    return <p className="text-xs text-muted-foreground">{tx("Loading image…")}</p>;
  if (image.isError)
    return (
      <p className="text-xs text-destructive">
        {tx("Couldn't load the image.")}{" "}
        <button type="button" className="underline" onClick={() => void image.refetch()}>
          {tx("Try again")}
        </button>
      </p>
    );
  return image.url ? (
    <img
      src={image.url}
      alt={alt}
      className="max-h-72 max-w-full rounded-md border border-border"
    />
  ) : null;
}

export function TableView({ table, rtl = false }: { table: TableBlock; rtl?: boolean }) {
  return (
    <div className="my-3 overflow-x-auto" dir={rtl ? "rtl" : undefined}>
      <table className="min-w-full border-collapse text-sm">
        <thead>
          <tr>
            {table.headers.map((header, index) => (
              <th
                key={index}
                scope="col"
                className="border border-border bg-muted px-2 py-1 text-start font-semibold"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index} className="border border-border px-2 py-1">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One question exactly as the employee sees it (no keys, no rationale), read-only. */
export function PreviewItem({
  item,
  index,
  language,
  passages,
  showSections = true,
}: {
  item: EditorItem;
  index: number;
  language: "en" | "ar";
  passages: Passage[];
  /** False when the test hides section names from the person answering. */
  showSections?: boolean;
}) {
  const tx = useAdminText();
  const ar = language === "ar";
  const passage = item.passage_id
    ? passages.find((entry) => entry.id === item.passage_id)
    : undefined;
  const table = ar && item.table_ar ? item.table_ar : item.table;
  const prompt = ar && item.prompt_ar ? item.prompt_ar : item.prompt;
  const section = sectionLabel(item.section, showSections);
  return (
    <article
      className={`asm-preview-item ${ar ? "asm-rtl" : ""}`}
      dir={ar ? "rtl" : "ltr"}
      lang={language}
    >
      <p className="mb-1 text-xs text-muted-foreground">
        {ar ? `السؤال ${index + 1}` : tx("Question {0}", index + 1)}
        {section ? (
          <>
            {ar ? "، " : ", "}
            <bdi dir={textDirection(section, null)}>{section}</bdi>
          </>
        ) : null}
      </p>
      {passage ? (
        <div className={`asm-passage mb-3 ${ar ? "asm-rtl" : ""}`}>
          {ar && passage.text_ar ? passage.text_ar : passage.text}
        </div>
      ) : null}
      <h4>{prompt}</h4>
      {item.stimulus_asset_id ? (
        <TestImage
          assetId={item.stimulus_asset_id}
          alt={tx("Figure for question {0}", index + 1)}
        />
      ) : null}
      {table ? <TableView table={table} rtl={ar} /> : null}
      {item.kind === "single_choice" && isLetterRow(item.choices, language) ? (
        <div className="asm-preview-letters" role="group" aria-label={tx("Options")}>
          {item.choices.map((choice) => (
            <b key={choice.id} dir="ltr">
              {choice.id}
            </b>
          ))}
        </div>
      ) : null}
      {item.kind === "single_choice" && !isLetterRow(item.choices, language)
        ? item.choices.map((choice) => (
            <div key={choice.id} className="asm-preview-choice">
              <b>{choice.id}</b>
              <div className="grid gap-2">
                <span>{ar && choice.text_ar ? choice.text_ar : choice.text}</span>
                {choice.stimulus_asset_id ? (
                  <TestImage assetId={choice.stimulus_asset_id} alt={tx("Option {0}", choice.id)} />
                ) : null}
              </div>
            </div>
          ))
        : null}
      {item.kind === "numeric_entry" ? (
        <div className="mt-2">
          <input
            disabled
            aria-label={tx("Answer")}
            className="w-48 rounded-md border border-border px-2 py-1"
            placeholder={
              item.numeric_format === "two_decimal"
                ? "0.00"
                : ar
                  ? "اكتب رقماً"
                  : tx("Type a number")
            }
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {item.numeric_format === "two_decimal"
              ? ar
                ? "اكتب الإجابة بخانتين عشريتين."
                : tx("Give the answer to two decimal places.")
              : ar
                ? "رقم صحيح أو كسر مثل 3/4."
                : tx("A whole number or a fraction such as 3/4.")}
          </p>
        </div>
      ) : null}
      {item.kind === "scale" ? (
        <div className="mt-2 grid gap-1">
          <PreviewScale item={item} language={language} />
          {item.allow_na ? (
            <p className="text-xs text-muted-foreground">
              {ar ? "لا ينطبق" : tx("Not applicable")}
            </p>
          ) : null}
        </div>
      ) : null}
      {item.kind === "free_text" ? (
        <textarea
          disabled
          aria-label={tx("Answer")}
          rows={3}
          className="mt-2 w-full rounded-md border border-border p-2"
        />
      ) : null}
    </article>
  );
}

/**
 * The saved version exactly as the server projects it for an employee, in one
 * language at a time (the server already picked the language's text).
 */
export function PreviewPanel({
  instrumentId,
  arabic,
  dirty,
  showSections = true,
}: {
  instrumentId: string;
  arabic: boolean;
  dirty: boolean;
  showSections?: boolean;
}) {
  const tx = useAdminText();
  const [language, setLanguage] = useState<"en" | "ar">("en");
  const preview = useTestPreview(instrumentId, language, true);
  return (
    <QueryState query={preview} subject={tx("the preview")}>
      {(data) => (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {tx(
                "This is the saved draft as an employee sees it: no answer keys, one language per attempt",
              )}
              {data.time_limit_minutes ? tx(", {0} minutes", data.time_limit_minutes) : ""}.
              {dirty ? " " + tx("Save your changes to see them here.") : ""}
            </p>
            {arabic ? (
              <div
                className="admin-view-switch inline-flex rounded-lg border border-border p-0.5"
                role="group"
                aria-label={tx("Preview language")}
              >
                {(["en", "ar"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={language === value}
                    className={`rounded-md px-3 py-1 text-sm ${language === value ? "bg-primary text-primary-foreground" : ""}`}
                    onClick={() => setLanguage(value)}
                  >
                    {value === "en" ? tx("English") : "العربية"}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {arabic && language === "ar" && !data.available_languages.includes("ar") ? (
            <p role="status" className="text-sm text-warning-foreground">
              {tx(
                "Arabic isn't complete yet: every question, option, table, scale label and passage needs Arabic text. Employees see English until then.",
              )}
            </p>
          ) : null}
          {data.instructions ? (
            <p
              className="whitespace-pre-wrap text-sm"
              dir={textDirection(data.instructions, data.language === "ar" ? "ar" : null)}
              lang={langAttr(
                textDirection(data.instructions, data.language === "ar" ? "ar" : null),
              )}
            >
              {data.instructions}
            </p>
          ) : null}
          {data.items.length === 0 ? (
            <Empty title={tx("No questions saved yet")} />
          ) : (
            <div
              className={`asm-preview ${data.language === "ar" ? "ms-auto" : ""}`}
              dir={data.language === "ar" ? "rtl" : undefined}
            >
              {data.items.map((item, index) => (
                <PreviewItem
                  key={item.original_id}
                  item={normalizeItem({
                    ...item,
                    choices: item.choices.map((choice) => ({
                      ...choice,
                      text_ar: "",
                      stimulus_asset_id: choice.stimulus_asset_id ?? null,
                    })),
                    scale_labels: item.scale_labels
                      ? { ...item.scale_labels, min_ar: "", max_ar: "" }
                      : null,
                  })}
                  index={index}
                  language={data.language}
                  showSections={showSections}
                  passages={(data.passages ?? []).map((passage) => ({ ...passage, text_ar: "" }))}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </QueryState>
  );
}

/**
 * The scale as the person sees it: worded ends beside the row, or (spec 021)
 * each point's label under its number, a vertical "number, label" list on
 * narrow screens.
 */
function PreviewScale({ item, language }: { item: EditorItem; language: "en" | "ar" }) {
  const tx = useAdminText();
  const min = item.scale_min ?? 1;
  const max = item.scale_max ?? 10;
  const shown = scaleDisplay(item.scale_labels, min, max, language);
  if (shown.mode === "points")
    return (
      <ol className="asm-scale-points" aria-label={language === "ar" ? "المقياس" : tx("Scale")}>
        {shown.points.map((point) => (
          <li key={point.value} title={pointText(point.value, point.label, language)}>
            <span data-point>{point.value}</span>
            <span className="asm-scale-point-label">{point.label}</span>
          </li>
        ))}
      </ol>
    );
  const low = shown.points[0]?.label ?? "";
  const high = shown.points.at(-1)?.label ?? "";
  return (
    <div className="asm-scale" role="group" aria-label={tx("Scale")}>
      <span className="text-xs text-muted-foreground">{low}</span>
      {shown.points.map((point) => (
        <span key={point.value} data-point>
          {point.value}
        </span>
      ))}
      <span className="text-xs text-muted-foreground">{high}</span>
    </div>
  );
}
