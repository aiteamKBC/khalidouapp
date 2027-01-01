import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Art, type ArtName } from "../kit/art";
import { houseFill } from "../kit/arms";
import { daysUntil, useText } from "../kit/i18n";
import {
  BadgeCheck,
  CalendarDays,
  CheckSquare,
  Flag,
  Gavel,
  Hammer,
  HeartHandshake,
  Lock,
  SearchCheck,
  Send,
  Ticket,
  type Icon,
} from "../kit/icons";
import { Crest, Face } from "../kit/kit";
import { SeeMore } from "../kit/SeeMore";
import { KindLine } from "../kit/lots";
import type { Card, Column, HouseBadge, Meaning, Name } from "../model/types";
import {
  MEANING_NAMES,
  PRIORITY_NAMES,
  columnOf,
  dropOn,
  due,
  sharedPart,
  type Drop,
} from "../model/work";
import { exact } from "../model/helper-shares";
import { RequestedMark, VersionMark } from "./Versions";
import "./employee.css";

/** What a column means gives it a colour (tokens.css), an icon and a drawing for when it is empty. */
export const MEANING_LOOK: Record<Meaning, { icon: Icon; art: ArtName; empty: Name }> = {
  auction: {
    icon: Gavel,
    art: "gavel",
    empty: { en: "No auction is open", ar: "لا يوجد مزاد مفتوح" },
  },
  held: {
    icon: Flag,
    art: "flag",
    empty: { en: "Everything has been started", ar: "بدأ العمل على كل شيء" },
  },
  working: {
    icon: Hammer,
    art: "anvil",
    empty: { en: "Nothing is being worked on now", ar: "لا عمل جارٍ هنا الآن" },
  },
  submitted: {
    icon: Send,
    art: "envelope",
    empty: { en: "Nothing has been handed in", ar: "لم يُسلَّم أي عمل" },
  },
  review: {
    icon: SearchCheck,
    art: "lens",
    empty: { en: "Nothing to check", ar: "لا شيء للمراجعة" },
  },
  done: {
    icon: BadgeCheck,
    art: "laurel",
    empty: { en: "The first finished task lands here", ar: "هنا تصل أول مهمة مكتملة" },
  },
};

/** One house's columns. Cards carry no crest or stripe here. Dragging follows `card.can_move` and what a
 *  column means; a refused drop explains itself through `onRefused`. */
export function HouseBoard({
  columns,
  counts,
  onColumn,
  cards,
  onOpen,
  onMove,
  onRefused,
}: {
  columns: Column[];
  /** All the work of each column; `cards` may be only the first of it. */
  counts: Record<string, number>;
  cards: Card[];
  onOpen: (card: Card) => void;
  onColumn: (column: Column) => void;
  onMove: (card: Card, column: Column) => void;
  onRefused: (reason: string) => void;
}): ReactNode {
  const { t, l, count } = useText();
  const id = useId();
  const [dragged, setDragged] = useState<Card | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const stop = () => {
    setDragged(null);
    setOver(null);
  };
  const verdict = (column: Column): Drop["kind"] | null =>
    dragged && over === column.id ? dropOn(dragged, column, columns).kind : null;
  const drop = (event: DragEvent, column: Column) => {
    if (!dragged) return;
    event.preventDefault();
    const card = cards.find((one) => one.id === dragged.id);
    stop();
    if (!card) return;
    const result = dropOn(card, column, columns);
    if (result.kind === "move") onMove(card, column);
    if (result.kind === "refused") onRefused(l(result.reason));
  };
  // data-lenis-prevent: the portal smooths page scrolling, which would otherwise swallow the wheel in here.
  return (
    <div
      className="board"
      tabIndex={0}
      role="region"
      aria-label={t("Task board", "لوحة المهام")}
      data-lenis-prevent=""
      onDragStart={(event) => {
        const from = (event.target as Element).closest?.("[data-card]")?.getAttribute("data-card");
        setDragged(cards.find((card) => card.id === from) ?? null);
      }}
      onDragEnd={stop}
    >
      {columns.map((column) => {
        const here = cards.filter((card) => columnOf(card, columns)?.id === column.id);
        // The server sends the first cards of a long column, and how many there are in all.
        const total = Math.max(counts[column.id] ?? 0, here.length);
        const { icon: Mark, art, empty } = MEANING_LOOK[column.meaning];
        const kind = verdict(column);
        return (
          <div
            key={column.id}
            role="group"
            aria-labelledby={`${id}-${column.id}`}
            data-meaning={column.meaning}
            className={`column${here.length ? "" : " is-empty"}${kind === "move" ? " is-over" : kind === "refused" ? " is-refused" : ""}`}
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
              here.map((card) => (
                <TaskCard key={card.id} card={card} onOpen={() => onOpen(card)} draggable />
              ))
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

/** A card anywhere. Give `house` only where houses are mixed: it adds the crest, the stripe and, because
 *  there is no column around it, where the work stands. */
export function TaskCard({
  card,
  house,
  onOpen,
  draggable,
}: {
  card: Card;
  house?: HouseBadge;
  onOpen: () => void;
  draggable?: boolean;
}): ReactNode {
  const { t, l, date, count } = useText();
  const title = useRef<HTMLButtonElement>(null);
  const when = card.deadline ? due(daysUntil(card.deadline), card.meaning) : null;
  const Mark = MEANING_LOOK[card.meaning].icon;
  const pressing = card.priority === "high" || card.priority === "urgent" ? card.priority : null;
  const { done, total } = card.checklist;
  // Their own part when the points are divided; managers see the whole and how many share it.
  const shared = sharedPart(card);
  const worth = shared?.points ?? card.points;
  const flags = (
    <>
      {pressing && (
        <span className="card-flag is-priority">
          <Flag size={12} />
          {l(PRIORITY_NAMES[pressing])}
        </span>
      )}
      {card.blocked && (
        <span className="card-flag is-blocked">
          <Lock size={12} />
          {t("Blocked", "متوقفة")}
        </span>
      )}
      {card.open_tickets > 0 && (
        <span className="card-flag is-tickets">
          <Ticket size={12} />
          {count(
            card.open_tickets,
            ["ticket", "tickets"],
            ["تذكرة واحدة", "تذكرتان", "تذاكر", "تذكرة"],
          )}
        </span>
      )}
    </>
  );
  return (
    <article
      data-card={card.id}
      className={`card${house ? "" : " is-bare"}${card.can_move ? " can-move" : ""}`}
      draggable={draggable}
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
      {house ? (
        <span className="card-cloth cloth" style={{ background: houseFill(house) }}>
          <Crest house={house} size={20} rim="#fff" label={l(house.name)} />
          {flags}
        </span>
      ) : (
        (pressing || card.blocked || card.open_tickets > 0) && (
          <span className="card-flags">{flags}</span>
        )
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
      {house && (
        <span className="card-stage" data-meaning={card.meaning}>
          <Mark size={13} />
          {l(MEANING_NAMES[card.meaning])}
        </span>
      )}
      <VersionMark routine={card.routine} />
      <RequestedMark requested={card.requested} />
      <KindLine lot={card.lot} />
      {worth !== null && (
        <span className="card-points">
          <b className="num">{exact(worth)}</b>
          <small>{t(worth === 1 ? "point" : "points", "نقطة")}</small>
          {shared && card.points !== null && (
            <small className="card-share">
              {shared.role === "helper" && <HeartHandshake size={13} />}
              {shared.role === "helper"
                ? t(
                    `You help, ${shared.percent}% of ${exact(card.points)}`,
                    `تساعد بنسبة ${shared.percent}% من ${exact(card.points)}`,
                  )
                : t(
                    `Your ${shared.percent}% of ${exact(card.points)}`,
                    `حصتك ${shared.percent}% من ${exact(card.points)}`,
                  )}
            </small>
          )}
          {!card.mine && card.helpers > 0 && (
            <small className="card-share">
              <HeartHandshake size={13} />
              {count(
                card.helpers,
                ["helper", "helpers"],
                ["مساعد واحد", "مساعدان", "مساعدين", "مساعدًا"],
              )}
            </small>
          )}
        </span>
      )}
      {total > 0 && (
        <span className="card-progress">
          <span className="bar" aria-hidden="true">
            <i style={{ width: `${(done / total) * 100}%` }} />
          </span>
          <span>
            <CheckSquare size={13} />
            <bdi className="num" aria-hidden="true">
              {done}/{total}
            </bdi>
            <span className="sr">
              {t(
                `${done} of ${total} checklist items done`,
                `اكتمل ${done} من ${total} في قائمة الخطوات`,
              )}
            </span>
          </span>
        </span>
      )}
      {card.holder && (
        <span className="card-people">
          <Face who={card.holder} size={28} />
          <span dir="auto">{card.holder.name}</span>
        </span>
      )}
      {card.deadline && (
        <span
          className={`card-date${when?.tone === "late" ? " is-late" : when?.tone === "soon" ? " is-soon" : ""}`}
          title={date(card.deadline)}
        >
          <CalendarDays size={13} />
          {when ? l(when.text) : date(card.deadline)} {card.deadline_time}
        </span>
      )}
    </article>
  );
}
