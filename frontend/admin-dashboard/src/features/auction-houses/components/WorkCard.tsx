import { useRef } from "react";
import { daysUntil, useText } from "../kit/i18n";
import { CalendarDays, CheckSquare, Flag, Lock, Ticket, Users } from "../kit/icons";
import { Badge, Face } from "../kit/kit";
import { KindLine } from "../kit/lots";
import { RequestedMark } from "../employee/Versions";
import { HiddenValue, VersionMark } from "../kit/routines";
import type { Card } from "../model/types";
import { PRIORITY_NAMES, due } from "../model/work";

/** A card on the manager's board: the work, exactly what it costs, and who is on it. */
export function WorkCard({ card, onOpen }: { card: Card; onOpen: () => void }) {
  const { t, l, date, count } = useText();
  const title = useRef<HTMLButtonElement>(null);
  const when = card.deadline ? due(daysUntil(card.deadline), card.meaning) : null;
  const pressing = card.priority === "high" || card.priority === "urgent" ? card.priority : null;
  const { done, total } = card.checklist;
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
      {(pressing || card.blocked) && (
        <span className="card-flags">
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
      {card.points_hidden && <HiddenValue points />}
      {card.points !== null && (
        <span className="card-points">
          <b className="num">{card.points.toLocaleString("en-GB")}</b>
          <small>{t(card.points === 1 ? "point" : "points", "نقطة")}</small>
        </span>
      )}
      {card.open_tickets > 0 && (
        <Badge tone="warn" icon={<Ticket size={13} />}>
          {count(
            card.open_tickets,
            ["open ticket", "open tickets"],
            ["تذكرة مفتوحة", "تذكرتان مفتوحتان", "تذاكر مفتوحة", "تذكرة مفتوحة"],
          )}
        </Badge>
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
          {card.helpers > 0 && (
            <span className="card-helpers">
              <Users size={13} />
              {count(
                card.helpers,
                ["helper", "helpers"],
                ["مساعد واحد", "مساعدان", "مساعدين", "مساعدًا"],
              )}
            </span>
          )}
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
