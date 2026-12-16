// One question, rendered the same way in the exam station, the portal player
// and the staff survey. It never receives answer keys or rationale.
import { useId, type ReactNode } from "react";
import { stringsFor, type Strings } from "../../i18n";
import type { Language, TableBlock } from "../../model/contracts";
import { choiceText, isLetterRow } from "../../model/choice-display";
import { NA_ANSWER, type PlayerItem } from "../../model/employeeAssessments";
import { langAttr, scaleAnchors, textDirection } from "../../model/employeeLanguage";
import { scaleDisplay } from "../../model/scale-points";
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
  /** Interface strings; defaults to the question's language. */
  t?: Strings;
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
  t: strings,
}: Props) {
  const t = strings ?? stringsFor(language);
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
          {renderFigure(item.stimulus_asset_id, t.imageForQuestion)}
        </figure>
      )}
      {table && <QuestionTable table={table} language={language} label={t.tableForQuestion} />}

      <div className="aq-answer">
        {item.kind === "single_choice" && isLetterRow(item.choices, language) && (
          // Letter-only options (the picture shows them): one row of large
          // letters that wraps on narrow screens; Arabic runs it right to left.
          <div
            role="radiogroup"
            aria-labelledby={promptId}
            className="aq-letters"
            dir={language === "ar" ? "rtl" : "ltr"}
          >
            {item.choices.map((choice) => {
              const checked = value === choice.id;
              return (
                <label key={choice.id} className="aq-letter" data-checked={checked || undefined}>
                  <input
                    type="radio"
                    name={`${id}-choice`}
                    value={choice.id}
                    aria-label={t.choiceLetter(choice.id)}
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onChange(choice.id)}
                  />
                  <span aria-hidden="true" dir="ltr">
                    {choice.id}
                  </span>
                </label>
              );
            })}
          </div>
        )}

        {item.kind === "single_choice" && !isLetterRow(item.choices, language) && (
          <div role="radiogroup" aria-labelledby={promptId} className="aq-choices" dir={promptDir}>
            {item.choices.map((choice) => {
              const text = choiceText(choice, language);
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
                    {choice.id}
                  </span>
                  <span className="aq-choice-body">
                    {text ? (
                      <Bidi as="span" text={text} language={language} />
                    ) : choice.stimulus_asset_id ? null : (
                      <span className="aq-sr">{t.choiceLetter(choice.id)}</span>
                    )}
                    {choice.stimulus_asset_id && (
                      <span className="aq-choice-figure">
                        {renderFigure(choice.stimulus_asset_id, t.imageForChoice(choice.id))}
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
              {t.yourAnswer}
              {item.numeric_format === "two_decimal" ? t.twoDecimals : t.aNumber}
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
            <span>{t.yourAnswer}</span>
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
            t={t}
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
  t,
  item,
  value,
  onChange,
  language,
  disabled,
  labelledBy,
}: {
  t: Strings;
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
  // Spec 021: "points" puts each label under its number (a "number, label" list
  // under 480 px, see question.css); otherwise the worded ends sit above the row.
  const shown = scaleDisplay(item.scale_labels, min, max, language);
  const everyPoint = shown.mode === "points";
  const anchors = everyPoint ? null : scaleAnchors(item.scale_labels, language);
  // In Arabic the row runs right to left, so 1 sits on the right.
  const dir = language === "ar" ? "rtl" : "ltr";
  const na = value === NA_ANSWER;
  const chosen = na
    ? null
    : value === null || value === undefined || value === ""
      ? null
      : Number(value);
  const labelOf = (point: number) =>
    shown.points.find((entry) => entry.value === point)?.label ?? "";
  const chosenLabel = chosen === null ? "" : labelOf(chosen);
  const chosenText = na
    ? t.notApplicable
    : chosen === null
      ? null
      : chosenLabel
        ? `${chosen} (${chosenLabel})`
        : String(chosen);
  return (
    <div
      className="aq-scale"
      dir={dir}
      data-answered={chosenText ? true : undefined}
      data-labelled={everyPoint || undefined}
    >
      {anchors && (
        <div className="aq-scale-anchors">
          <span className="aq-anchor" data-end="min">
            <b dir="ltr">{min}</b>
            {anchors.min}
          </span>
          <span className="aq-anchor" data-end="max">
            <b dir="ltr">{max}</b>
            {anchors.max}
          </span>
        </div>
      )}
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        className="aq-scale-row"
        style={{ ["--aq-points" as string]: shown.points.length }}
      >
        {shown.points.map(({ value: point, label }) => {
          const anchor = label;
          const checked = chosen === point;
          return (
            <label key={point} className="aq-scale-point" data-checked={checked || undefined}>
              <input
                type="radio"
                name={name}
                value={point}
                aria-label={t.scalePoint(point, anchor)}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(point)}
              />
              <span aria-hidden="true" className="aq-scale-number">
                {point}
              </span>
              {everyPoint ? (
                <span aria-hidden="true" className="aq-scale-label">
                  {label}
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
      <div className="aq-scale-foot">
        <span className="aq-scale-chosen" aria-live="polite">
          {chosenText ? t.scaleChosen(chosenText) : t.scaleNoAnswer}
        </span>
        {item.allow_na && (
          <label className="aq-na" data-checked={na || undefined}>
            <input
              type="radio"
              name={name}
              value={NA_ANSWER}
              checked={na}
              disabled={disabled}
              onChange={() => onChange(NA_ANSWER)}
            />
            <span>{t.notApplicable}</span>
          </label>
        )}
      </div>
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
