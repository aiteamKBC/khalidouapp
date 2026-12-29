import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Count } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChartBar, Table } from "../kit/icons";
import { Button, Who } from "../kit/kit";
import { figure } from "../kit/lots";
import {
  BAND_NAMES,
  away,
  dialOf,
  farthest,
  groupOf,
  monthName,
  nearest,
  percentOf,
  runsOf,
  tidyTop,
} from "../model/performance";
import type { StatMonth, StatRow, Statistics } from "../model/types";

function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Bars grow away from one shared line, the average: one side is ahead, the other behind. */
export function Diverge({
  rows,
  average,
  who,
  onPick,
}: {
  rows: StatRow[];
  average: number | null;
  who: string | null;
  onPick: (who: string) => void;
}) {
  const { l, t } = useText();
  const far = farthest(rows);
  return (
    <div className="diverge raised">
      <p className="diverge-average">
        <span>
          {average === null
            ? t("Average", "المتوسط")
            : t(`Average ${figure(average)}`, `المتوسط ${figure(average)}`)}
        </span>
      </p>
      <ol>
        {rows.map((row, i) => {
          if (row.ratio === null || !row.band) return null;
          const off = row.ratio - 1,
            side = off >= 0 ? "is-ahead" : "is-behind";
          return (
            <li
              key={row.person.id}
              style={
                { "--i": Math.min(i, 12), "--k": Math.min(1, Math.abs(off) / far) } as CSSProperties
              }
            >
              <button
                type="button"
                data-group={groupOf(row.band)}
                aria-pressed={row.person.id === who}
                onClick={() => onPick(row.person.id)}
              >
                <Who who={row.person} sub={l(BAND_NAMES[row.band])} />
                <span className="diverge-track">
                  <i className={side} />
                  <span className={`off num ${side}`}>
                    <bdi>{away(row.ratio)}</bdi>
                  </span>
                </span>
                <strong className="num">
                  {figure(row.points)}
                  <span className="sr"> {t("points", "نقطة")}</span>
                </strong>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Half a dial with the house's own bands on it. */
export function Gauge({ ratio, bands }: { ratio: number; bands: Statistics["bands"] }) {
  const { t, lang } = useText();
  const { most, arcs } = dialOf(bands);
  const share = Math.max(0, Math.min(1, ratio / most));
  const point = (k: number) => {
    const a = Math.PI * (1 - k);
    return `${110 + 92 * Math.cos(a)} ${112 - 92 * Math.sin(a)}`;
  };
  const said = percentOf(ratio);
  return (
    <div className="gauge">
      <svg
        viewBox="0 0 220 124"
        width="230"
        role="img"
        aria-label={t(`${figure(said)}% of the average`, `${figure(said)}% من المتوسط`)}
      >
        <g transform={lang === "ar" ? "translate(220 0) scale(-1 1)" : undefined}>
          {arcs.map(
            ({ group, from, to }) =>
              to - from > 0.014 && (
                <path
                  key={group}
                  d={`M${point(from + 0.006)} A92 92 0 0 1 ${point(to - 0.006)}`}
                  className="dial"
                  data-group={group}
                />
              ),
          )}
          <g className="needle" style={{ "--turn": `${(share - 0.5) * 180}deg` } as CSSProperties}>
            <path d="M105 112 L110 36 L115 112Z" />
            <circle cx="110" cy="112" r="9" />
          </g>
        </g>
      </svg>
      <strong>
        <Count value={said} suffix="%" />
      </strong>
      <small>{t("of the average", "من المتوسط")}</small>
    </div>
  );
}

/** Twelve months of one person against the average, as a drawing or as a table. */
export function Trend({ name, months }: { name: string; months: StatMonth[] }) {
  const { t, lang } = useText();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const rtl = lang === "ar";
  const mine = months.map((one) => one.points),
    average = months.map((one) => one.average);
  const last = months.length - 1;
  const H = 240,
    top = 16,
    base = H - 30,
    end = 30;
  const max = tidyTop([...mine, ...average.map((value) => value ?? 0)]);
  const start = 22 + figure(max).length * 8;
  const flip = (x: number) => (rtl ? width - x : x);
  const room = Math.max(1, width - start - end);
  const x = (i: number) => flip(start + (i / Math.max(1, last)) * room);
  const y = (value: number) => base - (value / max) * (base - top);
  const line = (points: number[], values: (number | null)[]) =>
    points.map((i, n) => `${n ? "L" : "M"}${x(i)} ${y(values[i]!)}`).join(" ");
  const all = months.map((_, i) => i);
  // Every month where there is room for its name; otherwise every second or third, counted from the newest.
  const step = Math.max(1, Math.ceil(((last + 1) * 46) / room));
  const some = average.some((value) => value !== null);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setAt(nearest(((rtl ? width - px : px) - start) / room, months));
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape" && at !== null) {
      event.stopPropagation();
      return setAt(null);
    }
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowLeft" || event.key === "ArrowRight"
            ? Math.max(
                0,
                Math.min(last, (at ?? last + 1) + ((event.key === "ArrowRight") === rtl ? -1 : 1)),
              )
            : null;
    if (next === null) return;
    event.preventDefault();
    setAt(next);
  };
  const picked = at === null ? undefined : months[at];
  return (
    <div className="trend-box">
      <div className="trend-top">
        {!table && (
          <ul className="trend-key">
            <li>
              <i className="is-mine" />
              {name}
            </li>
            {some && (
              <li>
                <i className="is-average" />
                {t("Average", "المتوسط")}
              </li>
            )}
          </ul>
        )}
        <Button
          kind="quiet"
          icon={table ? <ChartBar size={16} /> : <Table size={16} />}
          onClick={() => setTable(!table)}
        >
          {table ? t("Show the drawing", "عرض الرسم") : t("Show as a table", "عرض كجدول")}
        </Button>
      </div>
      {table ? (
        <div
          className="table-wrap"
          tabIndex={0}
          role="region"
          aria-label={t("Points by month", "النقاط حسب الشهر")}
        >
          <table className="ah-table">
            <thead>
              <tr>
                <th>{t("Month", "الشهر")}</th>
                <th className="n">{t("Points", "النقاط")}</th>
                <th className="n">{t("Average", "المتوسط")}</th>
              </tr>
            </thead>
            <tbody>
              {[...months].reverse().map((one) => (
                <tr key={one.month}>
                  <th scope="row">{monthName(one.month, lang)}</th>
                  <td className="n num">{figure(one.points)}</td>
                  <td className="n num">{one.average === null ? "–" : figure(one.average)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="trend"
          ref={ref}
          tabIndex={0}
          role="group"
          aria-label={t(
            `Points of ${name} by month. Use the arrow keys to read each one.`,
            `نقاط ${name} حسب الشهر. استخدم مفاتيح الأسهم لقراءة كل شهر.`,
          )}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setAt(null);
          }}
          onKeyDown={key}
          onBlur={() => setAt(null)}
        >
          {width > 0 && last >= 0 && (
            <svg width={width} height={H} aria-hidden="true">
              {[0, 0.5, 1].map((k) => (
                <g key={k}>
                  <line
                    x1={flip(start)}
                    x2={flip(width - end)}
                    y1={y(max * k)}
                    y2={y(max * k)}
                    className="grid"
                  />
                  <text x={flip(start - 10)} y={y(max * k) + 4} textAnchor="end" className="tick">
                    {figure(max * k)}
                  </text>
                </g>
              ))}
              {months.map(
                (one, i) =>
                  (last - i) % step === 0 && (
                    <text key={one.month} x={x(i)} y={H - 6} textAnchor="middle" className="tick">
                      {monthName(one.month, lang, true)}
                    </text>
                  ),
              )}
              {at !== null && <line x1={x(at)} x2={x(at)} y1={top} y2={base} className="cross" />}
              <path
                d={`${line(all, mine)} L${x(last)} ${base} L${x(0)} ${base}Z`}
                className="spark-area"
              />
              {runsOf(average).map((run) =>
                run.length > 1 ? (
                  <path key={run[0]} d={line(run, average)} className="line-average" />
                ) : (
                  <circle
                    key={run[0]}
                    cx={x(run[0]!)}
                    cy={y(average[run[0]!]!)}
                    r="4"
                    className="dot-average"
                  />
                ),
              )}
              <path d={line(all, mine)} className="line-mine" />
              {mine.map((value, i) => (
                <circle
                  key={i}
                  cx={x(i)}
                  cy={y(value)}
                  r={i === at || i === last ? 6 : 4}
                  className="dot-mine"
                />
              ))}
            </svg>
          )}
          <div role="status">
            {picked && (
              <div
                className="trend-tip"
                dir={rtl ? "rtl" : "ltr"}
                style={{ left: Math.max(84, Math.min(width - 84, x(at!))) }}
              >
                <strong>{monthName(picked.month, lang)}</strong>
                <span>
                  <span>{t("Points", "النقاط")}</span>
                  <b className="num">{figure(picked.points)}</b>
                </span>
                <span>
                  <span>{t("Average", "المتوسط")}</span>
                  <b className="num">{picked.average === null ? "–" : figure(picked.average)}</b>
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
