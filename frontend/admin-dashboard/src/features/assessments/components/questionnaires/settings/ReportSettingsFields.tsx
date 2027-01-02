// What a high score of a test means in the monthly report, and from which score
// a result needs attention. The same fields serve any questionnaire.
import { useId } from "react";
import { Input } from "@/components/ui/input";
import type { AssignStrings } from "../../../i18n/questionnaires-assign-en";
import {
  DIRECTIONS,
  attentionLine,
  differingTopics,
  type Direction,
  type ReportSettings,
  type ReportSettingsView,
} from "../../../model/questionnaire-settings";
import { PickOne } from "../insights/parts";

/** The settings while they are typed: the line is text until it is saved. */
export type ReportDraft = Omit<ReportSettings, "line"> & { line: string };

export const editedReport = (saved?: ReportSettingsView): ReportDraft => ({
  direction: saved?.direction ?? "higher",
  line: String(saved?.line ?? 5.5),
  topics: saved?.topics ?? {},
});

/** The settings to save, or null while the line is not a valid number. */
export function readReport(draft: ReportDraft): ReportSettings | null {
  const line = attentionLine(draft.line);
  return line === null
    ? null
    : { direction: draft.direction, line, topics: differingTopics(draft.direction, draft.topics) };
}

export function ReportSettingsFields({
  t,
  saved,
  value,
  onChange,
  invalid,
}: {
  t: AssignStrings;
  saved: ReportSettingsView;
  value: ReportDraft;
  onChange: (next: ReportDraft) => void;
  invalid: boolean;
}) {
  const f = t.family;
  const lineId = useId();
  const options = DIRECTIONS.map((direction) => ({
    value: direction,
    label: f.directions[direction],
  }));
  const topics = saved.topic_names;
  const lang = t.dir === "rtl" ? "ar" : "en";
  return (
    <section className="mt-5 border-t pt-4">
      <h3 className="text-sm font-semibold">{f.reportTitle}</h3>
      <p className="text-xs text-muted-foreground">
        {f.reportHint} {saved.chosen ? null : f.reportDefault}
      </p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <PickOne
          lang={lang}
          label={f.directionLabel}
          value={value.direction}
          options={options}
          onChange={(next) => onChange({ ...value, direction: next as Direction })}
        />
        <div className="grid content-start gap-1.5 text-sm">
          <label htmlFor={lineId}>{f.line}</label>
          <Input
            id={lineId}
            dir="ltr"
            inputMode="decimal"
            className="w-24"
            value={value.line}
            aria-invalid={invalid}
            aria-describedby={`${lineId}-hint`}
            onChange={(event) => onChange({ ...value, line: event.target.value })}
          />
          <span
            id={`${lineId}-hint`}
            className={invalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
          >
            {invalid ? f.lineProblem : f.lineHint}
          </span>
        </div>
      </div>
      {topics.length > 1 ? (
        <details className="mt-4 text-sm" open={Object.keys(saved.topics).length > 0}>
          <summary className="cursor-pointer font-medium">{f.topics}</summary>
          <p className="mt-1 text-xs text-muted-foreground">{f.topicsHint}</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {topics.map((topic) => (
              <PickOne
                key={topic}
                lang={lang}
                label={topic}
                value={value.topics[topic] ?? value.direction}
                options={options}
                onChange={(next) =>
                  onChange({ ...value, topics: { ...value.topics, [topic]: next as Direction } })
                }
              />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
