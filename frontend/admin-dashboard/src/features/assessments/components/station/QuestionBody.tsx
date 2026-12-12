// One question, rendered the same way in the exam station, the portal player
// and the staff survey. It never receives answer keys or rationale.
import { useId, type ReactNode } from "react";
import type { Language, TableBlock } from "../../model/contracts";
import { NA_ANSWER, type PlayerItem } from "../../model/employeeAssessments";
import { langAttr, scaleAnchors, textDirection } from "../../model/employeeLanguage";
import { numericDraft } from "../../model/stationAnswers";
import "./question.css";

export type FigureRenderer = (assetId: string, alt: string) => ReactNode;

type Props = {
  item: PlayerItem;
  value: string | number | null | undefined;
  onChange: (value: string | number | null) => void;
  language: Language | null;
  renderFigure: FigureRenderer;
  disabled?: boolean;
  /** Visible heading above the prompt, e.g. "Question 4 of 30". */
  heading?: ReactNode;
};

function Bidi({
  text,
  language,
  as = "p",
  className,
}: {
  text: string;
  language: Language | null;
  as?: "p" | "span" | "div";
  className?: string;
}) {
  const dir = textDirection(text, language);
  const Tag = as;
  return (
    <Tag dir={dir} lang={langAttr(dir)} className={className}>
      {text}
    </Tag>
  );
}

export function QuestionTable({
  table,
  language,
  label,
}: {
  table: TableBlock;
  language: Language | null;
  label: string;
}) {
  const sample = [...table.headers, ...(table.rows[0] ?? [])].join(" ");
  const dir = textDirection(sample, language);
  return (
    <div className="aq-table-wrap" dir={dir} lang={langAttr(dir)}>
      <table className="aq-table">
        <caption className="aq-sr">{label}</caption>
        {table.headers.length > 0 && (
          <thead>
            <tr>
              {table.headers.map((header, index) => (
                <th key={index} scope="col">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function QuestionBody({
  item,
  value,
  onChange,
  language,
  renderFigure,
  disabled,
  heading,
}: Props) {
  const id = useId();
  const prompt = (language === "ar" && item.prompt_ar) || item.prompt;
  const table = (language === "ar" && item.table_ar) || item.table;
  const promptDir = textDirection(prompt, language);
  const promptId = `${id}-prompt`;

  return (
    <div className="aq" data-dir={promptDir}>
      {heading}
      <div id={promptId} className="aq-prompt" dir={promptDir} lang={langAttr(promptDir)}>
        {prompt}
      </div>
      {item.stimulus_text && (
        <Bidi
          text={item.stimulus_text}
          language={item.stimulus_language ?? language}
          className="aq-stimulus"
        />
      )}
      {item.stimulus_asset_id && (
        <figure className="aq-figure">
          {renderFigure(item.stimulus_asset_id, "Image for this question")}
        </figure>
      )}
      {table && <QuestionTable table={table} language={language} label="Table for this question" />}

      <div className="aq-answer">
        {item.kind === "single_choice" && (
          <div role="radiogroup" aria-labelledby={promptId} className="aq-choices" dir={promptDir}>
            {item.choices.map((choice, index) => {
              const text = (language === "ar" && choice.text_ar) || choice.text;
              const checked = value === choice.id;
              return (
                <label key={choice.id} className="aq-choice" data-checked={checked || undefined}>
                  <input
                    type="radio"
                    name={`${id}-choice`}
                    value={choice.id}
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onChange(choice.id)}
                  />
                  <span className="aq-choice-mark" aria-hidden="true">
                    {String.fromCharCode(65 + index)}
                  </span>
                  <span className="aq-choice-body">
                    {text && <Bidi as="span" text={text} language={language} />}
                    {choice.stimulus_asset_id && (
                      <span className="aq-choice-figure">
                        {renderFigure(
                          choice.stimulus_asset_id,
                          `Image for choice ${String.fromCharCode(65 + index)}`,
                        )}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        )}

        {item.kind === "numeric_entry" && (
          <label className="aq-field">
            <span>
              Your answer
              {item.numeric_format === "two_decimal" ? " (to two decimal places)" : " (a number)"}
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              className="aq-numeric"
              value={value === null || value === undefined ? "" : String(value)}
              disabled={disabled}
              onChange={(event) => {
                const next = numericDraft(event.target.value);
                onChange(next === "" ? null : next);
              }}
            />
          </label>
        )}

        {item.kind === "free_text" && (
          <label className="aq-field">
            <span>Your answer</span>
            <textarea
              rows={7}
              maxLength={10_000}
              dir={language === "ar" ? "rtl" : "auto"}
              value={value === null || value === undefined ? "" : String(value)}
              disabled={disabled}
              onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
            />
          </label>
        )}

        {item.kind === "scale" && (
          <ScaleInput
            item={item}
            value={value}
            onChange={onChange}
            language={language}
            disabled={disabled}
            labelledBy={promptId}
          />
        )}
      </div>
    </div>
  );
}

function ScaleInput({
  item,
  value,
  onChange,
  language,
  disabled,
  labelledBy,
}: {
  item: PlayerItem;
  value: string | number | null | undefined;
  onChange: (value: string | number | null) => void;
  language: Language | null;
  disabled?: boolean;
  labelledBy: string;
}) {
  const name = useId();
  const min = item.scale_min ?? 1;
  const max = item.scale_max ?? 10;
  const points = Array.from({ length: Math.max(0, max - min + 1) }, (_, index) => min + index);
  const anchors = scaleAnchors(item.scale_labels, language);
  const dir = language === "ar" ? "rtl" : "ltr";
  return (
    <div className="aq-scale" dir={dir}>
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        className="aq-scale-row"
        style={{ ["--aq-points" as string]: points.length }}
      >
        {points.map((point) => {
          const label =
            point === min && anchors?.min
              ? `${point}, ${anchors.min}`
              : point === max && anchors?.max
                ? `${point}, ${anchors.max}`
                : String(point);
          return (
            <label
              key={point}
              className="aq-scale-point"
              data-checked={Number(value) === point && value !== NA_ANSWER ? true : undefined}
            >
              <input
                type="radio"
                name={name}
                value={point}
                aria-label={label}
                checked={Number(value) === point && value !== NA_ANSWER}
                disabled={disabled}
                onChange={() => onChange(point)}
              />
              <span aria-hidden="true">{point}</span>
            </label>
          );
        })}
      </div>
      {anchors && (
        <div className="aq-scale-anchors" aria-hidden="true">
          <span lang={langAttr(textDirection(anchors.min, language))}>{anchors.min}</span>
          <span lang={langAttr(textDirection(anchors.max, language))}>{anchors.max}</span>
        </div>
      )}
      {item.allow_na && (
        <label className="aq-na" data-checked={value === NA_ANSWER || undefined}>
          <input
            type="radio"
            name={name}
            value={NA_ANSWER}
            checked={value === NA_ANSWER}
            disabled={disabled}
            onChange={() => onChange(NA_ANSWER)}
          />
          <span>{language === "ar" ? "لا ينطبق" : "Not applicable"}</span>
        </label>
      )}
    </div>
  );
}

/** A reading passage shared by several questions. */
export function PassagePanel({
  text,
  language,
  title = "Reading passage",
}: {
  text: string;
  language: Language | null;
  title?: string;
}) {
  const dir = textDirection(text, language);
  return (
    <section className="aq-passage" aria-label={title}>
      <h3 className="aq-passage-title">{title}</h3>
      <div dir={dir} lang={langAttr(dir)} className="aq-passage-text">
        {text}
      </div>
    </section>
  );
}
