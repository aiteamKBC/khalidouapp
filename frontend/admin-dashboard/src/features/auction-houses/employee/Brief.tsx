import type { ReactNode } from "react";
import { Envelopes, PointsRange } from "../kit/auction";
import { houseFill } from "../kit/arms";
import { useText } from "../kit/i18n";
import { Check, Gauge, Layers, ListChecks, Paperclip } from "../kit/icons";
import { Badge, Countdown, MetricBars, TimeLine, type Notice } from "../kit/kit";
import { figure, useUnits } from "../kit/lots";
import { asksDate, asksDeadline, isShut, unitsRange } from "../model/auctions";
import type { AuctionDetail, EmployeeClient } from "../model/types";
import { PRIORITY_NAMES, duration } from "../model/work";
import { FileList } from "./FileList";
import { PartsList } from "./PartsList";
import { MyVersions, VersionFact } from "./Versions";

type Notify = (notice: Omit<Notice, "id">) => void;
type Reading = { lot: AuctionDetail; client: EmployeeClient; notify: Notify };

/** What there is to bid on, under the house's own banner and its clock. */
export function Brief({
  lot,
  now,
  skew,
  client,
  notify,
  onZero,
  writing,
}: Reading & {
  now: number;
  skew: number;
  onZero: () => void;
  /** The bid is being written beside it, so what they got before is worth knowing. */
  writing: boolean;
}) {
  const { t, l, date } = useText();
  const running = lot.state === "open";
  const from = Date.parse(lot.opens_at) - skew,
    to = Date.parse(lot.closes_at) - skew;
  return (
    <div className="bid-brief raised">
      <h2 className="sr">{t("About the task", "عن المهمة")}</h2>
      <div className="lot-stage cloth" style={{ background: houseFill(lot.house) }}>
        {running ? (
          <Countdown
            to={Date.parse(lot.closes_at)}
            skew={skew}
            soonHours={lot.closing_soon_hours}
            onZero={onZero}
            big
          />
        ) : (
          <span className="countdown is-closed is-big">
            <span className="countdown-label">
              {lot.state === "cancelled" ? t("Cancelled", "أُلغي المزاد") : t("Closed", "أُغلق")}
            </span>
          </span>
        )}
        {running && (
          <span className="hero-line">
            <TimeLine from={from} to={to} fill="var(--art-gold)" />
          </span>
        )}
        {lot.bidder_count !== null && (
          <Envelopes
            count={lot.bidder_count}
            mine={lot.my_bid !== null && lot.my_bid.state !== "withdrawn"}
            onRostrum
          />
        )}
      </div>
      <dl className="facts">
        <div>
          <dt>{t("Points", "النقاط")}</dt>
          <dd>
            <PointsRange min={lot.min_points} max={lot.max_points} />
          </dd>
        </div>
        <div>
          <dt>{t("Deadline", "موعد التسليم")}</dt>
          <dd>
            {lot.deadline ? date(lot.deadline) : t("None", "دون موعد")} {lot.deadline_time}
            {lot.deliverable && (
              <small>
                {" "}
                · {t("Deliver", "مطلوب")}{" "}
                {lot.deliverable === "file"
                  ? t("a file", "ملف")
                  : lot.deliverable === "link"
                    ? t("a link", "رابط")
                    : t("completed checklist", "إكمال القائمة")}
              </small>
            )}
            {lot.deadline && (
              <small>
                {asksDeadline(lot)
                  ? t("You may propose another date", "يمكنك اقتراح موعد آخر")
                  : t("Fixed", "ثابت")}
              </small>
            )}
          </dd>
        </div>
        <VersionFact routine={lot.routine} title={lot.title} />
        {lot.start_date && (
          <div>
            <dt>{t("Start date", "تاريخ البدء")}</dt>
            <dd>{date(lot.start_date)}</dd>
          </div>
        )}
        {lot.estimated_minutes !== null && (
          <div>
            <dt>{t("Estimate", "التقدير")}</dt>
            <dd>{l(duration(lot.estimated_minutes * 60))}</dd>
          </div>
        )}
        {lot.priority && (
          <div>
            <dt>{t("Priority", "الأولوية")}</dt>
            <dd>{l(PRIORITY_NAMES[lot.priority])}</dd>
          </div>
        )}
      </dl>
      {lot.description ? (
        <p className="lead task-text" dir="auto">
          {lot.description}
        </p>
      ) : (
        <p className="hint">{t("The manager gave no description.", "لا يوجد وصف لهذه المهمة.")}</p>
      )}
      {writing && <MyVersions versions={lot.my_versions} />}
      <More lot={lot} client={client} notify={notify} />
      <SealedNote lot={lot} now={now} />
    </div>
  );
}

/** What a quantity or a task in parts is about. Its clock stands in the bar, so the roll or the panels come first. */
export function KindBrief({
  lot,
  now,
  client,
  notify,
  writing,
}: Reading & {
  now: number;
  /** The bid is being written: its panels already show the parts, and dates can still change. */
  writing: boolean;
}) {
  const { t, l, date } = useText();
  const units = useUnits();
  const { low, high } = unitsRange(lot);
  const { min_points: min, max_points: max } = lot;
  const due =
    lot.kind === "split"
      ? (lot.parts
          .map((part) => part.deadline)
          .filter((day) => day !== null)
          .sort()
          .at(-1) ?? lot.deadline)
      : lot.deadline;
  const free = asksDeadline(lot) || lot.parts.some((part) => asksDate(lot, part.deadline));
  return (
    <aside className="kind-brief raised" aria-label={t("About the task", "عن المهمة")}>
      <h2 className="sr">{t("About the task", "عن المهمة")}</h2>
      <div className="lead">
        {lot.description ? (
          <p className="task-text" dir="auto">
            {lot.description}
          </p>
        ) : (
          <p>{t("The manager gave no description.", "لا يوجد وصف لهذه المهمة.")}</p>
        )}
      </div>
      <dl className="facts">
        {lot.kind === "bulk" ? (
          <>
            {lot.units !== null && (
              <div>
                <dt>{t("In this auction", "في هذا المزاد")}</dt>
                <dd>{units(lot.units, lot.unit)}</dd>
              </div>
            )}
            <div>
              <dt>{t("One person may take", "نصيب الشخص الواحد")}</dt>
              <dd>
                {low === high
                  ? figure(low)
                  : t(`${figure(low)} to ${figure(high)}`, `من ${figure(low)} إلى ${figure(high)}`)}
              </dd>
            </div>
            <div>
              <dt>{t("Points each", "النقاط للوحدة")}</dt>
              <dd>
                {min !== null && max !== null
                  ? t(
                      `${min.toFixed(2)} to ${max.toFixed(2)}`,
                      `من ${min.toFixed(2)} إلى ${max.toFixed(2)}`,
                    )
                  : min !== null
                    ? t(`${min.toFixed(2)} or more`, `${min.toFixed(2)} أو أكثر`)
                    : max !== null
                      ? t(`Up to ${max.toFixed(2)}`, `حتى ${max.toFixed(2)}`)
                      : t("Any number", "أي عدد")}
              </dd>
            </div>
          </>
        ) : (
          <div>
            <dt>{t("Whole task", "المهمة كاملة")}</dt>
            <dd>
              <PointsRange min={min} max={max} />
            </dd>
          </div>
        )}
        <div>
          <dt>
            {lot.kind === "split"
              ? t("Last part due", "تسليم آخر جزء")
              : t("Deadline", "موعد التسليم")}
          </dt>
          <dd>
            {due ? date(due) : t("None", "دون موعد")}
            {due && writing && (
              <small>
                {free ? t("You may propose another", "يمكنك اقتراح غيره") : t("Fixed", "ثابت")}
              </small>
            )}
          </dd>
        </div>
        <VersionFact routine={lot.routine} title={lot.title} />
        {lot.start_date && (
          <div>
            <dt>{t("Start date", "تاريخ البدء")}</dt>
            <dd>{date(lot.start_date)}</dd>
          </div>
        )}
        {lot.estimated_minutes !== null && (
          <div>
            <dt>{t("Estimate", "التقدير")}</dt>
            <dd>{l(duration(lot.estimated_minutes * 60))}</dd>
          </div>
        )}
        {lot.priority && (
          <div>
            <dt>{t("Priority", "الأولوية")}</dt>
            <dd>{l(PRIORITY_NAMES[lot.priority])}</dd>
          </div>
        )}
      </dl>
      {lot.bidder_count !== null && (
        <Envelopes
          count={lot.bidder_count}
          mine={lot.my_bid !== null && lot.my_bid.state !== "withdrawn"}
        />
      )}
      {!writing && lot.parts.length > 0 && (
        <div className="brief-part">
          <h3>
            <Layers size={18} />
            {t("Parts", "الأجزاء")}
          </h3>
          <PartsList parts={lot.parts} />
        </div>
      )}
      <More lot={lot} client={client} notify={notify} />
      <SealedNote lot={lot} now={now} />
    </aside>
  );
}

/** Labels, metrics, steps and files, where the task has them. */
function More({ lot, client, notify }: Reading): ReactNode {
  const { t } = useText();
  return (
    <>
      {lot.labels.length > 0 && (
        <div className="row">
          {lot.labels.map((label) => (
            <Badge key={label}>
              <span dir="auto">{label}</span>
            </Badge>
          ))}
        </div>
      )}
      {lot.metrics.length > 0 && (
        <div className="brief-part">
          <h3>
            <Gauge size={18} />
            {t("How the manager rates it", "تقييم المهمة")}
          </h3>
          <MetricBars metrics={lot.metrics} />
        </div>
      )}
      {lot.checklist.length > 0 && (
        <div className="brief-part">
          <h3>
            <ListChecks size={18} />
            {t("Steps in the work", "خطوات العمل")}
          </h3>
          <ul className="brief-steps">
            {lot.checklist.map((step, index) => (
              <li key={`${index}${step}`}>
                <Check size={16} />
                <span dir="auto">{step}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {lot.attachments.length > 0 && (
        <div className="brief-part">
          <h3>
            <Paperclip size={18} />
            {t("Files", "الملفات")}
          </h3>
          <FileList
            files={lot.attachments}
            house={lot.house}
            notify={notify}
            open={(file) => client.openAuctionFile(lot.task_id, file.id, file.file_name)}
          />
        </div>
      )}
    </>
  );
}

function SealedNote({ lot, now }: { lot: AuctionDetail; now: number }) {
  const { t } = useText();
  if (isShut(lot, now)) return null;
  return (
    <p className="hint">
      {lot.bidder_count === null
        ? t(
            "Bids are sealed. Nobody taking part sees another person's bid.",
            "العروض مغلقة، ولا يرى أي مشارك عرض غيره.",
          )
        : t(
            "You see how many people are bidding, never who they are or what they offered. They see the same about you.",
            "يظهر لك عدد المتقدمين فقط دون أسمائهم أو عروضهم، ولا يظهر لهم عنك أكثر من ذلك.",
          )}
    </p>
  );
}
