// One Overview chart: a title saying what it shows, a Chart/Table switch with
// the same numbers in both, and an empty state. The chart itself comes from a
// lazy chunk; the fallback has the chart's exact height so nothing moves.
import { useId, useState, type ReactNode } from "react";
import { Card } from "@/components/admin/card";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";

export function ChartSkeleton({ height, label }: { height: number; label: string }) {
  return (
    <div className="asm-ov-chart-skeleton" style={{ height }} role="status" aria-label={label}>
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

export function ChartPanel({
  t,
  title,
  note,
  height,
  empty,
  emptyText,
  chart,
  table,
}: {
  t: OverviewStrings;
  title: string;
  note?: string;
  /** Fixed height for a drawn chart; bar lists grow with their rows. */
  height?: number;
  empty: boolean;
  emptyText: string;
  chart: ReactNode;
  table: ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const id = useId();
  return (
    <Card className="asm-ov-panel" aria-labelledby={`${id}-title`} role="region">
      <div className="asm-ov-panel-head">
        <div>
          <h2 id={`${id}-title`} className="asm-ov-panel-title">
            {title}
          </h2>
          {note && !empty ? <p className="asm-ov-panel-note">{note}</p> : null}
        </div>
        {empty ? null : (
          <div className="asm-ov-toggle" role="group" aria-label={`${t.charts.view}: ${title}`}>
            <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>
              {t.charts.chart}
            </button>
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
              {t.charts.table}
            </button>
          </div>
        )}
      </div>
      {empty ? (
        <p className="asm-ov-panel-empty">{emptyText}</p>
      ) : view === "chart" ? (
        // The drawing is hidden from screen readers; they get the same numbers
        // as a table. Recharts drawings are LTR, mirrored for Arabic by axis order.
        <>
          <div className="sr-only">{table}</div>
          <div className="asm-ov-chart" style={height ? { height } : undefined} aria-hidden="true">
            {chart}
          </div>
        </>
      ) : (
        <div className="asm-ov-table-wrap">{table}</div>
      )}
    </Card>
  );
}
