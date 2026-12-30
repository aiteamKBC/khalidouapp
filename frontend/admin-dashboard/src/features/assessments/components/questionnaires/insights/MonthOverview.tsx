// Spec 024 phase 3: the month at a glance. Biggest changes across every company
// questionnaire, and participation as counts.
import { Fragment } from "react";
import { Button } from "@/components/admin/button";
import { ChartPanel } from "../../admin/overview/ChartPanel";
import type { InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import {
  COMPANY,
  FEW_ANSWERS,
  monthName,
  participationTable,
  signed,
  type CompanyInsights,
  type InsightDimension,
  type Mover,
} from "../../../model/questionnaire-insights";
import { overviewStrings } from "../../../model/overview";
import { ChangeMark, FigureTable } from "../charts/marks";
import { groupNameOf } from "./TestFigures";

export function MoversPanel({
  t,
  data,
  onOpen,
  onFollow,
}: {
  t: InsightsStrings;
  data: CompanyInsights;
  onOpen: (dimension: InsightDimension, group: string) => void;
  onFollow: (dimension: InsightDimension, group: string) => void;
}) {
  const title = data.compare ? t.movers.title(monthName(data.compare, t.lang)) : t.movers.rises;
  const list = (items: Mover[]) =>
    items.flatMap((mover) => {
      const dimension = data.dimensions.find((entry) => entry.key === mover.key);
      return dimension ? [{ mover, dimension }] : [];
    });
  const rises = list(data.movers.rises);
  const falls = list(data.movers.falls);
  const side = (heading: string, items: ReturnType<typeof list>) => (
    <div>
      <h3>{heading}</h3>
      {items.length === 0 ? (
        <p className="qz-note">{t.movers.none}</p>
      ) : (
        <ul>
          {items.map(({ mover, dimension }, index) => {
            // The server lists enough answers first; the small ones follow under a label.
            const firstSmall =
              mover.count < FEW_ANSWERS &&
              (index === 0 || items[index - 1].mover.count >= FEW_ANSWERS);
            const team = groupNameOf(t, data, mover.team_key);
            return (
              <Fragment key={`${mover.team_key}|${mover.key}`}>
                {firstSmall ? <li className="qz-note qz-movers-small">{t.movers.small}</li> : null}
                <li>
                  <ChangeMark value={mover.change} text={signed(mover.change)} />
                  <span>
                    <button
                      type="button"
                      className="qz-link"
                      aria-label={t.movers.open(`${dimension.name}, ${team}`)}
                      onClick={() => onOpen(dimension, mover.team_key)}
                    >
                      <bdi>{dimension.name}</bdi>
                    </button>
                    <span className="qz-muted" style={{ display: "block", fontSize: 12 }}>
                      <bdi>{team}</bdi>
                      {`${t.lang === "ar" ? "،" : ","} ${t.answers(mover.count)}`}
                      {mover.count < FEW_ANSWERS ? `. ${t.few}` : ""}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t.movers.followLabel(dimension.name, team)}
                    onClick={() => onFollow(dimension, mover.team_key)}
                  >
                    {t.movers.follow}
                  </Button>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
  // A list of figures in words already: it needs no separate table view.
  return (
    <section className="qz-card" aria-label={title}>
      <div className="qz-head">
        <div>
          <h2>{title}</h2>
          <p className="qz-note">{data.compare ? t.movers.note : t.movers.empty}</p>
        </div>
      </div>
      {data.compare ? (
        <div className="qz-movers">
          {side(t.movers.rises, rises)}
          {side(t.movers.falls, falls)}
        </div>
      ) : null}
    </section>
  );
}

const SHOWN_MONTHS = 6;

export function ParticipationPanel({ t, data }: { t: InsightsStrings; data: CompanyInsights }) {
  const table = participationTable(data);
  const months = table.periods.slice(-SHOWN_MONTHS);
  const first = table.periods.length - months.length;
  const last = table.periods.length - 1;
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={t.participation.title}
      note={t.participation.note}
      empty={table.rows.length === 0}
      emptyText={t.participation.empty}
      chart={
        <div className="qz-rows">
          {table.rows.map((row) => {
            const now = row.cells[last];
            const share = now && now.assigned > 0 ? now.submitted / now.assigned : null;
            return (
              <div key={row.key} className="qz-row">
                <span
                  className="qz-row-name"
                  style={row.key === COMPANY ? { fontWeight: 650 } : {}}
                >
                  <bdi>{row.name}</bdi>
                </span>
                <span
                  style={{
                    display: "block",
                    height: 8,
                    borderRadius: 4,
                    background: "var(--q-heat-1)",
                  }}
                >
                  <span
                    style={{
                      display: "block",
                      height: 8,
                      borderRadius: 4,
                      inlineSize: `${(share ?? 0) * 100}%`,
                      background: "var(--q-series-1)",
                    }}
                  />
                </span>
                <span className="qz-row-end">
                  {now && now.assigned > 0
                    ? t.participation.of(now.submitted, now.assigned)
                    : t.participation.none}
                </span>
              </div>
            );
          })}
        </div>
      }
      table={
        <FigureTable
          caption={t.participation.title}
          head={[t.participation.team, ...months.map((month) => monthName(month, t.lang))]}
          rows={table.rows.map((row) => ({
            key: row.key,
            cells: [
              row.name,
              ...row.cells
                .slice(first)
                .map((cell) =>
                  cell && cell.assigned > 0
                    ? t.participation.of(cell.submitted, cell.assigned)
                    : t.participation.none,
                ),
            ],
          }))}
        />
      }
    />
  );
}
