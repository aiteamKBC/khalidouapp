// Spec 024 phase 4: a titled block with a Chart/Table switch. The Overview's
// ChartPanel is styled for the admin area only; this one also lives in the portal.
import { useId, useState, type ReactNode } from "react";
import type { OwnStrings } from "../../../i18n/questionnaires-own-en";

export function FigurePanel({
  t,
  title,
  note,
  actions,
  chart,
  table,
}: {
  t: OwnStrings;
  title: string;
  note?: string;
  actions?: ReactNode;
  chart: ReactNode;
  /** The same numbers as a table; without it the block is text only. */
  table?: ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const id = useId();
  return (
    <section className="qz-card" aria-labelledby={id}>
      <div className="qz-head">
        <div>
          <h2 id={id}>{title}</h2>
          {note ? <p className="qz-note">{note}</p> : null}
        </div>
        {actions || table ? (
          <div className="qz-head-actions">
            {actions}
            {table ? (
              <div className="qz-toggle" role="group" aria-label={t.view(title)}>
                {(["chart", "table"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={view === key}
                    onClick={() => setView(key)}
                  >
                    {t[key]}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {table && view === "table" ? (
        table
      ) : table ? (
        // Screen readers get the numbers as a table; the drawing is hidden from them.
        <>
          <div className="sr-only">{table}</div>
          <div aria-hidden="true">{chart}</div>
        </>
      ) : (
        chart
      )}
    </section>
  );
}
