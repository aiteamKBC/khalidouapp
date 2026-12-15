// The four Overview charts. Each chart view loads from the one lazy chunk
// (OverviewCharts); the table views are plain HTML and need no chunk.
import { lazy, Suspense, type ReactNode } from "react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  bandLabel,
  weekLabel,
  formatNumber,
  formatPercent,
  teamRows,
  type OverviewStats,
} from "../../../model/overview";
import { ChartPanel, ChartSkeleton } from "./ChartPanel";

const charts = () => import("./OverviewCharts");
const ByTestChart = lazy(() => charts().then((m) => ({ default: m.ByTestChart })));
const DistributionChart = lazy(() => charts().then((m) => ({ default: m.DistributionChart })));
const ByTeamChart = lazy(() => charts().then((m) => ({ default: m.ByTeamChart })));
const WeeklyChart = lazy(() => charts().then((m) => ({ default: m.WeeklyChart })));

const COLUMN_HEIGHT = 240;
const rowsHeight = (count: number) => Math.max(140, count * 36 + 40);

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

  const tests = stats.by_test;
  const testHeight = rowsHeight(tests.filter((row) => row.average_score !== null).length);
  const teams = teamRows(stats.by_team);
  const teamHeight = rowsHeight(teams.length);
  const distributionEmpty = stats.distribution.every((band) => band.count === 0);
  const served = { from: stats.period.date_from, to: stats.period.date_to };
  const weeklyEmpty = stats.weekly.every((week) => week.taken === 0);

  return (
    <div className="asm-ov-charts">
      <ChartPanel
        t={t}
        title={t.charts.byTest(period)}
        note={t.charts.byTestNote}
        height={testHeight}
        empty={!tests.some((row) => row.average_score !== null)}
        emptyText={t.charts.emptyByTest}
        chart={
          <Lazy height={testHeight} t={t}>
            <ByTestChart t={t} height={testHeight} rows={tests} />
          </Lazy>
        }
        table={
          <DataTable
            caption={t.charts.byTest(period)}
            head={[
              t.charts.test,
              t.charts.taken,
              t.charts.average,
              t.charts.passRate,
              t.charts.passMark,
            ]}
            rows={tests.map((row) => ({
              key: row.instrument_id,
              cells: [
                <span key="name">
                  {row.title} <span className="asm-ov-code">{row.code}</span>
                </span>,
                formatNumber(t.lang, row.taken, 0),
                n(row.average_score),
                pct(row.pass_rate),
                n(row.pass_mark),
              ],
            }))}
          />
        }
      />
      <ChartPanel
        t={t}
        title={t.charts.distribution(period)}
        note={t.charts.distributionNote}
        height={COLUMN_HEIGHT}
        empty={distributionEmpty}
        emptyText={t.charts.emptyDistribution}
        chart={
          <Lazy height={COLUMN_HEIGHT} t={t}>
            <DistributionChart t={t} height={COLUMN_HEIGHT} rows={stats.distribution} />
          </Lazy>
        }
        table={
          <DataTable
            caption={t.charts.distribution(period)}
            head={[t.charts.band, t.charts.results]}
            rows={stats.distribution.map((band) => ({
              key: `${band.from}`,
              cells: [bandLabel(t.lang, band), formatNumber(t.lang, band.count, 0)],
            }))}
          />
        }
      />
      <ChartPanel
        t={t}
        title={t.charts.byTeam(period)}
        note={t.charts.byTeamNote(stats.min_team_results)}
        height={teamHeight}
        empty={teams.length === 0}
        emptyText={t.charts.emptyByTeam}
        chart={
          <Lazy height={teamHeight} t={t}>
            <ByTeamChart t={t} height={teamHeight} rows={stats.by_team} />
          </Lazy>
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
                row.rate === null ? (
                  <i key="rate">{t.charts.notEnoughData}</i>
                ) : (
                  formatPercent(t.lang, row.rate)
                ),
              ],
            }))}
          />
        }
      />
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
    </div>
  );
}
