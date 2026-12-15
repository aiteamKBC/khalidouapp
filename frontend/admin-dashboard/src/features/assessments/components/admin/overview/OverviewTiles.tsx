// Headline numbers. One band split by hairlines; each tile opens the list it
// counts (contracts.md section 3). Change vs the previous period is written in
// words with a sign and an arrow, never colour alone.
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  changeText,
  daysBetween,
  formatNumber,
  formatPercent,
  smallSampleNote,
  tileLink,
  type ChangeKind,
  type OverviewFilters,
  type OverviewStats,
  type TileKey,
} from "../../../model/overview";

type Tile = {
  key: TileKey;
  label: string;
  value: string | null;
  unit?: string;
  change?: ReturnType<typeof changeText>;
  pointInTime?: boolean;
  note?: string | null;
  linked: boolean;
};

function ChangeLine({ change }: { change: NonNullable<Tile["change"]> }) {
  const Icon =
    change.direction === "up" ? ArrowUp : change.direction === "down" ? ArrowDown : Minus;
  return (
    <span className="asm-ov-change" data-direction={change.direction}>
      {change.direction === "none" ? null : (
        <Icon aria-hidden="true" className="asm-ov-change-icon" />
      )}
      <span>{change.text}</span>
    </span>
  );
}

export function OverviewTiles({
  t,
  stats,
  filters,
  canOpenMarking,
}: {
  t: OverviewStrings;
  stats: OverviewStats;
  filters: OverviewFilters;
  canOpenMarking: boolean;
}) {
  // The period the server counted (the URL's dates, or its default period).
  const period = { from: stats.period.date_from, to: stats.period.date_to };
  const days = daysBetween(period.from, period.to);
  const { tiles } = stats;
  const compare = (kind: ChangeKind, tile: OverviewStats["tiles"]["exams_taken"]) =>
    changeText(t, kind, tile.value, tile.previous, days);
  const taken = tiles.exams_taken.value;
  const fewResults = smallSampleNote(t, taken, stats.min_team_results);
  const list: Tile[] = [
    {
      key: "exams_taken",
      label: t.tiles.examsTaken,
      value: taken === null ? null : formatNumber(t.lang, taken, 0),
      change: compare("count", tiles.exams_taken),
      linked: true,
    },
    {
      key: "pass_rate",
      label: t.tiles.passRate,
      value: tiles.pass_rate.value === null ? null : formatPercent(t.lang, tiles.pass_rate.value),
      change: compare("rate", tiles.pass_rate),
      note: fewResults,
      linked: true,
    },
    {
      key: "average_score",
      label: t.tiles.averageScore,
      value:
        tiles.average_score.value === null ? null : formatNumber(t.lang, tiles.average_score.value),
      unit: t.tiles.outOfTen,
      change: compare("score", tiles.average_score),
      note: fewResults,
      linked: true,
    },
    {
      key: "waiting_marking",
      label: t.tiles.waitingMarking,
      value:
        tiles.waiting_marking.value === null
          ? null
          : formatNumber(t.lang, tiles.waiting_marking.value, 0),
      pointInTime: true,
      linked: canOpenMarking,
    },
  ];
  const candidates = tiles.candidates_in_progress?.value;
  if (candidates !== null && candidates !== undefined)
    list.push({
      key: "candidates_in_progress",
      label: t.tiles.candidatesInProgress,
      value: formatNumber(t.lang, candidates, 0),
      pointInTime: true,
      linked: true,
    });

  return (
    <ul className="asm-ov-tiles" data-count={list.length}>
      {list.map((tile) => {
        const body = (
          <>
            <span className="asm-ov-tile-label">{tile.label}</span>
            {tile.value === null ? (
              <span className="asm-ov-tile-none">{t.tiles.noResults}</span>
            ) : (
              <span className="asm-ov-tile-value">
                {tile.value}
                {tile.unit ? <span className="asm-ov-tile-unit"> {tile.unit}</span> : null}
              </span>
            )}
            {tile.pointInTime ? (
              <span className="asm-ov-change" data-direction="none">
                {t.tiles.rightNow}
              </span>
            ) : tile.change && tile.value !== null ? (
              <ChangeLine change={tile.change} />
            ) : null}
            {tile.note && tile.value !== null ? (
              <span className="asm-ov-tile-note">{tile.note}</span>
            ) : null}
          </>
        );
        const link = tileLink(tile.key, filters, period);
        return (
          <li key={tile.key}>
            {tile.linked ? (
              <Link
                to={link.to}
                search={link.search}
                className="asm-ov-tile"
                title={t.tiles.openList(tile.label)}
              >
                {body}
              </Link>
            ) : (
              <div className="asm-ov-tile">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
