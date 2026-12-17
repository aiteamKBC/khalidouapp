// The four Overview charts. "By test" and "by team" are horizontal bar lists
// drawn in HTML: they use the full card width, size their label column to the
// longest name and mirror for Arabic on their own. The two column charts load
// recharts from one lazy chunk (OverviewCharts). Every chart has a table view
// with the same numbers, and colour is never the only signal.
import { lazy, Suspense, type CSSProperties, type ReactNode } from "react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  SMALL_SAMPLE,
  bandLabel,
  bandTone,
  barShare,
  formatNumber,
  formatPercent,
  labelColumnCh,
  smallSampleNote,
  teamRows,
  testTone,
  valuePlacement,
  weekLabel,
  type OverviewStats,
  type Tone,
} from "../../../model/overview";
import { ChartPanel, ChartSkeleton } from "./ChartPanel";

const charts = () => import("./OverviewCharts");
const DistributionChart = lazy(() => charts().then((m) => ({ default: m.DistributionChart })));
const WeeklyChart = lazy(() => charts().then((m) => ({ default: m.WeeklyChart })));

const COLUMN_HEIGHT = 220;

function Lazy({
  height,
  t,
  children,
}: {
  height: number;
  t: OverviewStrings;
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<ChartSkeleton height={height} label={t.charts.loading} />}>
      {children}
    </Suspense>
  );
}

function DataTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <table className="asm-ov-table">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {head.map((label, index) => (
            <th key={label} scope="col" data-num={index > 0 || undefined}>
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
                <th key={index} scope="row">
                  {cell}
                </th>
              ) : (
                <td key={index} data-num>
                  {cell}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type BarRow = {
  key: string;
  label: string;
  fullLabel: string;
  share: number;
  value: string;
  tone: Tone | "plum";
  /** Pass-mark marker position, 0 to 1. */
  mark?: number | null;
  markLabel?: string;
  side?: ReactNode;
};

/** Gap kept between a value and the pass-mark tick. */
const MARK_GAP = "5px";

/**
 * Horizontal bars in HTML: label column sized to the longest label (capped,
 * then cut with an ellipsis), the value at the bar's end, an optional pass-mark
 * marker drawn above and below the bar, and a right-hand column for extra
 * words. ``valuePlacement`` keeps the value off the tick and inside the track;
 * the track keeps end padding so a value placed after the bar never reaches
 * the side column.
 */
/** Gridlines and scale labels for a 0–100% bar list. */
const PERCENT_TICKS = [0, 25, 50, 75, 100];

function BarList({ rows, percentScale = false }: { rows: BarRow[]; percentScale?: boolean }) {
  const style = {
    "--asm-ov-label-ch": labelColumnCh(rows.map((row) => row.label)),
  } as CSSProperties;
  return (
    <div className="asm-ov-bars" style={style} data-scale={percentScale || undefined}>
      {rows.map((row) => {
        const place = valuePlacement(row.share, row.mark);
        const valueStyle: CSSProperties =
          place.kind === "inside"
            ? {
                insetInlineEnd: place.beforeMark
                  ? `calc(${(1 - place.end) * 100}% + ${MARK_GAP})`
                  : `${(1 - place.end) * 100}%`,
              }
            : {
                insetInlineStart: place.afterMark
                  ? `calc(${place.start * 100}% + ${MARK_GAP})`
                  : `${place.start * 100}%`,
              };
        return (
          <div key={row.key} className="asm-ov-bar-row">
            <span className="asm-ov-bar-label" title={row.fullLabel}>
              {row.label}
            </span>
            <span className="asm-ov-bar-track">
              <span className="asm-ov-bar-scale">
                <span
                  className="asm-ov-bar"
                  data-tone={row.tone}
                  style={{ inlineSize: `${row.share * 100}%` }}
                />
                <span
                  className="asm-ov-bar-value"
                  data-inside={place.kind === "inside" || undefined}
                  style={valueStyle}
                >
                  {row.value}
                </span>
                {row.mark !== null && row.mark !== undefined ? (
                  <span
                    className="asm-ov-bar-mark"
                    style={{ insetInlineStart: `${row.mark * 100}%` }}
                    title={row.markLabel}
                  />
                ) : null}
              </span>
            </span>
            <span className="asm-ov-bar-side">{row.side}</span>
          </div>
        );
      })}
      {percentScale ? (
        // A 0–100% scale under the bars (the table view carries the numbers).
        <div className="asm-ov-bar-row" aria-hidden="true">
          <span />
          <span className="asm-ov-bar-track asm-ov-bar-axis">
            <span className="asm-ov-bar-scale">
              {PERCENT_TICKS.map((tick) => (
                <span key={tick} data-at={tick} style={{ insetInlineStart: `${tick}%` }}>
                  {tick}%
                </span>
              ))}
            </span>
          </span>
          <span />
        </div>
      ) : null}
    </div>
  );
}

export function ChartsSection({
  t,
  stats,
  period,
}: {
  t: OverviewStrings;
  stats: OverviewStats;
  period: string;
}) {
  const n = (value: number | null, digits = 1) =>
    value === null ? t.charts.noValue : formatNumber(t.lang, value, digits);
  const pct = (value: number | null) =>
    value === null ? t.charts.noValue : formatPercent(t.lang, value);
  const toneWord = (tone: Tone) =>
    tone === "pass" ? t.charts.atOrAbove : tone === "below" ? t.charts.below : "—";

  const tests = stats.by_test.filter((row) => row.average_score !== null);
  const teams = teamRows(t, stats.by_team);
  const served = { from: stats.period.date_from, to: stats.period.date_to };
  const passMark = stats.distribution_pass_mark ?? null;
  const distributionEmpty = stats.distribution.every((band) => band.count === 0);
  const weeklyEmpty = stats.weekly.every((week) => week.taken === 0);

  const byTest = (
    <ChartPanel
      t={t}
      title={t.charts.byTest(period)}
      note={t.charts.byTestNote}
      empty={tests.length === 0}
      emptyText={t.charts.emptyByTest}
      chart={
        <BarList
          rows={tests.map((row) => ({
            key: row.instrument_id,
            label: row.title || row.code,
            fullLabel: `${row.title} (${row.code})`,
            share: barShare(row.average_score, 10),
            value: n(row.average_score),
            tone: testTone(row.average_score, row.pass_mark),
            mark: row.pass_mark === null ? null : barShare(row.pass_mark, 10),
            markLabel: row.pass_mark === null ? undefined : t.tiles.passMarkAt(n(row.pass_mark)),
            side: (
              <>
                {row.pass_rate === null ? null : (
                  <span>{t.charts.passedShort(pct(row.pass_rate))}</span>
                )}
                {smallSampleNote(t, row.taken) ? (
                  <span className="asm-ov-muted asm-ov-bar-note">
                    {smallSampleNote(t, row.taken)}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />
      }
      table={
        <DataTable
          caption={t.charts.byTest(period)}
          head={[
            t.charts.test,
            t.charts.taken,
            t.charts.average,
            t.charts.passMark,
            t.charts.passRate,
          ]}
          rows={stats.by_test.map((row) => ({
            key: row.instrument_id,
            cells: [
              <span key="name">
                {row.title} <span className="asm-ov-code">{row.code}</span>
              </span>,
              formatNumber(t.lang, row.taken, 0),
              <span key="avg">
                {n(row.average_score)}
                {row.average_score !== null && row.pass_mark !== null ? (
                  <span className="asm-ov-muted">
                    {" "}
                    ({toneWord(testTone(row.average_score, row.pass_mark))})
                  </span>
                ) : null}
              </span>,
              n(row.pass_mark),
              <span key="rate">
                {pct(row.pass_rate)}
                {smallSampleNote(t, row.taken) ? (
                  <span className="asm-ov-muted"> ({smallSampleNote(t, row.taken)})</span>
                ) : null}
              </span>,
            ],
          }))}
        />
      }
    />
  );

  const byTeam = (
    <ChartPanel
      t={t}
      title={t.charts.byTeam(period)}
      note={teams.some((row) => row.note) ? t.charts.byTeamNote(SMALL_SAMPLE) : undefined}
      empty={teams.length === 0}
      emptyText={t.charts.emptyByTeam}
      chart={
        <BarList
          percentScale
          rows={teams.map((row) => ({
            key: row.team_id,
            label: row.name,
            fullLabel: row.name,
            share: barShare(row.pass_rate, 100),
            value: pct(row.pass_rate),
            tone: "plum",
            side: row.note ? <span className="asm-ov-muted">{row.note}</span> : null,
          }))}
        />
      }
      table={
        <DataTable
          caption={t.charts.byTeam(period)}
          head={[t.charts.team, t.charts.taken, t.charts.passRate]}
          rows={teams.map((row) => ({
            key: row.team_id,
            cells: [
              row.name,
              formatNumber(t.lang, row.taken, 0),
              <span key="rate">
                {pct(row.pass_rate)}
                {row.note ? <span className="asm-ov-muted"> ({row.note})</span> : null}
              </span>,
            ],
          }))}
        />
      }
    />
  );

  const distribution = (
    <ChartPanel
      t={t}
      title={t.charts.distribution(period)}
      note={
        passMark === null
          ? t.charts.distributionMixed
          : t.charts.distributionNote(formatNumber(t.lang, passMark))
      }
      height={COLUMN_HEIGHT}
      empty={distributionEmpty}
      emptyText={t.charts.emptyDistribution}
      chart={
        <Lazy height={COLUMN_HEIGHT} t={t}>
          <DistributionChart
            t={t}
            height={COLUMN_HEIGHT}
            rows={stats.distribution}
            passMark={passMark}
          />
        </Lazy>
      }
      table={
        <DataTable
          caption={t.charts.distribution(period)}
          head={
            passMark === null
              ? [t.charts.band, t.charts.results]
              : [t.charts.band, t.charts.results, t.charts.passMark]
          }
          rows={stats.distribution.map((band) => ({
            key: `${band.from}`,
            cells: [
              bandLabel(t.lang, band),
              formatNumber(t.lang, band.count, 0),
              ...(passMark === null
                ? []
                : [bandTone(band, passMark) === "pass" ? t.charts.atOrAbove : t.charts.below]),
            ],
          }))}
        />
      }
    />
  );

  const weekly = (
    <ChartPanel
      t={t}
      title={t.charts.weekly(period)}
      note={t.charts.weeklyNote}
      height={COLUMN_HEIGHT}
      empty={weeklyEmpty}
      emptyText={t.charts.emptyWeekly}
      chart={
        <Lazy height={COLUMN_HEIGHT} t={t}>
          <WeeklyChart t={t} height={COLUMN_HEIGHT} rows={stats.weekly} period={served} />
        </Lazy>
      }
      table={
        <DataTable
          caption={t.charts.weekly(period)}
          head={[t.charts.weekOf, t.charts.taken]}
          rows={stats.weekly.map((week) => ({
            key: week.week_start,
            cells: [
              weekLabel(t, week.week_start, served, true),
              formatNumber(t.lang, week.taken, 0),
            ],
          }))}
        />
      }
    />
  );

  // Bar lists are full width and as tall as their rows; the two column charts
  // share a row at the same fixed height, so no card is left mostly empty.
  return (
    <div className="asm-ov-charts">
      {byTest}
      {byTeam}
      <div className="asm-ov-chart-pair">
        {distribution}
        {weekly}
      </div>
    </div>
  );
}
