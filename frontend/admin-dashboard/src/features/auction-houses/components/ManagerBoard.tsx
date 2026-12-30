import { useId, useRef, useState, type DragEvent } from "react";
import { Link } from "@tanstack/react-router";
import { MEANING_LOOK } from "../employee/HouseBoard";
import { Art } from "../kit/art";
import { useText } from "../kit/i18n";
import { Flag, Undo2 } from "../kit/icons";
import { KindLine } from "../kit/lots";
import { SeeMore } from "../kit/SeeMore";
import { RequestedMark } from "../employee/Versions";
import { VersionMark } from "../kit/routines";
import type { Card, Column } from "../model/types";
import { PRIORITY_NAMES, columnOf, dropOn } from "../model/work";
import { phaseOf } from "../model/compare";
import { useLeft } from "./AuctionSection";
import { Clock, Envelopes } from "./auction-parts";
import { WorkCard } from "./WorkCard";

/** A house's columns as a manager sees them: auctions carry their clock and envelopes. Nobody drags from the
 *  dashboard, so a card that is dropped goes back and `onStay` says why. */
export function ManagerBoard({
  columns,
  counts,
  onColumn,
  cards,
  soonHours,
  onOpen,
  onStay,
  onEnded,
}: {
  columns: Column[];
  /** All the work of each column; `cards` may be only the first of it. */
  counts: Record<string, number>;
  cards: Card[];
  soonHours: number;
  onOpen: (card: Card) => void;
  onColumn: (column: Column) => void;
  onStay: (reason: string) => void;
  onEnded: (card: Card) => void;
}) {
  const { t, l, count } = useText();
  const id = useId();
  const [dragged, setDragged] = useState<Card | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const stop = () => {
    setDragged(null);
    setOver(null);
  };
  const drop = (event: DragEvent, column: Column) => {
    if (!dragged) return;
    event.preventDefault();
    const result = dropOn({ ...dragged, can_move: false }, column, columns);
    stop();
    if (result.kind === "refused") onStay(l(result.reason));
  };
  return (
    <div
      className="board"
      tabIndex={0}
      role="region"
      aria-label={t("Task board", "لوحة المهام")}
      onDragEnd={stop}
      onDragStart={(event) => {
        const from = (event.target as Element).closest?.("[data-card]")?.getAttribute("data-card");
        setDragged(cards.find((card) => card.id === from) ?? null);
      }}
    >
      {columns.map((column) => {
        const here = cards.filter((card) => columnOf(card, columns)?.id === column.id);
        // The server sends the first cards of a long column, and how many there are in all.
        const total = Math.max(counts[column.id] ?? 0, here.length);
        const { icon: Mark, art, empty } = MEANING_LOOK[column.meaning];
        const refused =
          dragged && over === column.id && columnOf(dragged, columns)?.id !== column.id;
        return (
          <div
            key={column.id}
            role="group"
            aria-labelledby={`${id}-${column.id}`}
            data-meaning={column.meaning}
            className={`column${here.length ? "" : " is-empty"}${refused ? " is-refused" : ""}`}
            onDragOver={(event) => {
              if (!dragged) return;
              event.preventDefault();
              if (over !== column.id) setOver(column.id);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(event) => drop(event, column)}
          >
            <h2 id={`${id}-${column.id}`}>
              <span className="column-icon">
                <Mark size={15} />
              </span>
              <span dir="auto">{l(column.name)}</span>
              <span className="num" aria-hidden="true">
                {total}
              </span>
              <span className="sr">
                {count(total, ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"])}
              </span>
            </h2>
            {here.length ? (
              here.map((card) =>
                card.meaning === "auction" ? (
                  <AuctionCard
                    key={card.id}
                    card={card}
                    soonHours={soonHours}
                    onOpen={() => onOpen(card)}
                    onEnded={() => onEnded(card)}
                  />
                ) : (
                  <WorkCard key={card.id} card={card} onOpen={() => onOpen(card)} />
                ),
              )
            ) : (
              <p className="column-empty">
                <Art name={art} size={108} />
                {l(empty)}
              </p>
            )}
            <SeeMore more={total - here.length} column={column} onOpen={() => onColumn(column)} />
          </div>
        );
      })}
    </div>
  );
}

export function AuctionCard({
  card,
  soonHours,
  onOpen,
  onEnded,
}: {
  card: Card;
  soonHours: number;
  onOpen: () => void;
  onEnded: () => void;
}) {
  const { t, l } = useText();
  const left = useLeft();
  const title = useRef<HTMLButtonElement>(null);
  const { auction } = card;
  // Hidden from someone who bid here, or still may, when the house keeps the number secret.
  const bids: number | null | undefined = auction?.bid_count;
  const open = auction && phaseOf(auction, Date.now()) === "open";
  const pressing = card.priority === "high" || card.priority === "urgent" ? card.priority : null;
  return (
    <article
      data-card={card.id}
      className="card is-bare"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", card.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => {
        // The panel returns focus to whatever had it, so give it the card's own button first.
        title.current?.focus({ preventScroll: true });
        onOpen();
      }}
    >
      {pressing && (
        <span className="card-flags">
          <span className="card-flag is-priority">
            <Flag size={12} />
            {l(PRIORITY_NAMES[pressing])}
          </span>
        </span>
      )}
      <button
        ref={title}
        type="button"
        className="card-title card-open"
        dir="auto"
        title={card.title}
      >
        {card.title}
      </button>
      <VersionMark routine={card.routine} />
      <RequestedMark requested={card.requested} />
      <KindLine lot={card.lot} />
      {!auction && card.came_back ? (
        <span className="card-back">
          <Undo2 size={15} />
          {t("Came back to you", "عادت إليك")}
        </span>
      ) : !auction && card.lot?.left ? (
        <Link
          to="/auction-houses/task/$taskId/bids"
          params={{ taskId: card.id }}
          className="card-wait"
          draggable={false}
          aria-label={t(
            `${left(card.lot)}. Decide about it: ${card.title}`,
            `${left(card.lot)}. اتخذ قرارًا بشأنه: ${card.title}`,
          )}
          onClick={(event) => event.stopPropagation()}
        >
          {left(card.lot)}
        </Link>
      ) : !auction && card.lot?.left === 0 ? (
        <span className="card-wait is-idle">{t("Everything given out", "وُزّعت بالكامل")}</span>
      ) : !auction ? (
        <span className="card-wait is-idle">{t("Not open for bids", "غير مطروحة للعروض")}</span>
      ) : open ? (
        <Clock to={Date.parse(auction.closes_at)} soonHours={soonHours} onEnd={onEnded} />
      ) : (
        <span className="card-wait">
          {bids === null
            ? t("Closed", "أُغلق")
            : bids
              ? t("Waiting for a choice", "بانتظار الاختيار")
              : t("Closed without a bid", "أُغلق دون عروض")}
        </span>
      )}
      {auction && (open || bids !== 0) && <Envelopes count={auction.bid_count} />}
    </article>
  );
}
