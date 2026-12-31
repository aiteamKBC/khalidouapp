import { Breakdown } from "../kit/Execution";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { BadgeCheck, ChevronLeft, TriangleAlert } from "../kit/icons";
import { Badge, Button, Empty, Face, Skeleton } from "../kit/kit";
import { useUnits } from "../kit/lots";
import { awardBody, choiceOf, phaseOf, scale, sortBids } from "../model/compare";
import { HouseError, type Comparison, type ManagedBid } from "../model/types";
import { useAuctionActions, useComparison, useRefreshAuction } from "../queries/tasks";
import { AuctionControls } from "./AuctionControls";
import { BannedBadge } from "./BannedBadge";
import { LanguageButton, PageFailed, useAuction } from "./AuctionLayout";
import { Clock, Envelopes, RoundRange } from "./auction-parts";
import { AwardBar } from "./AwardBar";
import { BidLinks, PromisedDate, Proposal, Withdrawn, shown } from "./bid-parts";
import { BulkAward } from "./BulkAward";
import { LotBids, LotStage, type LotData } from "./lot-bids";
import { PartsAward } from "./PartsAward";
import { Pieces, Rest, RestDone } from "./Rest";
import { BidderNote, SealedBids } from "./SealedBids";

/** Every bid on one task side by side, and the choice between them. */
export function ComparePage({ taskId }: { taskId: string }) {
  const { t } = useText();
  const query = useComparison(taskId);
  const { data } = query;
  const missing = query.error instanceof HouseError && query.error.code === "AUCTION_NOT_FOUND";
  const phase = data && phaseOf(data.auction, Date.now() + query.offset);
  const fact =
    phase &&
    {
      open: t("Open for bids", "مفتوحة للعروض"),
      closed:
        data.viewer === "reader"
          ? t("Waiting for your choice", "بانتظار اختيارك")
          : t("Waiting for a choice", "بانتظار الاختيار"),
      awarded: t("Awarded", "رُسّيت"),
      cancelled: t("Cancelled", "أُلغي المزاد"),
    }[phase];
  return (
    <div className="page page-compare" aria-busy={query.isPending}>
      <Bar
        house={data?.house}
        title={data?.task.title ?? t("Compare bids", "مقارنة العروض")}
        fact={fact}
        back={
          data ? (
            <Link
              to="/auction-houses/$houseId"
              params={{ houseId: data.house.id }}
              className="btn btn-quiet back"
            >
              <ChevronLeft size={18} />
              <span>{t("Board", "اللوحة")}</span>
            </Link>
          ) : (
            <Link to="/auction-houses" className="btn btn-quiet back">
              <ChevronLeft size={18} />
              <span>{t("Houses", "الدور")}</span>
            </Link>
          )
        }
      >
        {data && (
          <TaskLink data={data} className="btn btn-plain">
            {t("Open the task", "افتح المهمة")}
          </TaskLink>
        )}
        <LanguageButton />
      </Bar>
      {data ? (
        <Bids data={data} offset={query.offset} />
      ) : query.isPending ? (
        <Waiting />
      ) : missing ? (
        <Empty
          art="gavel"
          title={t("This task was never published", "لم تُطرح هذه المهمة في مزاد")}
          action={
            <Link to="/auction-houses/task/$taskId" params={{ taskId }} className="btn btn-solid">
              {t("Open the task", "افتح المهمة")}
            </Link>
          }
        >
          {t(
            "Publish it for bids from the task, and the bids appear here.",
            "انشرها للعروض من داخل المهمة، وستظهر العروض هنا.",
          )}
        </Empty>
      ) : (
        <PageFailed error={query.error} onRetry={() => void query.refetch()} />
      )}
    </div>
  );
}
const TaskLink = ({
  data,
  className,
  children,
}: {
  data: Comparison;
  className: string;
  children: ReactNode;
}) => (
  <Link
    to="/auction-houses/$houseId"
    params={{ houseId: data.house.id }}
    search={{ task: data.task.id }}
    className={className}
  >
    {children}
  </Link>
);

function Bids({ data, offset }: { data: Comparison; offset: number }) {
  const { t, points } = useText();
  const { notify } = useAuction();
  const { award } = useAuctionActions(data.task.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const { standing, withdrawn } = sortBids(data.bids);
  const phase = phaseOf(data.auction, Date.now() + offset);
  const live = phase === "open" || phase === "closed";
  const winner = standing.find((bid) => bid.state === "won");
  const reader = data.viewer === "reader",
    bidder = data.viewer === "bidder";
  const lot = data.lot ? (data as LotData) : null;
  // Opening the sealed bids takes the pressed button away, so the focus goes to what it revealed.
  const list = useRef<HTMLDivElement>(null);
  const [wasLive] = useState(live);
  const read = () => requestAnimationFrame(() => list.current?.focus());
  const pick =
    live && reader && !lot
      ? standing.find((bid) => bid.id === chosen && !choiceOf(bid, data.rules).refused)
      : undefined;
  return (
    <>
      <Scale data={data} standing={standing} offset={offset} lit={pick?.id ?? winner?.id} />
      {bidder && <BidderNote />}
      {phase === "awarded" &&
        winner &&
        (!lot || (winner.parts === null && lot.lot.kind === "split")) && (
          <Awarded data={data} winner={winner} />
        )}
      {phase === "awarded" && bidder && !winner && !lot && (
        <div className="outcome" role="status">
          <div>
            <h2>{t("This task went to someone else", "ذهبت هذه المهمة إلى شخص آخر")}</h2>
          </div>
        </div>
      )}
      {phase === "cancelled" && (
        <div role="status">
          <Empty
            art="gavel"
            title={t("This auction was cancelled", "أُلغي هذا المزاد")}
            action={
              <TaskLink data={data} className="btn btn-solid">
                {t("Open the task", "افتح المهمة")}
              </TaskLink>
            }
          >
            {data.auction.cancel_reason && (
              <span className="cancel-why">
                <bdi dir="auto">{data.auction.cancel_reason}</bdi>
              </span>
            )}
            {reader
              ? t(
                  "Nobody won. Open the task to publish it again or give it to someone.",
                  "لم يفز أحد. افتح المهمة لنشرها من جديد أو إسنادها مباشرة.",
                )
              : t("Nobody won.", "لم يفز أحد.")}
          </Empty>
        </div>
      )}
      {live && <AuctionControls data={data} offset={offset} />}
      {data.viewer === "may_bid" ? (
        <SealedBids data={data} open={phase === "open"} onRead={read} />
      ) : lot && !live ? (
        <Settled data={lot} standing={standing} live={wasLive} />
      ) : lot && standing.length > 0 ? (
        <div
          className="lot-award"
          ref={list}
          tabIndex={-1}
          role="group"
          aria-label={bidder ? t("Your bid", "عرضك") : t("Bids", "العروض")}
        >
          {!reader ? (
            <LotBids bids={standing} data={lot} />
          ) : lot.lot.kind === "bulk" ? (
            <BulkAward data={lot} open={phase === "open"} />
          ) : (
            <PartsAward data={lot} open={phase === "open"} />
          )}
        </div>
      ) : standing.length > 0 ? (
        <div
          className="bids"
          ref={list}
          tabIndex={-1}
          role="group"
          aria-label={bidder ? t("Your bid", "عرضك") : t("Bids", "العروض")}
        >
          {standing.map((bid) => (
            <BidCard
              key={bid.id}
              bid={bid}
              data={data}
              phase={phase}
              chosen={pick?.id === bid.id}
              onChoose={() => setChosen(bid.id)}
            />
          ))}
        </div>
      ) : (
        live &&
        reader && (
          <Empty
            art="envelope"
            title={
              phase === "open"
                ? t("No bids yet", "لا توجد عروض بعد")
                : t("The auction closed without a bid", "أُغلق المزاد دون عروض")
            }
          >
            {phase === "open"
              ? t("Each bid appears here as soon as it is sealed.", "يظهر كل عرض هنا فور إغلاقه.")
              : t(
                  "Open it again with more time, or cancel it and change the points or who may bid.",
                  "أعد فتحه بوقت إضافي، أو ألغِه وغيّر النقاط أو من يحق له التقديم.",
                )}
          </Empty>
        )
      )}
      {withdrawn.length > 0 && <Withdrawn bids={withdrawn} own={bidder} />}
      {pick && (
        <AwardBar
          key={pick.id}
          data={data}
          open={phase === "open"}
          choice={pick.id}
          onLeave={() => setChosen(null)}
          needs={{
            choice: choiceOf(pick, data.rules).needsChoice,
            limit: choiceOf(pick, data.rules).needsLimit,
          }}
          head={
            phase === "open"
              ? t(
                  `${pick.person.name}, ${points(pick.points)}`,
                  `${pick.person.name}، ${points(pick.points)}`,
                )
              : t(
                  `Award to ${pick.person.name} for ${points(pick.points)}`,
                  `الترسية على ${pick.person.name} مقابل ${points(pick.points)}`,
                )
          }
          sub={
            choiceOf(pick, data.rules).needsChoice || pick.at_limit
              ? null
              : pick.lowest
                ? t(
                    "This is the lowest bid, so no reason is needed.",
                    "هذا أقل عرض، فلا حاجة إلى ذكر السبب.",
                  )
                : t("This house does not ask for a reason.", "لا تطلب هذه الدار ذكر السبب.")
          }
          why={{
            choice:
              standing[0]!.points < pick.points
                ? t(
                    `Why not the lowest bid of ${shown(standing[0]!.points)}?`,
                    `لماذا لم تختر أقل عرض (${shown(standing[0]!.points)})؟`,
                  )
                : t("Why this bid and not a lower one?", "لماذا هذا العرض وليس عرضًا أقل؟"),
            limit: () =>
              data.rules.max_open_tasks === null
                ? t(
                    `Why should ${pick.person.name} take one more task?`,
                    `لماذا تُسند مهمة إضافية إلى ${pick.person.name}؟`,
                  )
                : t(
                    `Why ${pick.person.name}, who is at the limit of ${data.rules.max_open_tasks}?`,
                    `لماذا ${pick.person.name} مع بلوغ الحد (${data.rules.max_open_tasks})؟`,
                  ),
          }}
          label={t("Award the task", "أرسِ المهمة")}
          onAward={async (needs, reasons) => {
            await award.mutateAsync(awardBody(pick.id, needs, reasons));
            notify({
              title: t("Task awarded", "رُسّيت المهمة"),
              body: t(
                `${pick.person.name} now holds “${data.task.title}” for ${points(pick.points)}.`,
                `أُسندت «${data.task.title}» إلى ${pick.person.name} مقابل ${points(pick.points)}.`,
              ),
              house: data.house,
            });
          }}
        />
      )}
    </>
  );
}

/** A bulk or split task whose round is over: who has what, what is left, and every piece. */
function Settled({
  data,
  standing,
  live,
}: {
  data: LotData;
  standing: ManagedBid[];
  /** The page opened while bids could still be chosen, so this came from an award. */ live: boolean;
}) {
  const { t } = useText();
  const { lot } = data;
  const whole =
    lot.kind === "split" && !lot.pieces.length
      ? standing.find((bid) => bid.state === "won" && bid.parts === null)
      : undefined;
  // Each decision takes the pressed button away, here or on the award before it, so the focus goes to what follows.
  const root = useRef<HTMLDivElement>(null);
  const made = `${lot.left} ${lot.pieces.length}`,
    before = useRef(live ? "" : made);
  useEffect(() => {
    if (before.current === made) return;
    before.current = made;
    // One frame later: the form for the next piece replaces this one just after the page has the new numbers.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) root.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [made]);
  return (
    <div
      className="lot-award"
      ref={root}
      tabIndex={-1}
      role="group"
      aria-label={t("After the award", "بعد الترسية")}
    >
      {data.can.rest ? (
        <Rest data={data} />
      ) : (
        <>
          <LotStage data={data} whole={whole?.person} />
          {!whole && lot.left === 0 && data.viewer === "reader" && <RestDone data={data} />}
        </>
      )}
      {data.viewer === "reader" && <Pieces data={data} />}
      {standing.length > 0 && (
        <section className="lot-record">
          <h2>{data.viewer === "reader" ? t("The bids", "العروض") : t("Your bid", "عرضك")}</h2>
          <LotBids bids={standing} data={data} />
        </section>
      )}
    </div>
  );
}

/** The points line: where each bid stands between the two limits. */
function Scale({
  data,
  standing,
  offset,
  lit,
}: {
  data: Comparison;
  standing: ManagedBid[];
  offset: number;
  lit?: string;
}) {
  const { t, date, dateTime, count } = useText();
  const refresh = useRefreshAuction();
  const { auction, task } = data;
  const phase = phaseOf(auction, Date.now() + offset);
  const units = useUnits();
  const { lot } = data;
  // Bids for different quantities or parts do not belong on one line.
  const { low, high, marks, lanes } = scale(
    lot ? [] : standing,
    auction.min_points,
    auction.max_points,
  );
  const said = marks
    .map(
      (mark) =>
        `${mark.bids.map((bid) => bid.person.name).join(t(", ", "، "))}: ${shown(mark.points)}`,
    )
    .join(t("; ", "؛ "));
  return (
    <section
      className={`compare-top${lot ? " is-lot" : ""}`}
      aria-label={t("The auction", "المزاد")}
    >
      {phase === "open" ? (
        <Clock
          big
          to={Date.parse(auction.closes_at)}
          offset={offset}
          soonHours={auction.closing_soon_hours}
          onEnd={() => refresh(task.id)}
        />
      ) : (
        <p className="compare-closed">
          {t(
            `Bids closed ${dateTime(auction.closes_at)}`,
            `أُغلق التقديم في ${dateTime(auction.closes_at)}`,
          )}
        </p>
      )}
      {marks.length > 0 && (
        <div
          className="axis"
          role="img"
          style={{ "--lanes": lanes } as CSSProperties}
          aria-label={t(
            `Points from ${shown(low)} to ${shown(high)}. ${said}`,
            `النقاط من ${shown(low)} إلى ${shown(high)}. ${said}`,
          )}
        >
          <span className="axis-end num">{shown(low)}</span>
          <div className="axis-line">
            {marks.map((mark) => (
              <span
                key={mark.points}
                className={`axis-mark${mark.bids.some((bid) => bid.id === lit) ? " is-chosen" : ""}`}
                style={{ insetInlineStart: `${mark.at}%`, "--lane": mark.lane } as CSSProperties}
                data-raised={mark.lane > 0 || undefined}
              >
                <span className="faces">
                  {mark.bids.slice(0, 3).map((bid) => (
                    <Face key={bid.id} who={bid.person} size={40} />
                  ))}
                </span>
                <b className="num">
                  {shown(mark.points)}
                  {mark.bids.length > 3 && ` ×${mark.bids.length}`}
                </b>
              </span>
            ))}
          </div>
          <span className="axis-end num">{shown(high)}</span>
        </div>
      )}
      <dl className="compare-facts">
        <div>
          <dt>{t("Bids", "العروض")}</dt>
          <dd>
            <Envelopes count={data.viewer === "reader" ? standing.length : data.bid_count} />
          </dd>
        </div>
        <div>
          <dt>{t("May bid", "يحق لهم التقديم")}</dt>
          <dd>
            {count(
              auction.invited_count,
              ["person", "people"],
              ["شخص واحد", "شخصان", "أشخاص", "شخصًا"],
            )}
            {auction.audience !== "house" && (
              <small dir="auto">
                {[...auction.teams, ...auction.people]
                  .slice(0, 4)
                  .map((one) => one.name)
                  .join(t(", ", "، "))}
                {auction.teams.length + auction.people.length > 4 && "…"}
              </small>
            )}
          </dd>
        </div>
        {lot?.kind === "bulk" && (
          <div>
            <dt>{t("On offer", "المعروض")}</dt>
            <dd>
              {units(lot.units ?? 0, lot.unit)}
              <small>
                {lot.most_units === null
                  ? t(
                      `${lot.least_units ?? 1} or more for one person`,
                      `${lot.least_units ?? 1} أو أكثر للشخص`,
                    )
                  : t(
                      `${lot.least_units ?? 1} to ${lot.most_units} for one person`,
                      `من ${lot.least_units ?? 1} إلى ${lot.most_units} للشخص`,
                    )}
              </small>
            </dd>
          </div>
        )}
        <div>
          <dt>{t("Points", "النقاط")}</dt>
          <dd>
            <RoundRange data={data} />
          </dd>
        </div>
        <div>
          <dt>{t("Deadline", "موعد التسليم")}</dt>
          <dd>
            {task.deadline ? date(task.deadline) : t("None", "بدون موعد")}
            {auction.negotiable && phase !== "awarded" && (
              <small>{t("Negotiable", "قابل للتفاوض")}</small>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function BidCard({
  bid,
  data,
  phase,
  chosen,
  onChoose,
}: {
  bid: ManagedBid;
  data: Comparison;
  phase: Comparison["auction"]["state"];
  chosen: boolean;
  onChoose: () => void;
}) {
  const { t, points, dateTime } = useText();
  const { refused, needsLimit } = choiceOf(bid, data.rules);
  const live = data.viewer === "reader" && (phase === "open" || phase === "closed");
  const { max_open_tasks: limit } = data.rules;
  const heading = useId();
  return (
    <article
      className={`bid${chosen || bid.state === "won" ? " is-chosen" : ""}${bid.state === "lost" && phase === "awarded" ? " is-lost" : ""}`}
      aria-labelledby={heading}
    >
      <header>
        <Face who={bid.person} size={58} />
        <h2 id={heading} dir="auto">
          {bid.person.name}
        </h2>
        {bid.lowest && data.viewer === "reader" && (
          <Badge tone="info">{t("Lowest", "الأقل")}</Badge>
        )}
        {bid.banned && data.viewer === "reader" && <BannedBadge />}
      </header>
      <p className="bid-price">
        <span className="num" aria-hidden="true">
          {shown(bid.points)}
        </span>
        <small aria-hidden="true">{t(bid.points === 1 ? "point" : "points", "نقطة")}</small>
        <span className="sr">{points(bid.points)}</span>
      </p>
      <PromisedDate bid={bid} deadline={data.task.deadline} own={data.viewer === "bidder"} />
      <Breakdown team={bid} total={bid.points} />
      <Proposal text={bid.proposal} />
      <BidLinks bid={bid} taskId={data.task.id} house={data.house} />
      <dl className="bid-record">
        {bid.open_tasks !== null && data.viewer === "reader" && (
          <div>
            <dt>{t("Open tasks", "مهام مفتوحة")}</dt>
            <dd className={bid.at_limit ? "ink-warn" : ""}>
              <span className="num">{bid.open_tasks}</span>
              {bid.at_limit && limit !== null && t(`House limit is ${limit}`, `حد الدار ${limit}`)}
            </dd>
          </div>
        )}
        <div>
          <dt>{t("Sent", "وقت الإرسال")}</dt>
          <dd>{dateTime(bid.sent_at)}</dd>
        </div>
      </dl>
      {live && (refused || needsLimit) && (
        <p className="limit-note">
          <TriangleAlert size={16} />
          {refused === "team"
            ? t(
                "The whole team must accept before bidding closes.",
                "لا بد من موافقة كل المشاركين قبل إغلاق المزاد.",
              )
            : refused === "banned"
              ? t(
                  "Banned from bidding, so this bid is set aside. It counts again if an admin lifts the ban before you award.",
                  "صاحب العرض محظور من التقديم، فالعرض موضوع جانبًا. يعود محسوبًا إذا رفع أحد المسؤولين الحظر قبل الترسية.",
                )
              : refused === "left"
                ? t(
                    "No longer takes part in this house, so this bid cannot be chosen.",
                    "لم يعد صاحب العرض مشاركًا في هذه الدار، فلا يمكن اختيار عرضه.",
                  )
                : refused === "limit"
                  ? t(
                      "Cannot be chosen until one of these open tasks is finished.",
                      "لا يمكن اختيار هذا العرض حتى تكتمل إحدى المهام المفتوحة.",
                    )
                  : t(
                      "Already at the house limit. You can still choose this bid with a written reason.",
                      "بلغ صاحب العرض حد الدار. ما زال بإمكانك اختيار العرض مع كتابة السبب.",
                    )}
        </p>
      )}
      {live && !refused && (
        <Button
          kind={chosen ? "solid" : "plain"}
          aria-pressed={chosen}
          aria-describedby={heading}
          onClick={onChoose}
        >
          {chosen ? t("Chosen", "تم الاختيار") : t("Choose this bid", "اختر هذا العرض")}
        </Button>
      )}
      {bid.state === "won" && (
        <Badge tone="good" icon={<BadgeCheck size={14} />}>
          {t("Won", "فائز")}
        </Badge>
      )}
    </article>
  );
}

function Awarded({ data, winner }: { data: Comparison; winner: ManagedBid }) {
  const { t, points } = useText();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone, so the result takes the focus. On a later visit it stays put.
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="outcome is-awarded">
      <Face who={winner.person} size={52} />
      <div>
        <h2 ref={heading} tabIndex={-1}>
          {t(
            `Awarded to ${winner.person.name} for ${points(winner.points)}`,
            `رست على ${winner.person.name} مقابل ${points(winner.points)}`,
          )}
        </h2>
        {winner.choice_reason && (
          <p dir="auto">
            <b>{t("Why this bid: ", "سبب اختيار العرض: ")}</b>
            {winner.choice_reason}
          </p>
        )}
        {winner.over_limit_reason && (
          <p dir="auto">
            <b>{t("Why over the limit: ", "سبب تجاوز الحد: ")}</b>
            {winner.over_limit_reason}
          </p>
        )}
      </div>
      <TaskLink data={data} className="btn btn-solid">
        {t("Open the task", "افتح المهمة")}
      </TaskLink>
    </div>
  );
}

function Waiting() {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the bids", "جارٍ تحميل العروض")}
      </p>
      <div className="compare-top is-waiting" aria-hidden="true">
        <Skeleton style={{ width: 220, height: 84, borderRadius: 18 }} />
        <Skeleton style={{ width: "min(640px, 90%)", height: 6, marginBlock: 44 }} />
        <Skeleton style={{ width: 320 }} />
      </div>
      <div className="bids" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bid is-waiting">
            <Skeleton style={{ width: 58, height: 58, borderRadius: "50%" }} />
            <Skeleton style={{ width: 90, height: 62 }} />
            <Skeleton style={{ width: "60%" }} />
            <Skeleton style={{ width: "100%", height: 64 }} />
            <Skeleton style={{ width: "50%" }} />
          </div>
        ))}
      </div>
    </>
  );
}
