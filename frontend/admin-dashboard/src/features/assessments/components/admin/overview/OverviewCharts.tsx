// Spec 019 Overview column charts, loaded lazily as one chunk (ChartsSection):
// the score spread and exams per week. The SVG is laid out left to right and
// mirrored for Arabic by axis order. Every number is also in the Table view.
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ReactNode } from "react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  bandLabel,
  bandTone,
  formatNumber,
  passMarkBand,
  weekLabel,
  type OverviewStats,
} from "../../../model/overview";

type Common = { t: OverviewStrings; height: number };

const rtlOf = (t: OverviewStrings) => t.lang === "ar";
const tick = { fill: "var(--admin-muted)", fontSize: 12 };
const BAR = "var(--admin-plum)";
const PASS = "var(--admin-green)";
const NEUTRAL = "var(--admin-muted)";
const MARK = "var(--admin-pink)";

function Tip({ active, children }: { active?: boolean; children: ReactNode }) {
  if (!active) return null;
  return <div className="asm-ov-tip">{children}</div>;
}

type Payload<T> = { active?: boolean; payload?: { payload?: T }[] };

// ---- score distribution -----------------------------------------------------------

/**
 * Bands at or above the shared pass mark are green, the rest plum-grey, with a
 * dashed, labelled pass-mark line. Without a shared pass mark: neutral bars only.
 */
export function DistributionChart({
  t,
  height,
  rows,
  passMark,
}: Common & { rows: OverviewStats["distribution"]; passMark: number | null }) {
  const rtl = rtlOf(t);
  const data = rows.map((row) => ({
    ...row,
    band: bandLabel(t.lang, row),
    tone: bandTone(row, passMark),
  }));
  const mark = passMarkBand(rows, passMark);
  // In Arabic the axis runs right to left, so "start" of a band is its right edge.
  const position =
    mark && rtl && mark.position !== "middle"
      ? mark.position === "start"
        ? "end"
        : "start"
      : mark?.position;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} barCategoryGap={4} margin={{ top: 22, left: 0, right: 0 }}>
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
                {passMark !== null ? (
                  <>
                    <br />
                    {row.tone === "pass" ? t.charts.atOrAbove : t.charts.below}
                  </>
                ) : null}
              </Tip>
            ) : null;
          }}
        />
        <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
          {data.map((row) => (
            <Cell key={row.from} fill={row.tone === "pass" ? PASS : NEUTRAL} />
          ))}
          <LabelList
            dataKey="count"
            position="top"
            fill="var(--admin-ink)"
            fontSize={11}
            formatter={(value: number) => (value > 0 ? formatNumber(t.lang, value, 0) : "")}
          />
        </Bar>
        {mark && passMark !== null ? (
          <ReferenceLine
            x={data[mark.index].band}
            position={position}
            stroke={MARK}
            strokeWidth={2}
            strokeDasharray="5 4"
            ifOverflow="extendDomain"
            label={{
              value: t.tiles.passMarkAt(formatNumber(t.lang, passMark)),
              position: "top",
              fill: "var(--admin-ink)",
              fontSize: 11,
            }}
          />
        ) : null}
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
