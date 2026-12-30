// Spec 024: small multiples. One chart per dimension, never many lines in one.
import { lazy, Suspense } from "react";
import {
  direction,
  monthsBetween,
  score,
  signed,
  type Lang,
} from "../../../model/questionnaire-insights";
import type { TrendLine } from "./TrendChart";
import { ChangeMark } from "./marks";

const TrendChart = lazy(() => import("./TrendChart"));
const HEIGHT = 148;

export type TrendItem = {
  key: string;
  name: string;
  /** Which questionnaire the topic belongs to, when the grid holds several. */
  from?: string;
  min: number;
  max: number;
  latest: number | null;
  change: number | null;
  lines: TrendLine[];
};

export function TrendGrid({
  lang,
  items,
  loading,
  noValue,
  fewLabel,
}: {
  lang: Lang;
  items: TrendItem[];
  loading: string;
  noValue: string;
  fewLabel?: string;
}) {
  // One month axis for the whole grid, so the charts can be read across.
  const months = monthsBetween(
    items.flatMap((item) =>
      item.lines.flatMap((line) =>
        line.points.filter((point) => point.value !== null).map((point) => point.period),
      ),
    ),
  );
  return (
    <div className="qz-grid">
      {items.map((item) => (
        <figure key={item.key} className="qz-mini">
          <figcaption>
            <span className="qz-mini-name">
              <bdi>{item.name}</bdi>
              {item.from ? (
                <small>
                  <bdi>{item.from}</bdi>
                </small>
              ) : null}
            </span>
            <span className="qz-mini-value">
              <b>{score(item.latest)}</b>
              {direction(item.change) === "none" ? null : (
                <ChangeMark value={item.change} text={signed(item.change)} />
              )}
            </span>
          </figcaption>
          <Suspense
            fallback={<div className="qz-skel" style={{ height: HEIGHT }} aria-label={loading} />}
          >
            <TrendChart
              lang={lang}
              months={months}
              lines={item.lines}
              min={item.min}
              max={item.max}
              height={HEIGHT}
              noValue={noValue}
              fewLabel={fewLabel}
            />
          </Suspense>
        </figure>
      ))}
    </div>
  );
}

export function LineLegend({
  lines,
  label,
}: {
  lines: Omit<TrendLine, "points">[];
  label: string;
}) {
  if (lines.length < 2) return null;
  return (
    <ul className="qz-legend" aria-label={label}>
      {lines.map((line) => (
        <li key={line.key}>
          <i
            data-line
            style={{
              background: line.slot === null ? "var(--q-main)" : `var(--q-series-${line.slot + 1})`,
            }}
          />
          <bdi>{line.name}</bdi>
        </li>
      ))}
    </ul>
  );
}
