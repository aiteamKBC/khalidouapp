// Spec 019 Overview charts. Loaded lazily (one chunk) by ChartPanel, so the
// recharts code is fetched only when a chart is shown. Single series each:
// plum bars on the card surface, the pass mark in magenta with a text label in
// the note above the chart, and every number also in the Table view.
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ReactNode } from "react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  bandLabel,
  formatNumber,
  formatPercent,
  shortTitle,
  teamRows,
  weekLabel,
  type OverviewStats,
} from "../../../model/overview";

type Common = { t: OverviewStrings; height: number };

const rtlOf = (t: OverviewStrings) => t.lang === "ar";
const tick = { fill: "var(--admin-muted)", fontSize: 12 };
const BAR = "var(--admin-plum)";
const MARK = "var(--admin-pink)";
const HALO = "var(--admin-card)";

function Tip({ active, children }: { active?: boolean; children: ReactNode }) {
  if (!active) return null;
  return <div className="asm-ov-tip">{children}</div>;
}

type Payload<T> = { active?: boolean; payload?: { payload?: T }[] };

// ---- average score by test ------------------------------------------------------

type TestRow = OverviewStats["by_test"][number] & { label: string; name: string };

type ShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  radius?: number | [number, number, number, number];
  background?: { x: number; y: number; width: number; height: number };
  payload?: TestRow;
};

/** The bar plus a magenta tick at this test's pass mark (0 to 10 axis). */
function PassMarkBar({ rtl, ...props }: ShapeProps & { rtl: boolean }) {
  const { background, payload } = props;
  const mark = payload?.pass_mark;
  let line: ReactNode = null;
  if (background && typeof mark === "number") {
    const share = Math.min(1, Math.max(0, mark / 10));
    const x = background.x + background.width * (rtl ? 1 - share : share);
    const y1 = background.y - 4;
    const y2 = background.y + background.height + 4;
    // A card-coloured halo under the tick keeps it >= 3:1 against both the
    // plum bar and the card surface, in light and dark.
    line = (
      <>
        <line x1={x} x2={x} y1={y1} y2={y2} stroke={HALO} strokeWidth={7} strokeLinecap="round" />
        <line x1={x} x2={x} y1={y1} y2={y2} stroke={MARK} strokeWidth={3} strokeLinecap="round" />
      </>
    );
  }
  return (
    <g>
      <Rectangle
        x={props.x}
        y={props.y}
        width={props.width}
        height={props.height}
        fill={props.fill}
        radius={props.radius}
      />
      {line}
    </g>
  );
}

export function ByTestChart({ t, height, rows }: Common & { rows: OverviewStats["by_test"] }) {
  const rtl = rtlOf(t);
  const data: TestRow[] = rows
    .filter((row) => row.average_score !== null)
    .map((row) => ({
      ...row,
      name: shortTitle(row.title || row.code),
      label:
        row.pass_rate === null
          ? formatNumber(t.lang, row.average_score ?? 0)
          : `${formatNumber(t.lang, row.average_score ?? 0)}, ${t.charts.passedShort(
              formatPercent(t.lang, row.pass_rate),
            )}`,
    }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout="vertical"
        barCategoryGap={10}
        margin={{ top: 6, bottom: 0, left: rtl ? 120 : 4, right: rtl ? 4 : 120 }}
      >
        <CartesianGrid horizontal={false} stroke="var(--admin-line)" />
        <XAxis
          type="number"
          domain={[0, 10]}
          ticks={[0, 2, 4, 6, 8, 10]}
          reversed={rtl}
          tick={tick}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: number) => formatNumber(t.lang, value)}
        />
        <YAxis
          type="category"
          dataKey="name"
          orientation={rtl ? "right" : "left"}
          width={176}
          tick={tick}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          cursor={{ fill: "var(--admin-hover)" }}
          content={({ active, payload }: Payload<TestRow>) => {
            const row = payload?.[0]?.payload;
            return row ? (
              <Tip active={active}>
                <b>{row.title}</b> ({row.code})
                <br />
                {t.charts.average}: {formatNumber(t.lang, row.average_score ?? 0)}
                <br />
                {t.charts.passRate}:{" "}
                {row.pass_rate === null ? t.charts.noValue : formatPercent(t.lang, row.pass_rate)}
                <br />
                {t.charts.passMark}:{" "}
                {row.pass_mark === null ? "—" : formatNumber(t.lang, row.pass_mark)}
                <br />
                {t.charts.taken}: {formatNumber(t.lang, row.taken, 0)}
              </Tip>
            ) : null;
          }}
        />
        <Bar
          dataKey="average_score"
          fill={BAR}
          maxBarSize={20}
          radius={rtl ? [4, 0, 0, 4] : [0, 4, 4, 0]}
          isAnimationActive={false}
          shape={(props: unknown) => <PassMarkBar {...(props as ShapeProps)} rtl={rtl} />}
        >
          <LabelList
            dataKey="label"
            position={rtl ? "left" : "right"}
            offset={8}
            fill="var(--admin-ink)"
            fontSize={12}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// ---- score distribution -----------------------------------------------------------

export function DistributionChart({
  t,
  height,
  rows,
}: Common & { rows: OverviewStats["distribution"] }) {
  const rtl = rtlOf(t);
  const data = rows.map((row) => ({ ...row, band: bandLabel(t.lang, row) }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} barCategoryGap={4} margin={{ top: 18, left: 0, right: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--admin-line)" />
        <XAxis
          dataKey="band"
          reversed={rtl}
          tick={tick}
          axisLine={false}
          tickLine={false}
          interval={0}
        />
        <YAxis
          allowDecimals={false}
          orientation={rtl ? "right" : "left"}
          width={36}
          tick={tick}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: number) => formatNumber(t.lang, value, 0)}
        />
        <Tooltip
          cursor={{ fill: "var(--admin-hover)" }}
          content={({ active, payload }: Payload<(typeof data)[number]>) => {
            const row = payload?.[0]?.payload;
            return row ? (
              <Tip active={active}>
                {t.charts.band}: {row.band}
                <br />
                {t.charts.results}: {formatNumber(t.lang, row.count, 0)}
              </Tip>
            ) : null;
          }}
        />
        <Bar dataKey="count" fill={BAR} radius={[4, 4, 0, 0]} isAnimationActive={false}>
          <LabelList
            dataKey="count"
            position="top"
            fill="var(--admin-ink)"
            fontSize={11}
            formatter={(value: number) => (value > 0 ? formatNumber(t.lang, value, 0) : "")}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// ---- pass rate by team ------------------------------------------------------------

export function ByTeamChart({ t, height, rows }: Common & { rows: OverviewStats["by_team"] }) {
  const rtl = rtlOf(t);
  const data = teamRows(rows).map((row) => ({
    ...row,
    plot: row.rate ?? 0,
    label:
      row.rate === null ? t.charts.notEnoughDetail(row.taken) : formatPercent(t.lang, row.rate),
  }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout="vertical"
        barCategoryGap={10}
        margin={{ top: 6, bottom: 0, left: rtl ? 8 : 4, right: rtl ? 4 : 8 }}
      >
        <CartesianGrid horizontal={false} stroke="var(--admin-line)" />
        <XAxis
          type="number"
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          reversed={rtl}
          tick={tick}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: number) => `${formatNumber(t.lang, value, 0)}%`}
        />
        <YAxis
          type="category"
          dataKey="name"
          orientation={rtl ? "right" : "left"}
          width={96}
          tick={tick}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          cursor={{ fill: "var(--admin-hover)" }}
          content={({ active, payload }: Payload<(typeof data)[number]>) => {
            const row = payload?.[0]?.payload;
            return row ? (
              <Tip active={active}>
                <b>{row.name}</b>
                <br />
                {t.charts.passRate}: {row.label}
                <br />
                {t.charts.taken}: {formatNumber(t.lang, row.taken, 0)}
              </Tip>
            ) : null;
          }}
        />
        <Bar
          dataKey="plot"
          fill={BAR}
          maxBarSize={20}
          radius={rtl ? [4, 0, 0, 4] : [0, 4, 4, 0]}
          isAnimationActive={false}
        >
          {/* "Not enough data" rows have a zero-width bar (nothing drawn) and say so in words. */}
          <LabelList
            dataKey="label"
            content={(props: {
              x?: number | string;
              y?: number | string;
              width?: number | string;
              height?: number | string;
              index?: number;
            }) => {
              const row = data[props.index ?? -1];
              if (!row) return null;
              // The chart box is always laid out left to right (overview.css);
              // in Arabic the axis is reversed, so bars grow leftwards (negative width).
              const end = Number(props.x ?? 0) + Number(props.width ?? 0);
              const y = Number(props.y ?? 0) + Number(props.height ?? 0) / 2;
              const inside = row.rate !== null && row.rate > 80;
              const towardsStart = inside !== rtl;
              return (
                <text
                  x={end + (towardsStart ? -8 : 8)}
                  y={y}
                  dominantBaseline="central"
                  textAnchor={towardsStart ? "end" : "start"}
                  fontSize={12}
                  fill={
                    inside
                      ? "var(--admin-card)"
                      : row.rate === null
                        ? "var(--admin-muted)"
                        : "var(--admin-ink)"
                  }
                  fontStyle={row.rate === null ? "italic" : undefined}
                >
                  {row.label}
                </text>
              );
            }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// ---- exams taken per week -----------------------------------------------------------

export function WeeklyChart({
  t,
  height,
  rows,
  period,
}: Common & { rows: OverviewStats["weekly"]; period: { from: string; to: string } }) {
  const rtl = rtlOf(t);
  // Weeks the period only partly covers say so ("14 Dec (2 days)"), so a short week isn't read as a drop.
  const data = rows.map((row) => ({ ...row, week: weekLabel(t, row.week_start, period) }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} barCategoryGap={6} margin={{ top: 18, left: 0, right: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--admin-line)" />
        <XAxis
          dataKey="week"
          reversed={rtl}
          tick={tick}
          axisLine={false}
          tickLine={false}
          minTickGap={8}
        />
        <YAxis
          allowDecimals={false}
          orientation={rtl ? "right" : "left"}
          width={36}
          tick={tick}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: number) => formatNumber(t.lang, value, 0)}
        />
        <Tooltip
          cursor={{ fill: "var(--admin-hover)" }}
          content={({ active, payload }: Payload<(typeof data)[number]>) => {
            const row = payload?.[0]?.payload;
            return row ? (
              <Tip active={active}>
                {t.charts.weekOf} {weekLabel(t, row.week_start, period, true)}
                <br />
                {t.charts.taken}: {formatNumber(t.lang, row.taken, 0)}
              </Tip>
            ) : null;
          }}
        />
        <Bar
          dataKey="taken"
          fill={BAR}
          radius={[4, 4, 0, 0]}
          maxBarSize={40}
          isAnimationActive={false}
        >
          <LabelList
            dataKey="taken"
            position="top"
            fill="var(--admin-ink)"
            fontSize={11}
            formatter={(value: number) => (value > 0 ? formatNumber(t.lang, value, 0) : "")}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
