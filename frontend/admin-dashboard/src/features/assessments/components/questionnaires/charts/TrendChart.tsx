// Spec 024: one small line chart (recharts, one lazy chunk). The y axis is the
// test's whole scale, so a small move never looks like a large one. Laid out
// left to right and mirrored for Arabic by axis order. The numbers are also in
// the panel's table view.
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  FEW_ANSWERS,
  axisTicks,
  monthName,
  score,
  type Lang,
  type Period,
} from "../../../model/questionnaire-insights";

export type TrendLine = {
  key: string;
  name: string;
  /** null = the main line in ink; 0..2 = a team colour. */
  slot: number | null;
  points: { period: Period; value: number | null; count?: number }[];
};

const lineColour = (slot: number | null) =>
  slot === null ? "var(--q-main)" : `var(--q-series-${slot + 1})`;

type Row = { period: Period } & Record<string, number | string | null | undefined>;
type DotProps = { cx?: number; cy?: number; payload?: Row; value?: number | null };

export default function TrendChart({
  lang,
  months,
  lines,
  min,
  max,
  height,
  fewLabel,
  noValue,
}: {
  lang: Lang;
  months: Period[];
  lines: TrendLine[];
  min: number;
  max: number;
  height: number;
  fewLabel?: string;
  noValue: string;
}) {
  const rtl = lang === "ar";
  const rows: Row[] = months.map((period) => {
    const row: Row = { period };
    lines.forEach((line, index) => {
      const point = line.points.find((entry) => entry.period === period);
      row[`v${index}`] = point?.value ?? null;
      row[`n${index}`] = point?.count;
    });
    return row;
  });
  const few = (row: Row | undefined, index: number) => {
    const count = row?.[`n${index}`];
    return typeof count === "number" && count > 0 && count < FEW_ANSWERS;
  };
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart
        data={rows}
        margin={{ top: 8, right: rtl ? 0 : 12, left: rtl ? 12 : 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} stroke="var(--q-line)" />
        <XAxis
          dataKey="period"
          reversed={rtl}
          axisLine={false}
          tickLine={false}
          tick={{ fill: "var(--q-muted)", fontSize: 11 }}
          interval="preserveStartEnd"
          minTickGap={28}
          padding={{ left: 14, right: 14 }}
          tickFormatter={(period: string) => monthName(period, lang, "short")}
        />
        <YAxis
          type="number"
          domain={[min, max]}
          ticks={axisTicks(min, max)}
          orientation={rtl ? "right" : "left"}
          width={26}
          axisLine={false}
          tickLine={false}
          tick={{ fill: "var(--q-muted)", fontSize: 11 }}
        />
        <Tooltip
          cursor={{ stroke: "var(--q-muted)", strokeWidth: 1 }}
          isAnimationActive={false}
          wrapperStyle={{ zIndex: 20 }}
          content={({ active, payload }) => {
            const row = payload?.[0]?.payload as Row | undefined;
            if (!active || !row) return null;
            return (
              <div className="qz-tip" dir={rtl ? "rtl" : "ltr"}>
                <p>{monthName(row.period, lang)}</p>
                <ul>
                  {lines.map((line, index) => {
                    const value = row[`v${index}`];
                    return (
                      <li key={line.key}>
                        <i style={{ background: lineColour(line.slot) }} />
                        <b>{typeof value === "number" ? score(value) : noValue}</b>
                        <bdi>{line.name}</bdi>
                        {few(row, index) && fewLabel ? <small>{fewLabel}</small> : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          }}
        />
        {lines.map((line, index) => (
          <Line
            key={line.key}
            dataKey={`v${index}`}
            type="linear"
            stroke={lineColour(line.slot)}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            connectNulls
            isAnimationActive={false}
            activeDot={{ r: 5, stroke: "var(--q-card)", strokeWidth: 2 }}
            dot={({ cx, cy, payload, value }: DotProps) =>
              typeof value !== "number" || cx === undefined || cy === undefined ? (
                <g key={`${line.key}-${payload?.period}`} />
              ) : (
                // Hollow = fewer than 3 answers.
                <circle
                  key={`${line.key}-${payload?.period}`}
                  cx={cx}
                  cy={cy}
                  r={few(payload, index) ? 3.5 : 4}
                  fill={few(payload, index) ? "var(--q-card)" : lineColour(line.slot)}
                  stroke={few(payload, index) ? lineColour(line.slot) : "var(--q-card)"}
                  strokeWidth={2}
                />
              )
            }
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
