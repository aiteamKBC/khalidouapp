import { Envelope, Envelopes, PointsRange } from "../kit/auction";
import { houseFill } from "../kit/arms";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  Ban,
  CalendarDays,
  CircleCheckBig,
  Flag,
  Hourglass,
  Trophy,
  type Icon,
} from "../kit/icons";
import { Badge, Button, Countdown, Crest, Skeleton, TimeLine, type Tone } from "../kit/kit";
import { KindLine, figure } from "../kit/lots";
import { STANDING_NAMES, standing, type Standing } from "../model/auctions";
import type { AuctionLot } from "../model/types";
import { PRIORITY_NAMES } from "../model/work";
import { VersionMark } from "./Versions";

/** One open auction as a small banner with its own clock. Houses are mixed here, so it carries the cloth and crest. */
export function LotCard({
  lot,
  now,
  skew,
  banned,
  onOpen,
  onZero,
}: {
  lot: AuctionLot;
  now: number;
  skew: number;
  banned: boolean | null;
  onOpen: () => void;
  onZero: () => void;
}) {
  const { t, l, date, points } = useText();
  const mine = standing(lot, now, banned);
  const bid = mine === "sealed" || mine === "waiting" ? lot.my_bid : null;
  const pressing = lot.priority === "high" || lot.priority === "urgent" ? lot.priority : null;
  const { least_units: least, most_units: most } = lot;
  const share =
    least !== null && most !== null && least !== most
      ? t(
          `${figure(least)} to ${figure(most)} per person`,
          `من ${figure(least)} إلى ${figure(most)} للشخص`,
        )
      : most !== null
        ? t(
            `${least === most ? "" : "up to "}${figure(most)} per person`,
            `${least === most ? "" : "حتى "}${figure(most)} للشخص`,
          )
        : least !== null
          ? t(`${figure(least)} or more per person`, `${figure(least)} على الأقل للشخص`)
          : null;
  // Drawn on this computer's clock, corrected to the server's.
  const from = Date.parse(lot.opens_at) - skew,
    to = Date.parse(lot.closes_at) - skew;
  return (
    <article className="lot" data-lot={lot.task_id} onClick={onOpen}>
      <span className="lot-cloth cloth" style={{ background: houseFill(lot.house) }}>
        <Crest house={lot.house} size={26} rim="#fff" />
        <span className="lot-name" dir="auto" title={l(lot.house.name)}>
          {l(lot.house.name)}
        </span>
        {pressing && (
          <span className="card-flag">
            <Flag size={12} />
            {l(PRIORITY_NAMES[pressing])}
          </span>
        )}
      </span>
      <Countdown
        to={Date.parse(lot.closes_at)}
        skew={skew}
        soonHours={lot.closing_soon_hours}
        onZero={onZero}
        plate
      />
      <h2 dir="auto" title={lot.title}>
        {lot.title}
      </h2>
      <VersionMark routine={lot.routine} />
      {lot.kind !== "single" && (
        <p className="lot-kind">
          <KindLine
            lot={{
              kind: lot.kind,
              units: lot.units,
              unit: lot.unit,
              parts: lot.part_count,
              from: null,
            }}
          />
          {share && <small>{share}</small>}
        </p>
      )}
      <PointsRange min={lot.min_points} max={lot.max_points} each={lot.kind === "bulk"} />
      <p className="lot-due">
        {lot.deadline ? (
          <>
            <CalendarDays size={15} />
            {t("Due ", "التسليم ")}
            {date(lot.deadline)} {lot.deadline_time}
            {lot.negotiable && t(", negotiable", "، قابل للتفاوض")}
          </>
        ) : (
          t("No deadline", "دون موعد تسليم")
        )}
      </p>
      {lot.bidder_count !== null ? (
        <Envelopes count={lot.bidder_count} mine={Boolean(bid)} />
      ) : (
        bid && (
          <span className="envelopes">
            <Envelope mine />
            {t("Your bid is sealed", "عرضك مغلق")}
          </span>
        )
      )}
      <Button
        kind={mine === "bid" ? "solid" : "plain"}
        className="btn-wide lot-open"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        {mine === "bid"
          ? t("Prepare a bid", "تجهيز العرض")
          : bid
            ? t(`View your bid of ${points(bid.points)}`, `عرضك: ${points(bid.points)}`)
            : mine === "closed" || mine === "banned"
              ? t("See the task", "تفاصيل المهمة")
              : t("You withdrew. See the task", "سحبت عرضك. تفاصيل المهمة")}
        <span className="sr">{t(`: ${lot.title}`, `: ${lot.title}`)}</span>
      </Button>
      <TimeLine from={from} to={to} fill={houseFill(lot.house, "to right")} />
    </article>
  );
}

const LOOK: Record<Exclude<Standing, "bid">, { tone: Tone; icon: Icon }> = {
  sealed: { tone: "info", icon: Hourglass },
  waiting: { tone: "info", icon: Hourglass },
  won: { tone: "good", icon: Trophy },
  lost: { tone: "quiet", icon: CircleCheckBig },
  cancelled: { tone: "quiet", icon: Ban },
  withdrawn: { tone: "quiet", icon: Ban },
  withdrew_before: { tone: "quiet", icon: Ban },
  banned: { tone: "quiet", icon: Ban },
  closed: { tone: "quiet", icon: Ban },
};
export function StandingBadge({ at }: { at: Exclude<Standing, "bid"> }) {
  const { l } = useText();
  const { tone, icon: Mark } = LOOK[at];
  return (
    <Badge tone={tone} icon={<Mark size={13} />}>
      {l(STANDING_NAMES[at])}
    </Badge>
  );
}

/** A closed auction this person bid on: one line in the ledger, with only their own bid. */
export function PastLot({
  lot,
  now,
  onOpen,
}: {
  lot: AuctionLot;
  now: number;
  onOpen: () => void;
}) {
  const { t, l, date, count } = useText();
  const at = standing(lot, now);
  // Once they won, what they got matters more than what they asked for.
  const worth = lot.my_bid ? (lot.my_bid.won_points ?? lot.my_bid.points) : 0;
  return (
    <li data-lot={lot.task_id}>
      <button type="button" className="lot-open" onClick={onOpen}>
        <Crest house={lot.house} size={30} label={l(lot.house.name)} />
        <span className="past-title">
          <strong dir="auto">{lot.title}</strong>
          <small>
            <span dir="auto">{l(lot.house.name)}</span>
            {lot.my_bid && (
              <>
                {t(", bid sent ", "، أُرسل العرض ")}
                {date(new Date(lot.my_bid.sent_at))}
              </>
            )}
          </small>
          <VersionMark routine={lot.routine} />
        </span>
        {lot.my_bid && (
          <span className="past-points">
            <b className="num">{figure(worth)}</b>
            <small>
              {count(worth, ["point", "points"], ["نقطة", "نقطة", "نقاط", "نقطة"]).replace(
                /^[\d.,]+ /,
                "",
              )}
            </small>
          </span>
        )}
        {at !== "bid" && <StandingBadge at={at} />}
        <ArrowRight size={16} className="flip" />
      </button>
    </li>
  );
}

export const LotSkeleton = () => (
  <div className="lot lot-wait" aria-hidden="true">
    <Skeleton style={{ width: "calc(100% + 40px)", height: 52, borderRadius: 0 }} />
    <Skeleton style={{ width: "100%", height: 60, borderRadius: 12 }} />
    <Skeleton style={{ width: "75%", height: 20 }} />
    <Skeleton style={{ width: 130, height: 38 }} />
    <Skeleton style={{ width: "55%" }} />
    <Skeleton style={{ width: "45%" }} />
    <Skeleton style={{ width: "100%", height: 42, borderRadius: 9 }} />
  </div>
);
