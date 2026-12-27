import type { ReactNode } from "react";
import { Envelopes, PointsRange } from "../kit/auction";
import { houseFill } from "../kit/arms";
import { useText } from "../kit/i18n";
import { Check, ChevronLeft, Gauge, Gavel, ListChecks, Paperclip, RefreshCw } from "../kit/icons";
import { Bar } from "../kit/hero";
import { Badge, Button, Countdown, Empty, Failed, MetricBars, Skeleton, TimeLine, type Notice } from "../kit/kit";
import { asksDeadline, isShut, newDraft, standing, type Draft, type Refusal } from "../model/auctions";
import type { AuctionDetail, AuctionLot, EmployeeClient, Name } from "../model/types";
import { PRIORITY_NAMES, duration } from "../model/work";
import { BidForm } from "./BidForm";
import { FileList } from "./FileList";
import { OwnBid } from "./OwnBid";

type Notify = (notice: Omit<Notice, "id">) => void;

/** One auction: the task on one side, the reader's own bid on the other. */
export function AuctionPage({ lot, detail, skew, client, notify, trouble, onRetry, draft, onDraft, restored, onDiscard, sending, blocked, justSealed, onSend, onWithdraw, onBack, onWork, onZero, tabs }: {
  /** Known from the list while the rest loads. */
  lot: AuctionLot | null;
  detail: AuctionDetail | null;
  skew: number;
  client: EmployeeClient;
  notify: Notify;
  trouble: { text: Name; gone: boolean } | null;
  onRetry: () => void;
  draft: Draft | undefined;
  onDraft: (draft: Draft) => void;
  /** The draft came back from an earlier visit. */
  restored: boolean;
  onDiscard: () => void;
  sending: boolean;
  /** Another bid is on its way; one at a time. */
  blocked: boolean;
  justSealed: boolean;
  onSend: (lot: AuctionDetail, draft: Draft) => Promise<Refusal | null>;
  onWithdraw: (lot: AuctionDetail) => Promise<boolean>;
  onBack: () => void;
  onWork: () => void;
  onZero: () => void;
  tabs: ReactNode;
}) {
  const { t, l } = useText();
  const now = Date.now() + skew;
  let body: ReactNode;
  if (trouble?.gone) {
    const over = lot && isShut(lot, now);
    body = (
      <Empty art="torn" title={over ? t("This auction has closed", "أُغلق هذا المزاد") : t("This auction is no longer available to you", "لم يعد هذا المزاد متاحًا لك")}
        action={<Button kind="solid" onClick={onBack}>{t("See open auctions", "المزادات المفتوحة")}</Button>}>
        {over ? t("After closing, only people who sent a bid can still open it.", "بعد الإغلاق لا يُفتح المزاد إلا لمن أرسل عرضًا فيه.") : l(trouble.text)}
      </Empty>
    );
  } else if (!detail) {
    body = trouble ? <Failed message={l(trouble.text)} onRetry={onRetry} /> : <PageLoading />;
  } else {
    const at = standing(detail, now);
    body = (
      <>
        {trouble && (
          <p className="work-stale" role="status">{t("This could not be refreshed. You are seeing the last copy.", "تعذّر التحديث. ما تراه هو آخر نسخة.")}
            <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>{t("Try again", "إعادة المحاولة")}</Button></p>
        )}
        <div className="bid-layout">
          <Brief lot={detail} now={now} skew={skew} client={client} notify={notify} onZero={onZero} />
          {at === "bid" || sending
            ? <BidForm lot={detail} today={now} draft={draft ?? newDraft(detail)} onDraft={onDraft} restored={restored} onDiscard={onDiscard} sending={sending} blocked={blocked} onSend={(ready) => onSend(detail, ready)} />
            : <OwnBid lot={detail} at={at} fresh={justSealed} client={client} notify={notify} onWithdraw={() => onWithdraw(detail)} onBack={onBack} onWork={onWork} />}
        </div>
      </>
    );
  }
  return (
    <>
      <Bar {...(lot ? { house: lot.house } : { icon: <Gavel size={24} /> })} title={lot?.title ?? t("Auction", "المزاد")} fact={lot && <span dir="auto">{l(lot.house.name)}</span>}
        back={<Button kind="quiet" className="back" aria-label={t("Back to all auctions", "العودة إلى كل المزادات")} icon={<ChevronLeft size={18} />} onClick={onBack}><span>{t("Auctions", "المزادات")}</span></Button>}>
        {tabs}
      </Bar>
      {body}
    </>
  );
}

/** What there is to bid on, under the house's own banner and its clock. */
function Brief({ lot, now, skew, client, notify, onZero }: {
  lot: AuctionDetail; now: number; skew: number; client: EmployeeClient; notify: Notify; onZero: () => void;
}) {
  const { t, l, date } = useText();
  const running = lot.state === "open";
  const from = Date.parse(lot.opens_at) - skew, to = Date.parse(lot.closes_at) - skew;
  return (
    <div className="bid-brief raised">
      <div className="lot-stage cloth" style={{ background: houseFill(lot.house) }}>
        {running
          ? <Countdown to={Date.parse(lot.closes_at)} skew={skew} soonHours={lot.closing_soon_hours} onZero={onZero} big />
          : <span className="countdown is-closed is-big"><span className="countdown-label">{lot.state === "cancelled" ? t("Cancelled", "أُلغي المزاد") : t("Closed", "أُغلق")}</span></span>}
        {running && <span className="hero-line"><TimeLine from={from} to={to} fill="var(--art-gold)" /></span>}
        {lot.bidder_count !== null && <Envelopes count={lot.bidder_count} mine={lot.my_bid !== null && lot.my_bid.state !== "withdrawn"} onRostrum />}
      </div>
      <dl className="facts">
        <div><dt>{t("Points", "النقاط")}</dt><dd><PointsRange min={lot.min_points} max={lot.max_points} /></dd></div>
        <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{lot.deadline ? date(lot.deadline) : t("None", "دون موعد")}
          {lot.deadline && <small>{asksDeadline(lot) ? t("You may propose another date", "يمكنك اقتراح موعد آخر") : t("Fixed", "ثابت")}</small>}</dd></div>
        {lot.start_date && <div><dt>{t("Start date", "تاريخ البدء")}</dt><dd>{date(lot.start_date)}</dd></div>}
        {lot.estimated_minutes !== null && <div><dt>{t("Estimate", "التقدير")}</dt><dd>{l(duration(lot.estimated_minutes * 60))}</dd></div>}
        {lot.priority && <div><dt>{t("Priority", "الأولوية")}</dt><dd>{l(PRIORITY_NAMES[lot.priority])}</dd></div>}
      </dl>
      {lot.description ? <p className="lead task-text" dir="auto">{lot.description}</p> : <p className="hint">{t("The manager gave no description.", "لا يوجد وصف لهذه المهمة.")}</p>}
      {lot.labels.length > 0 && <div className="row">{lot.labels.map((label) => <Badge key={label}><span dir="auto">{label}</span></Badge>)}</div>}
      {lot.metrics.length > 0 && <div className="brief-part"><h3><Gauge size={18} />{t("How the manager rates it", "تقييم المهمة")}</h3><MetricBars metrics={lot.metrics} /></div>}
      {lot.checklist.length > 0 && (
        <div className="brief-part"><h3><ListChecks size={18} />{t("Steps in the work", "خطوات العمل")}</h3>
          <ul className="brief-steps">{lot.checklist.map((step, index) => <li key={`${index}${step}`}><Check size={16} /><span dir="auto">{step}</span></li>)}</ul></div>
      )}
      {lot.attachments.length > 0 && (
        <div className="brief-part"><h3><Paperclip size={18} />{t("Files", "الملفات")}</h3>
          <FileList files={lot.attachments} house={lot.house} notify={notify} open={(file) => client.openAuctionFile(lot.task_id, file.id, file.file_name)} /></div>
      )}
      {!isShut(lot, now) && (
        <p className="hint">{lot.bidder_count === null
          ? t("Bids are sealed. Nobody taking part sees another person's bid.", "العروض مغلقة، ولا يرى أي مشارك عرض غيره.")
          : t("You see how many people are bidding, never who they are or what they offered. They see the same about you.", "يظهر لك عدد المتقدمين فقط دون أسمائهم أو عروضهم، ولا يظهر لهم عنك أكثر من ذلك.")}</p>
      )}
    </div>
  );
}

function PageLoading() {
  const { t } = useText();
  return (
    <div className="bid-layout" aria-busy="true" role="status">
      <span className="sr">{t("Loading the auction", "جارٍ تحميل المزاد")}</span>
      <div className="bid-brief raised"><Skeleton style={{ height: 190, margin: "calc(var(--s5) * -1) calc(var(--s5) * -1) 0", borderRadius: "20px 20px 0 0" }} /><Skeleton style={{ height: 60 }} /><Skeleton style={{ width: "95%" }} /><Skeleton style={{ width: "70%" }} /></div>
      <div className="slip"><Skeleton style={{ width: 110, height: 24, justifySelf: "center" }} /><Skeleton style={{ height: 88, borderRadius: 12 }} /><Skeleton style={{ height: 44 }} /><Skeleton style={{ height: 110 }} /><Skeleton style={{ height: 42 }} /></div>
    </div>
  );
}
