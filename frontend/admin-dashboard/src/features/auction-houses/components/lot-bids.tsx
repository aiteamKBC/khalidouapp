import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { BadgeCheck, Check, TriangleAlert } from "../kit/icons";
import { Badge, Face } from "../kit/kit";
import { Panel, Panels, Proposed, Roll, figure, useUnits } from "../kit/lots";
import { shareOut } from "../model/award";
import { choiceOf } from "../model/compare";
import type { Comparison, ManagedBid, ManagedLot, Person } from "../model/types";
import { BidLinks, Proposal } from "./bid-parts";
import { BannedBadge } from "./BannedBadge";

export type LotData = Comparison & { lot: ManagedLot };

/** Open tasks and the house limit, under a bidder's name. A house may keep the number to itself. */
export function OpenWork({ bid, limit }: { bid: ManagedBid; limit: number | null }) {
  const { t, count } = useText();
  if (bid.open_tasks === null)
    return bid.at_limit ? (
      <small className="ink-warn">
        {t("At the house limit of open tasks", "بلغ عدد المهام المفتوحة حد الدار")}
      </small>
    ) : null;
  return (
    <small className={bid.at_limit ? "ink-warn" : ""}>
      {bid.open_tasks === 0
        ? t("No open tasks", "لا مهام مفتوحة")
        : count(
            bid.open_tasks,
            ["open task", "open tasks"],
            ["مهمة مفتوحة واحدة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"],
          )}
      {bid.at_limit && limit !== null && t(`, house limit is ${limit}`, `، وحد الدار ${limit}`)}
    </small>
  );
}

/** Name, record, date, words and files: everything about a bid but its price. */
export function OfferWho({
  bid,
  data,
  dated,
}: {
  bid: ManagedBid;
  data: LotData;
  dated?: boolean;
}) {
  return (
    <div className="offers-who">
      <strong dir="auto">{bid.person.name}</strong>
      {data.viewer === "reader" && bid.banned && <BannedBadge />}
      {data.viewer === "reader" && <OpenWork bid={bid} limit={data.rules.max_open_tasks} />}
      {dated && <Proposed asked={data.task.deadline} wish={bid.proposed_deadline} />}
      {bid.deadline_reason && <q dir="auto">{bid.deadline_reason}</q>}
      {bid.proposal && <Proposal text={bid.proposal} />}
      {(bid.link || bid.files.length > 0) && (
        <BidLinks bid={bid} taskId={data.task.id} house={data.house} />
      )}
    </div>
  );
}

/** How many, at how many points each, and what that comes to. */
export function Priced({ bid, units, lot }: { bid: ManagedBid; units: number; lot: ManagedLot }) {
  const { t, l } = useText();
  return (
    <dl>
      <div>
        <dt>{lot.unit ? l(lot.unit) : t("units", "وحدة")}</dt>
        <dd className="num">{figure(bid.units ?? 0)}</dd>
      </div>
      <div>
        <dt>{t("each", "للوحدة")}</dt>
        <dd className="num">{(bid.unit_points ?? 0).toFixed(2)}</dd>
      </div>
      <div>
        <dt>{t("total", "الإجمالي")}</dt>
        <dd className="num">{figure(units)}</dd>
      </div>
    </dl>
  );
}

export const Stuck = ({ children }: { children: ReactNode }) => (
  <p className="limit-note">
    <TriangleAlert size={16} />
    <span>{children}</span>
  </p>
);

/** The bids to read: a bidder's own, and everyone's once the round is over. */
export function LotBids({ bids, data }: { bids: ManagedBid[]; data: LotData }) {
  const { t, points } = useText();
  const units = useUnits();
  const { lot } = data;
  const ended = data.auction.state === "awarded";
  const titles = Object.fromEntries(lot.parts.map((part) => [part.id, part.title]));
  return (
    <ul className="offers-list is-record">
      {bids.map((bid) => (
        <li key={bid.id}>
          <Face who={bid.person} size={44} />
          <OfferWho bid={bid} data={data} dated={bid.parts === null} />
          {lot.kind === "bulk" ? (
            <Priced bid={bid} units={bid.points} lot={lot} />
          ) : (
            <ul className="offer-lines">
              {bid.parts === null ? (
                <li>
                  <span>{t("The whole task", "المهمة كاملة")}</span>
                  <b className="num">{figure(bid.points)}</b>
                </li>
              ) : (
                bid.parts.map((part) => (
                  <li key={part.part_id} className={part.won ? "is-won" : ""}>
                    <span dir="auto">
                      {titles[part.part_id]}
                      {part.won && <Check size={14} aria-label={t("Won", "فاز به")} />}
                    </span>
                    <b className="num">{figure(part.points)}</b>
                    <Proposed
                      asked={lot.parts.find((one) => one.id === part.part_id)?.deadline ?? null}
                      wish={part.proposed_deadline}
                    />
                  </li>
                ))
              )}
            </ul>
          )}
          <div className="offers-do">
            {bid.state === "won" ? (
              <Badge tone="good" icon={<BadgeCheck size={14} />}>
                {bid.won_units !== null
                  ? t(
                      `Won ${units(bid.won_units, lot.unit)}`,
                      `فاز بـ ${units(bid.won_units, lot.unit)}`,
                    )
                  : t("Won", "فائز")}
                {bid.won_points !== null &&
                  t(`, ${points(bid.won_points)}`, `، ${points(bid.won_points)}`)}
              </Badge>
            ) : ended ? (
              <span className="hint">{t("Not chosen", "لم يُختر")}</span>
            ) : data.viewer === "reader" && choiceOf(bid, data.rules).refused === "banned" ? (
              <Stuck>{t("Set aside until the ban is lifted", "وُضع جانبًا حتى رفع الحظر")}</Stuck>
            ) : (
              data.viewer === "reader" &&
              choiceOf(bid, data.rules).refused === "left" && (
                <Stuck>{t("No longer takes part in this house", "لم يعد ضمن هذه الدار")}</Stuck>
              )
            )}
            {bid.choice_reason && (
              <p dir="auto">
                <b>{t("Why this bid: ", "سبب اختيار العرض: ")}</b>
                {bid.choice_reason}
              </p>
            )}
            {bid.over_limit_reason && (
              <p dir="auto">
                <b>{t("Why over the limit: ", "سبب تجاوز الحد: ")}</b>
                {bid.over_limit_reason}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Who has what: the roll cut among its people, or the panels in their colours. `lots`: where the rest will be cut.
 *  `pick` chooses which open part is being decided. */
export function LotStage({
  data,
  lots,
  whole,
  pick,
}: {
  data: LotData;
  lots?: number[];
  whole?: Person | undefined;
  pick?: { on: string; choose: (id: string) => void } | undefined;
}) {
  const { t } = useText();
  const units = useUnits();
  const { lot } = data;
  if (lot.kind === "bulk") {
    const { cuts, inAuction, closed } = shareOut(lot);
    const again = inAuction.reduce((sum, one) => sum + one, 0);
    const facts = [
      again > 0 &&
        t(
          `${units(again, lot.unit)} in auction again`,
          `${units(again, lot.unit)} في المزاد من جديد`,
        ),
      closed > 0 &&
        t(
          `${units(closed, lot.unit)} closed as not needed`,
          `${units(closed, lot.unit)} أُغلقت لعدم الحاجة`,
        ),
    ].filter(Boolean);
    const bare = [...inAuction, ...(lots ?? (lot.left > 0 ? [lot.left] : []))];
    return (
      <div className="roll-stage raised">
        <Roll
          total={(lot.units ?? 0) - closed}
          unit={lot.unit}
          cuts={cuts}
          lots={lots || again ? bare : undefined}
        />
        {facts.length > 0 && <p className="hint stage-facts">{facts.join(t(", ", "، "))}</p>}
      </div>
    );
  }
  return (
    <Panels sewn={Boolean(whole)}>
      {lot.parts.map((part) => {
        const piece = lot.pieces.filter((one) => one.part_id === part.id).at(-1);
        const open = part.decided === null && lot.left > 0;
        return (
          <Panel
            key={part.id}
            part={part}
            who={whole ?? piece?.person}
            points={whole ? undefined : piece?.points}
            pick={
              open && pick && lot.left > 1
                ? { on: pick.on === part.id, toggle: () => pick.choose(part.id) }
                : undefined
            }
          >
            {!whole && !piece?.person && (
              <p className="part-none">
                {part.decided === "auction"
                  ? t("In auction again", "في المزاد من جديد")
                  : part.decided === "dropped"
                    ? t("Closed as not needed", "أُغلق لعدم الحاجة")
                    : t("Nobody has it yet", "لم يأخذه أحد بعد")}
              </p>
            )}
          </Panel>
        );
      })}
    </Panels>
  );
}
