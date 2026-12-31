import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Mail, Ruler } from "../kit/icons";
import { Skeleton, TimeLine } from "../kit/kit";
import { KindLine, useUnits } from "../kit/lots";
import { phaseOf } from "../model/compare";
import type { CardLot, HouseCard, TaskDetail } from "../model/types";
import { useComparison, useRefreshAuction } from "../queries/tasks";
import { AuctionControls } from "./AuctionControls";
import { FailedWith } from "./AuctionLayout";
import { Clock, Envelopes, RoundRange } from "./auction-parts";

/** The live round of one task, at the top of its panel. */
export function AuctionSection({ task, house }: { task: TaskDetail; house: HouseCard }) {
  const { t, dateTime } = useText();
  const bids = useComparison(task.id);
  const refresh = useRefreshAuction();
  const ended = () => refresh(task.id);
  // The task already says when it closes and how many bids there are, so the clock never waits for the bids.
  const round =
    bids.data && (bids.data.auction.state === "open" || bids.data.auction.state === "closed")
      ? bids.data.auction
      : task.auction;
  if (!round) return null;
  const from = Date.parse(round.opens_at) - bids.offset,
    to = Date.parse(round.closes_at) - bids.offset;
  const open = phaseOf(round, Date.now() + bids.offset) === "open";
  const viewer = bids.data?.viewer ?? "reader";
  // Null when the house keeps the number from someone who bid here or still may.
  const known: number | null | undefined = !bids.data
    ? task.auction?.bid_count
    : viewer === "reader"
      ? bids.data.bids.filter((bid) => bid.state !== "withdrawn").length
      : bids.data.bid_count;
  const sent = known === undefined ? 0 : known;
  return (
    <section className="auction-now" aria-label={t("Auction", "المزاد")}>
      <h3>
        {open
          ? t("Open for bids", "مفتوحة للعروض")
          : sent === null
            ? t("Bidding has closed", "أُغلق التقديم")
            : sent
              ? viewer === "reader"
                ? t("Closed, waiting for your choice", "أُغلق المزاد وينتظر اختيارك")
                : t("Closed, waiting for a choice", "أُغلق المزاد وينتظر الاختيار")
              : t("Closed without a bid", "أُغلق المزاد دون عروض")}
      </h3>
      {open ? (
        <>
          <Clock
            to={Date.parse(round.closes_at)}
            offset={bids.offset}
            soonHours={bids.data?.auction.closing_soon_hours ?? house.closing_soon_hours}
            onEnd={ended}
          />
          <TimeLine from={from} to={to} fill="var(--art-gold)" />
        </>
      ) : (
        <p className="hint">
          {t(`Closed ${dateTime(round.closes_at)}`, `أُغلق في ${dateTime(round.closes_at)}`)}
        </p>
      )}
      <div className="auction-now-facts">
        <KindLine lot={task.lot} />
        <Envelopes count={sent} />
        {bids.data && <RoundRange data={bids.data} />}
      </div>
      {bids.data ? (
        <>
          {!open && sent === 0 && (
            <p>
              {t(
                "Give it more time, or cancel it and change the terms.",
                "امنحه وقتًا إضافيًا، أو ألغِه وغيّر الشروط.",
              )}
            </p>
          )}
          <AuctionControls data={bids.data} offset={bids.offset}>
            {(viewer === "bidder" || sent !== 0) && (
              <Link
                to="/auction-houses/task/$taskId/bids"
                params={{ taskId: task.id }}
                className="btn btn-solid"
              >
                <Mail size={16} />
                {viewer === "bidder"
                  ? t("See your bid", "اعرض عرضك")
                  : viewer === "may_bid"
                    ? t("Sealed bids", "العروض المغلقة")
                    : open
                      ? t("Open the bids", "افتح العروض")
                      : t("Compare and choose", "قارن واختر")}
              </Link>
            )}
          </AuctionControls>
        </>
      ) : bids.isPending ? (
        <Skeleton style={{ height: 42 }} />
      ) : (
        <FailedWith error={bids.error} onRetry={() => void bids.refetch()} />
      )}
    </section>
  );
}

/** "400 photos left", or how many parts. */
export function useLeft() {
  const { t, count } = useText();
  const units = useUnits();
  return (lot: CardLot) =>
    lot.kind === "bulk"
      ? t(`${units(lot.left ?? 0, lot.unit)} left`, `يتبقى ${units(lot.left ?? 0, lot.unit)}`)
      : t(
          `${count(lot.left ?? 0, ["part", "parts"], ["", "", "", ""])} left`,
          `يتبقى ${count(lot.left ?? 0, ["", ""], ["جزء واحد", "جزءان", "أجزاء", "جزءًا"])}`,
        );
}
/** What nobody took of a bulk or split task, with the way to decide about it. */
export function RestSection({ task }: { task: TaskDetail }) {
  const { t } = useText();
  const left = useLeft();
  if (!task.lot) return null;
  return (
    <section className="auction-now" aria-label={t("What is left", "المتبقي")}>
      <h3>{left(task.lot)}</h3>
      <div className="auction-now-facts">
        <KindLine lot={{ ...task.lot, from: null }} />
      </div>
      <p className="hint">
        {t(
          "Put it back in auction, give it to someone, or close it.",
          "أعده إلى المزاد، أو أسنده إلى شخص، أو أغلقه.",
        )}
      </p>
      <div className="row mid">
        <Link
          to="/auction-houses/task/$taskId/bids"
          params={{ taskId: task.id }}
          className="btn btn-solid"
        >
          <Ruler size={16} />
          {t("What is left", "المتبقي")}
        </Link>
      </div>
    </section>
  );
}
