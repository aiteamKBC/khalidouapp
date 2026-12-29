import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { CalendarDays, Check, Link2 } from "../kit/icons";
import { Badge } from "../kit/kit";
import { Proposed, figure, useUnits } from "../kit/lots";
import { daysBetween } from "../model/auctions";
import type { AuctionDetail, BidDraft, OwnBid } from "../model/types";

/** What a bid says, for the review before sending and for the bid once it is sealed. */
export function BidContents({
  lot,
  bid,
  total,
  decided,
  files,
  children,
}: {
  lot: AuctionDetail;
  bid: BidDraft | OwnBid;
  /** Left out where the points already stand above. */
  total?: number;
  /** They won something, so each part says whether it is theirs. */
  decided?: boolean;
  files: ReactNode;
  children?: ReactNode;
}) {
  const { t, date, count, points: worth } = useText();
  const units = useUnits();
  const deadline = bid.parts ? null : (bid.proposed_deadline ?? lot.deadline);
  const shift =
    bid.proposed_deadline && lot.deadline ? daysBetween(lot.deadline, bid.proposed_deadline) : 0;
  const ownDate = bid.proposed_deadline !== null && (shift !== 0 || !lot.deadline);
  return (
    <div className="bid-contents">
      <dl className="facts">
        {total !== undefined && (
          <div>
            <dt>{t("You asked for", "النقاط المطلوبة")}</dt>
            <dd>{worth(total)}</dd>
          </div>
        )}
        {bid.units !== null && (
          <div>
            <dt>{t("For", "مقابل")}</dt>
            <dd>
              {units(bid.units, lot.unit)}
              <small>
                {t(
                  `${bid.unit_points!.toFixed(2)} points each`,
                  `${bid.unit_points!.toFixed(2)} نقطة للوحدة`,
                )}
              </small>
            </dd>
          </div>
        )}
        {bid.take_fewer !== null && (
          <div>
            <dt>{t("If fewer are left", "إن بقي عدد أقل")}</dt>
            <dd>
              {bid.take_fewer
                ? t("You take what remains", "تأخذ المتبقي")
                : t("You take all of them or none", "الكمية كلها أو لا شيء")}
            </dd>
          </div>
        )}
        {lot.kind === "split" && !bid.parts && (
          <div>
            <dt>{t("For", "مقابل")}</dt>
            <dd>
              {t("The whole task", "المهمة كاملة")}
              <small>
                {count(
                  lot.parts.length,
                  ["part", "parts"],
                  ["جزء واحد", "جزءان", "أجزاء", "جزءًا"],
                )}
              </small>
            </dd>
          </div>
        )}
        {deadline && (
          <div>
            <dt>{t("You deliver by", "موعد تسليمك")}</dt>
            <dd>
              {date(deadline)}
              {ownDate && <small>{t("Your own date", "موعد من اقتراحك")}</small>}
            </dd>
          </div>
        )}
        {children}
      </dl>
      {bid.parts && (
        <ol className="bid-parts">
          {bid.parts.map((line) => {
            const part = lot.parts.find((one) => one.id === line.part_id);
            const won = decided && "won" in line && line.won;
            return (
              part && (
                <li key={line.part_id} className={won ? "is-won" : ""}>
                  <span className="num">{part.n}</span>
                  <span className="bid-part-name">
                    <strong>
                      <bdi>{part.title}</bdi>
                    </strong>
                    <Proposed asked={part.deadline} wish={line.proposed_deadline} />
                  </span>
                  {decided &&
                    (won ? (
                      <Badge tone="good" icon={<Check size={13} />}>
                        {t("Won", "فائز")}
                      </Badge>
                    ) : (
                      <Badge>{t("Not this time", "ليس هذه المرة")}</Badge>
                    ))}
                  <span className="bid-part-points">
                    <b className="num">{figure(line.points)}</b>
                    <small>{t("points", "نقطة")}</small>
                  </span>
                </li>
              )
            );
          })}
        </ol>
      )}
      {bid.deadline_reason && (
        <div className="bid-said">
          <strong>
            <CalendarDays size={15} />
            {t("Why this date", "سبب هذا الموعد")}
          </strong>
          <blockquote className="task-text" dir="auto">
            {bid.deadline_reason}
          </blockquote>
        </div>
      )}
      {bid.proposal && (
        <div className="bid-said">
          <strong>{t("Your proposal", "نص عرضك")}</strong>
          <blockquote className="task-text" dir="auto">
            {bid.proposal}
          </blockquote>
        </div>
      )}
      {bid.link && (
        <p className="bid-link">
          <Link2 size={15} />
          <bdi dir="ltr">{bid.link}</bdi>
        </p>
      )}
      {files}
    </div>
  );
}
