// Headline numbers. One band split by hairlines; each tile opens the list it
// counts (contracts.md section 3). Change vs the previous period is written in
// words with a sign and an arrow, never colour alone.
import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  CircleCheckBig,
  ClipboardList,
  Gauge,
  Minus,
  PenLine,
  UserRoundSearch,
  type LucideIcon,
} from "lucide-react";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  barShare,
  changeText,
  changeTone,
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
  icon: LucideIcon;
  /** Thin bar: share 0 to 1, optional pass-mark marker 0 to 1. */
  meter?: { share: number; mark?: number | null; markLabel?: string };
};

const ICONS: Record<TileKey, LucideIcon> = {
  exams_taken: ClipboardList,
  pass_rate: CircleCheckBig,
  average_score: Gauge,
  waiting_marking: PenLine,
  candidates_in_progress: UserRoundSearch,
};

function ChangeLine({
  change,
  tileKey,
}: {
  change: NonNullable<Tile["change"]>;
  tileKey: TileKey;
}) {
  const Icon =
    change.direction === "up" ? ArrowUp : change.direction === "down" ? ArrowDown : Minus;
  return (
    <span
      className="asm-ov-change"
      data-direction={change.direction}
      data-tone={changeTone(tileKey, change.direction)}
    >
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
  const fewResults = smallSampleNote(t, taken);
  const passMark = stats.distribution_pass_mark ?? null;
  const list: Tile[] = [
    {
      key: "exams_taken",
      label: t.tiles.examsTaken,
      value: taken === null ? null : formatNumber(t.lang, taken, 0),
      change: compare("count", tiles.exams_taken),
      linked: true,
      icon: ICONS.exams_taken,
    },
    {
      key: "pass_rate",
      label: t.tiles.passRate,
      value: tiles.pass_rate.value === null ? null : formatPercent(t.lang, tiles.pass_rate.value),
      change: compare("rate", tiles.pass_rate),
      note: fewResults,
      linked: true,
      icon: ICONS.pass_rate,
      meter:
        tiles.pass_rate.value === null
          ? undefined
          : { share: barShare(tiles.pass_rate.value, 100) },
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
      icon: ICONS.average_score,
      meter:
        tiles.average_score.value === null
          ? undefined
          : {
              share: barShare(tiles.average_score.value, 10),
              // A marker only when every test in the period shares one pass mark.
              mark: passMark === null ? null : barShare(passMark, 10),
              markLabel:
                passMark === null ? undefined : t.tiles.passMarkAt(formatNumber(t.lang, passMark)),
            },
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
      icon: ICONS.waiting_marking,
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
      icon: ICONS.candidates_in_progress,
    });

  return (
    <ul className="asm-ov-tiles" data-count={list.length}>
      {list.map((tile) => {
        const body = (
          <>
            <span className="asm-ov-tile-label">
              <tile.icon aria-hidden="true" className="asm-ov-tile-icon" />
              {tile.label}
            </span>
            {tile.value === null ? (
              <span className="asm-ov-tile-none">{t.tiles.noResults}</span>
            ) : (
              <span className="asm-ov-tile-value">
                {tile.value}
                {tile.unit ? <span className="asm-ov-tile-unit"> {tile.unit}</span> : null}
              </span>
            )}
            {tile.meter && tile.value !== null ? (
              // Decorative: the number above says the same.
              <span className="asm-ov-meter" aria-hidden="true">
                <span style={{ inlineSize: `${tile.meter.share * 100}%` }} />
                {tile.meter.mark !== null && tile.meter.mark !== undefined ? (
                  <i
                    style={{ insetInlineStart: `${tile.meter.mark * 100}%` }}
                    title={tile.meter.markLabel}
                  />
                ) : null}
              </span>
            ) : null}
            {tile.pointInTime ? (
              <span className="asm-ov-change" data-direction="none">
                {t.tiles.rightNow}
              </span>
            ) : tile.change && tile.value !== null ? (
              <ChangeLine change={tile.change} tileKey={tile.key} />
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
