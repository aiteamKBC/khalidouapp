// Spec 024 phase 3: the charts of one questionnaire. Trend per dimension, teams
// by dimension, change beside the same-people change, and the spread.
import { ChartPanel } from "../../admin/overview/ChartPanel";
import type { InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import {
  COMPANY,
  FEW_ANSWERS,
  cellsOf,
  changeReach,
  direction,
  heatRows,
  monthName,
  score,
  shade,
  signed,
  spread,
  trendSeries,
  type Cell,
  type CompanyInsights,
  type InsightDimension,
} from "../../../model/questionnaire-insights";
import { overviewStrings } from "../../../model/overview";
import { ChangeMark, FigureTable, SpreadBar } from "../charts/marks";
import { LineLegend, TrendGrid } from "../charts/TrendGrid";

type Common = {
  t: InsightsStrings;
  data: CompanyInsights;
  dimensions: InsightDimension[];
};
const isFew = (cell: Cell | null) => Boolean(cell && cell.count > 0 && cell.small);

export function TrendPanel({
  t,
  data,
  dimensions,
  slots,
}: Common & { slots: readonly (string | null)[] }) {
  const items = dimensions.map((dimension) => ({
    dimension,
    series: trendSeries(data, dimension.key, slots, t.company),
  }));
  const lines = items[0]?.series ?? [];
  const months = data.trend.map((row) => row.period);
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={t.trend.title}
      note={months.length > 1 ? t.trend.note : t.trend.single}
      empty={months.length === 0}
      emptyText={t.test.noDimensions}
      chart={
        <>
          <LineLegend lines={lines} label={t.trend.legend} />
          <TrendGrid
            lang={t.lang}
            loading={t.loading}
            noValue={t.trend.noValue}
            fewLabel={t.few}
            items={items.map(({ dimension, series }) => ({
              key: dimension.key,
              name: dimension.name,
              min: dimension.scale_min,
              max: dimension.scale_max,
              latest: data.company[dimension.key]?.mean ?? null,
              change: data.company[dimension.key]?.change ?? null,
              lines: series.map((line) => ({
                ...line,
                points: line.points.map((point) => ({
                  period: point.period,
                  value: point.mean,
                  count: point.count,
                })),
              })),
            }))}
          />
        </>
      }
      table={
        <FigureTable
          caption={t.trend.title}
          head={[t.change.dimension, t.movers.group, ...months.map((m) => monthName(m, t.lang))]}
          rows={items.flatMap(({ dimension, series }) =>
            series.map((line) => ({
              key: `${dimension.key}|${line.key}`,
              cells: [
                dimension.name,
                <bdi key="g">{line.name}</bdi>,
                ...line.points.map((point) => (
                  <span key={point.period}>
                    {point.mean === null ? t.trend.noValue : score(point.mean)}
                    {point.count > 0 ? (
                      <span className="qz-muted"> ({t.answers(point.count)})</span>
                    ) : null}
                  </span>
                )),
              ],
            })),
          )}
        />
      }
    />
  );
}

function CellFigures({ t, cell }: { t: InsightsStrings; cell: Cell | null }) {
  if (!cell || cell.count === 0) return <span className="qz-muted">{t.trend.noValue}</span>;
  return (
    <>
      <b>{score(cell.mean)}</b>
      {cell.change === null ? null : <>, {signed(cell.change)}</>}
      <div className="qz-few">
        {t.answers(cell.count)}
        {isFew(cell) ? `. ${t.few}` : ""}
      </div>
    </>
  );
}

export function HeatPanel({ t, data, dimensions }: Common) {
  const rows = heatRows(data, dimensions, t.company);
  const anyFew = rows.some((row) => row.cells.some(isFew));
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={t.heat.title}
      note={data.compare ? t.heat.note(monthName(data.compare, t.lang)) : t.heat.noteOnly}
      empty={dimensions.length === 0}
      emptyText={t.test.noDimensions}
      chart={
        <>
          <div className="qz-table-wrap">
            <table className="qz-heat">
              <thead>
                <tr>
                  <th>{t.heat.team}</th>
                  {dimensions.map((dimension) => (
                    <th key={dimension.key} dir="auto">
                      {dimension.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <th>
                      <bdi>{row.name}</bdi>
                    </th>
                    {row.cells.map((cell, index) => {
                      const dimension = dimensions[index];
                      const has = cell !== null && cell.count > 0;
                      return (
                        <td
                          key={dimension.key}
                          data-few={isFew(cell) || undefined}
                          data-shade={shade(
                            has ? cell.mean : null,
                            dimension.scale_min,
                            dimension.scale_max,
                          )}
                          title={
                            has
                              ? `${row.name}, ${dimension.name}: ${score(cell.mean)}. ${t.answers(cell.count)}`
                              : t.trend.noValue
                          }
                        >
                          {has ? (
                            <>
                              <b>{score(cell.mean)}</b>
                              {direction(cell.change) === "none" ? null : (
                                <ChangeMark value={cell.change} text={signed(cell.change)} />
                              )}
                            </>
                          ) : (
                            "–"
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="qz-ramp">
            {t.heat.low}
            <span>
              {[1, 2, 3, 4, 5].map((step) => (
                <i key={step} style={{ background: `var(--q-heat-${step})` }} />
              ))}
            </span>
            {t.heat.high}
            {anyFew ? <bdi>* {t.few}</bdi> : null}
          </div>
        </>
      }
      table={
        <FigureTable
          caption={t.heat.title}
          head={[
            t.heat.team,
            ...dimensions.map((entry) => <bdi key={entry.key}>{entry.name}</bdi>),
          ]}
          rows={rows.map((row) => ({
            key: row.key,
            cells: [
              row.name,
              ...row.cells.map((cell, index) => <CellFigures key={index} t={t} cell={cell} />),
            ],
          }))}
        />
      }
    />
  );
}

export function SpreadPanel({
  t,
  data,
  dimensions,
  group,
  groupName,
}: Common & { group: string; groupName: string }) {
  const cells = cellsOf(data, group);
  const rows = dimensions.map((dimension) => ({
    dimension,
    cell: cells[dimension.key] ?? null,
    parts: spread(cells[dimension.key]),
  }));
  const labels = { low: t.spread.low, middle: t.spread.middle, high: t.spread.high };
  const title = t.spread.title(groupName);
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={title}
      note={t.spread.note}
      empty={rows.every((row) => row.parts === null)}
      emptyText={t.test.noDimensions}
      chart={
        <>
          <ul className="qz-legend">
            {(["low", "middle", "high"] as const).map((band) => (
              <li key={band}>
                <i data-band={band} /> {labels[band]}
              </li>
            ))}
          </ul>
          <div className="qz-rows">
            {rows.map(({ dimension, cell, parts }) => (
              <div key={dimension.key} className="qz-row">
                <span className="qz-row-name">
                  <bdi>{dimension.name}</bdi>
                </span>
                {cell && parts ? (
                  <SpreadBar low={cell.low} middle={cell.middle} high={cell.high} labels={labels} />
                ) : (
                  <span className="qz-muted">{t.trend.noValue}</span>
                )}
                <span className="qz-row-end">
                  <b>{score(cell?.mean)}</b>
                  {isFew(cell) ? <span className="qz-few">{t.few}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </>
      }
      table={
        <FigureTable
          caption={title}
          head={[
            t.spread.dimension,
            t.spread.low,
            t.spread.middle,
            t.spread.high,
            t.spread.average,
            t.movers.count,
          ]}
          rows={rows.map(({ dimension, cell }) => ({
            key: dimension.key,
            cells: [
              dimension.name,
              cell?.low ?? 0,
              cell?.middle ?? 0,
              cell?.high ?? 0,
              score(cell?.mean),
              <span key="n">
                {cell?.count ?? 0}
                {isFew(cell) ? <span className="qz-muted"> ({t.few})</span> : null}
              </span>,
            ],
          }))}
        />
      }
    />
  );
}

/** One bar from the zero line; it grows to the reading direction's end for a rise. */
function ChangeBar({
  value,
  reach,
  kind,
}: {
  value: number | null;
  reach: number;
  kind: "matched" | "plain";
}) {
  const share = value === null ? 0 : (Math.abs(value) / reach) * 50;
  return (
    <span>
      <i
        className={`qz-bar-${kind}`}
        style={{
          inlineSize: `${share}%`,
          ...(value !== null && value < 0
            ? { insetInlineEnd: "50%" }
            : { insetInlineStart: "50%" }),
        }}
      />
    </span>
  );
}

export function ChangePanel({
  t,
  data,
  dimensions,
  group,
  groupName,
}: Common & { group: string; groupName: string }) {
  const cells = cellsOf(data, group);
  const rows = dimensions.map((dimension) => ({
    dimension,
    cell: cells[dimension.key] ?? null,
  }));
  const reach = changeReach(rows.map((row) => row.cell));
  const month = data.compare ? monthName(data.compare, t.lang) : "";
  const title = data.compare ? t.change.title(groupName, month) : t.change.matched;
  const matchedText = (cell: Cell | null) =>
    cell && !cell.matched_available ? t.change.unavailable : signed(cell?.matched_change);
  const few = (cell: Cell | null) =>
    Boolean(cell?.matched_available && cell.matched_count > 0 && cell.matched_count < FEW_ANSWERS);
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={title}
      note={t.change.note}
      empty={!data.compare || rows.every(({ cell }) => !cell || cell.change === null)}
      emptyText={t.change.empty}
      chart={
        <>
          <ul className="qz-legend">
            <li>
              <i className="qz-bar-matched" /> {t.change.matched}
            </li>
            <li>
              <i className="qz-bar-plain" /> {t.change.plain}
            </li>
          </ul>
          <div className="qz-rows">
            {rows.map(({ dimension, cell }) => (
              <div key={dimension.key} className="qz-row">
                <span className="qz-row-name">
                  <bdi>{dimension.name}</bdi>
                </span>
                <span className="qz-zero">
                  <ChangeBar value={cell?.matched_change ?? null} reach={reach} kind="matched" />
                  <ChangeBar value={cell?.change ?? null} reach={reach} kind="plain" />
                </span>
                <span className="qz-row-end">
                  <b>{matchedText(cell)}</b>
                  <span className="qz-muted">{signed(cell?.change)}</span>
                </span>
              </div>
            ))}
          </div>
        </>
      }
      table={
        <FigureTable
          caption={title}
          head={[t.change.dimension, t.change.matched, t.change.plain]}
          rows={rows.map(({ dimension, cell }) => ({
            key: dimension.key,
            cells: [
              dimension.name,
              <span key="m">
                {matchedText(cell)}
                {cell?.matched_available && cell.matched_count > 0 ? (
                  <span className="qz-muted">
                    {" "}
                    ({t.change.matchedCount(cell.matched_count)}
                    {few(cell) ? `, ${t.few}` : ""})
                  </span>
                ) : null}
              </span>,
              <span key="p">
                {signed(cell?.change)}
                {cell ? <span className="qz-muted"> ({t.answers(cell.count)})</span> : null}
              </span>,
            ],
          }))}
        />
      }
    />
  );
}

export const groupNameOf = (t: InsightsStrings, data: CompanyInsights, group: string) =>
  group === COMPANY ? t.company : (data.teams.find((team) => team.key === group)?.name ?? group);
