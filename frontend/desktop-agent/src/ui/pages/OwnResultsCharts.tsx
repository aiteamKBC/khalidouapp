// Spec 024: the two figures of the "own results" part, drawn by hand in SVG and
// CSS so the installer does not carry a chart library.
import { useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useT } from "../../i18n";
import { changeText, plotPoints, scalePosition, scoreText } from "../../ownResults";
import type { OwnTopic, OwnTrendTopic } from "../../types/ownResults";

export function useNames() {
  const { language } = useT();
  return {
    title: (item: { title: string; title_ar: string | null }) => (language === "ar" && item.title_ar) || item.title,
    name: (item: { name: string; name_ar: string | null }) => (language === "ar" && item.name_ar) || item.name,
  };
}

/** "December 2026" from "2026-12", without a time-zone shift. */
export function useMonth() {
  const { language } = useT();
  const make = (month: "long" | "short") => (period: string) => {
    const value = new Date(`${period}-15T12:00:00Z`);
    return Number.isNaN(value.getTime())
      ? period
      : new Intl.DateTimeFormat(language === "ar" ? "ar-u-nu-latn" : "en-GB", { month, year: "numeric", timeZone: "UTC" }).format(value);
  };
  return { long: make("long"), short: make("short") };
}

/** A figure with its table twin; the switch names the figure for a screen reader. */
export function Figure({ title, note, columns, chart, table }: { title: string; note?: ReactNode; columns?: number; chart: ReactNode; table: ReactNode }) {
  const { t } = useT();
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <figure
      className={asTable ? "s24-figure is-table" : "s24-figure"}
      style={columns ? ({ "--s24-columns": Math.min(3, columns) } as CSSProperties) : undefined}
      aria-labelledby={id}
    >
      <figcaption>
        <div>
          <h3 id={id}>{title}</h3>
          {note ? <p className="pg-muted">{note}</p> : null}
        </div>
        <div className="pg-chips" role="group" aria-label={t("qr.view", { title })}>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              className={asTable === value ? "active" : ""}
              aria-pressed={asTable === value}
              onClick={() => setAsTable(value)}
            >
              {t(value ? "qr.table" : "qr.chart")}
            </button>
          ))}
        </div>
      </figcaption>
      {asTable ? <div className="s24-scroll" tabIndex={0} role="group" aria-labelledby={id}>{table}</div> : chart}
    </figure>
  );
}

/** One row per topic: a dot on the topic's own scale, with the scale's two ends. */
export function ScaleList({ topics }: { topics: OwnTopic[] }) {
  const { t } = useT();
  const { name } = useNames();
  return (
    <ul className="s24-scales">
      {topics.map((topic, index) => {
        const scale = t("qr.scale", { min: scoreText(topic.scale_min), max: scoreText(topic.scale_max) });
        return (
          <li key={`${topic.name}-${index}`} title={topic.score === null ? scale : `${name(topic)}: ${scoreText(topic.score)} (${scale})`}>
            <span className="s24-scale-name">{name(topic)}</span>
            <span className="s24-track" aria-hidden="true">
              <span>{scoreText(topic.scale_min)}</span>
              <span className="s24-rail">
                {topic.score === null ? null : (
                  <span
                    className="s24-dot"
                    style={{ insetInlineStart: `${scalePosition(topic.score, topic.scale_min, topic.scale_max) * 100}%` }}
                  />
                )}
              </span>
              <span>{scoreText(topic.scale_max)}</span>
            </span>
            <strong>
              {topic.score === null ? t("qr.none") : scoreText(topic.score)}
              <span className="s22-sr"> ({scale})</span>
            </strong>
          </li>
        );
      })}
    </ul>
  );
}

export function ScaleTable({ topics }: { topics: OwnTopic[] }) {
  const { t } = useT();
  const { name } = useNames();
  return (
    <table className="s24-table">
      <thead>
        <tr>
          <th scope="col">{t("qr.topic")}</th>
          <th scope="col">{t("qr.score")}</th>
          <th scope="col">{t("qr.scaleHead")}</th>
        </tr>
      </thead>
      <tbody>
        {topics.map((topic, index) => (
          <tr key={`${topic.name}-${index}`}>
            <th scope="row">{name(topic)}</th>
            <td>{topic.score === null ? t("qr.none") : scoreText(topic.score)}</td>
            <td>{t("qr.range", { min: scoreText(topic.scale_min), max: scoreText(topic.scale_max) })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const WIDTH = 280;
const HEIGHT = 84;
const BOX = { left: 26, top: 9, width: WIDTH - 52, height: HEIGHT - 18 };

/** One topic over time. The line above the plot shows the month pointed at, or the latest. */
export function TrendPlot({ topic }: { topic: OwnTrendTopic }) {
  const { t, dir } = useT();
  const { name } = useNames();
  const month = useMonth();
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const rtl = dir === "rtl";
  const points = plotPoints(topic, BOX, rtl);
  const last = points.length - 1;
  const shown = points[Math.min(active ?? last, last)];
  const ends = rtl ? [points[last], points[0]] : [points[0], points[last]];

  function point(event: PointerEvent<SVGSVGElement>) {
    const area = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - area.left) / area.width) * WIDTH;
    let nearest = 0;
    points.forEach((item, index) => {
      if (Math.abs(item.x - x) < Math.abs(points[nearest].x - x)) nearest = index;
    });
    setActive(nearest);
  }

  function key(event: KeyboardEvent) {
    const now = active ?? last;
    const later = rtl ? "ArrowLeft" : "ArrowRight";
    const earlier = rtl ? "ArrowRight" : "ArrowLeft";
    const next = { [later]: now + 1, [earlier]: now - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  }

  return (
    <div className="s24-plot">
      <h4 id={id}>{name(topic)}</h4>
      <p className="s24-readout" aria-live={active === null ? "off" : "polite"}>
        <strong>{scoreText(shown.score)}</strong> <span>{month.long(shown.period)}</span>
      </p>
      {topic.change === null ? null : (
        <p className="s24-change">
          <bdi dir="ltr">{changeText(topic.change)}</bdi> {t("qr.since")}
        </p>
      )}
      <div
        className="s24-plot-area"
        role="group"
        tabIndex={0}
        aria-labelledby={id}
        aria-describedby={`${id}-help`}
        onKeyDown={key}
        onBlur={() => setActive(null)}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          direction="ltr"
          aria-hidden="true"
          onPointerMove={point}
          onPointerLeave={() => setActive(null)}
        >
          {[topic.scale_max, topic.scale_min].map((value, index) => {
            const y = BOX.top + (index ? BOX.height : 0);
            return (
              <g key={index}>
                <line className="s24-grid" x1={BOX.left} x2={BOX.left + BOX.width} y1={y} y2={y} />
                <text x={rtl ? WIDTH - 2 : 2} y={y + 4} textAnchor={rtl ? "end" : "start"}>
                  {scoreText(value)}
                </text>
              </g>
            );
          })}
          {active === null ? null : (
            <line className="s24-cross" x1={shown.x} x2={shown.x} y1={BOX.top} y2={BOX.top + BOX.height} />
          )}
          <polyline className="s24-line" points={points.map((item) => `${item.x},${item.y}`).join(" ")} />
          {points.map((item) => (
            <circle key={item.period} className={item === shown ? "s24-point is-shown" : "s24-point"} cx={item.x} cy={item.y} r={item === shown ? 5.5 : 4} />
          ))}
        </svg>
      </div>
      <p className="s24-ends" dir="ltr" aria-hidden="true">
        {ends.map((item) => (
          <span key={item.period}>{month.short(item.period)}</span>
        ))}
      </p>
      <span id={`${id}-help`} className="s22-sr">{t("qr.keys")}</span>
    </div>
  );
}

export function TrendTable({ topics }: { topics: OwnTrendTopic[] }) {
  const { t } = useT();
  const { name } = useNames();
  const month = useMonth();
  const periods = [...new Set(topics.flatMap((topic) => topic.points.map((point) => point.period)))].sort();
  return (
    <table className="s24-table">
      <thead>
        <tr>
          <th scope="col">{t("qr.topic")}</th>
          {periods.map((period) => (
            <th scope="col" key={period}>{month.short(period)}</th>
          ))}
          <th scope="col">{t("qr.change")}</th>
          <th scope="col">{t("qr.scaleHead")}</th>
        </tr>
      </thead>
      <tbody>
        {topics.map((topic) => (
          <tr key={topic.name}>
            <th scope="row">{name(topic)}</th>
            {periods.map((period) => {
              const found = topic.points.find((point) => point.period === period);
              return <td key={period}>{found ? scoreText(found.score) : t("qr.none")}</td>;
            })}
            <td>{topic.change === null ? t("qr.none") : <bdi dir="ltr">{changeText(topic.change)}</bdi>}</td>
            <td>{t("qr.range", { min: scoreText(topic.scale_min), max: scoreText(topic.scale_max) })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
