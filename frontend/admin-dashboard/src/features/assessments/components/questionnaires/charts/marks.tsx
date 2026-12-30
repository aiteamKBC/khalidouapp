// Spec 024: the marks drawn in HTML. They size to their labels and mirror for
// Arabic on their own (logical properties only).
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { direction } from "../../../model/questionnaire-insights";

/** A change with its arrow. No good or bad colour: a rise can be a warning. */
export function ChangeMark({ value, text }: { value: number | null; text: string }) {
  const way = direction(value);
  const Icon = way === "up" ? ArrowUp : way === "down" ? ArrowDown : Minus;
  return (
    <span className="qz-change" data-way={way}>
      {way === "none" ? null : <Icon aria-hidden="true" />}
      {text}
    </span>
  );
}

export function FigureTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: ReactNode[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <div className="qz-table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table className="qz-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((label, index) => (
              <th key={index} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row" dir="auto">
                    {cell}
                  </th>
                ) : (
                  <td key={index}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Low, middle and high as one split bar; the count sits inside where it fits. */
export function SpreadBar({
  low,
  middle,
  high,
  labels,
}: {
  low: number;
  middle: number;
  high: number;
  labels: { low: string; middle: string; high: string };
}) {
  const total = low + middle + high;
  const parts = [
    { key: "low", value: low, label: labels.low },
    { key: "middle", value: middle, label: labels.middle },
    { key: "high", value: high, label: labels.high },
  ].filter((part) => part.value > 0);
  return (
    <span className="qz-spread">
      {parts.map((part) => (
        <span
          key={part.key}
          data-band={part.key}
          style={{ flexGrow: part.value }}
          title={`${part.label}: ${part.value}`}
        >
          {part.value / total >= 0.12 ? part.value : null}
        </span>
      ))}
    </span>
  );
}

/** A dot on the scale: where a person or a group stands, not an amount. */
export function ScaleLine({
  from,
  to,
  at,
  tone,
}: {
  /** Shares of the scale, 0 to 1; from/to draw the range from lowest to highest. */
  from?: number | null;
  to?: number | null;
  at: number | null;
  tone?: number | null;
}) {
  const colour =
    tone === null || tone === undefined ? "var(--q-main)" : `var(--q-series-${tone + 1})`;
  const hasRange = typeof from === "number" && typeof to === "number";
  return (
    <span className="qz-scale" aria-hidden="true">
      {hasRange ? (
        <span
          className="qz-scale-range"
          style={{
            insetInlineStart: `${from * 100}%`,
            inlineSize: `${Math.max(0, to - from) * 100}%`,
            background: colour,
          }}
        />
      ) : null}
      {at === null ? null : (
        <span
          className="qz-scale-dot"
          style={{ insetInlineStart: `${at * 100}%`, background: colour }}
        />
      )}
    </span>
  );
}

type OnScale = { scale_min: number; scale_max: number };
/** The scale's two ends: once under the last row, or under each row when scales differ. */
export function ScaleEnds({ rows, index }: { rows: readonly OnScale[]; index: number }) {
  const { scale_min, scale_max } = rows[index];
  const next = rows[index + 1];
  if (next && next.scale_min === scale_min && next.scale_max === scale_max) return null;
  return (
    <span className="qz-scale-ends">
      <span>{scale_min}</span>
      <span>{scale_max}</span>
    </span>
  );
}
