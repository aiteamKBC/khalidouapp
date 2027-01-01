import { BidChanges, TeamReplies } from "./TeamBid";
import { Breakdown } from "../kit/Execution";
import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { ChevronLeft, Gavel, RefreshCw } from "../kit/icons";
import { Bar } from "../kit/hero";
import { Button, Countdown, Empty, Failed, Skeleton, type Notice } from "../kit/kit";
import { fitDraft, isShut, newDraft, standing, type Draft, type Refusal } from "../model/auctions";
import type {
  AuctionDetail,
  AuctionLot,
  EmployeeClient,
  Kind,
  Name,
  Standing,
} from "../model/types";
import { BidForm } from "./BidForm";
import { Brief, KindBrief } from "./Brief";
import { OwnBid } from "./OwnBid";
import { StandingNote } from "./StandingNote";

type Notify = (notice: Omit<Notice, "id">) => void;

/** One auction: the task on one side, the reader's own bid on the other. */
export function AuctionPage({
  lot,
  detail,
  skew,
  client,
  notify,
  trouble,
  onRetry,
  draft,
  onDraft,
  restored,
  onDiscard,
  sending,
  blocked,
  justSealed,
  strikes,
  onSend,
  onWithdraw,
  onBack,
  onWork,
  onZero,
  tabs,
}: {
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
  /** The reader's own strikes. Null when there are none, or they are not known. */
  strikes: Standing | null;
  onSend: (lot: AuctionDetail, draft: Draft) => Promise<Refusal | null>;
  onWithdraw: (lot: AuctionDetail) => Promise<boolean>;
  onBack: () => void;
  onWork: (taskId: string | null) => void;
  onZero: () => void;
  tabs: ReactNode;
}) {
  const { t, l } = useText();
  const now = Date.now() + skew;
  const kind = lot?.kind ?? "single";
  let body: ReactNode;
  if (trouble?.gone) {
    const over = lot && isShut(lot, now);
    body = (
      <Empty
        art="torn"
        title={
          over
            ? t("This auction has closed", "أُغلق هذا المزاد")
            : t("This auction is no longer available to you", "لم يعد هذا المزاد متاحًا لك")
        }
        action={
          <Button kind="solid" onClick={onBack}>
            {t("See open auctions", "المزادات المفتوحة")}
          </Button>
        }
      >
        {over
          ? t(
              "After closing, only people who sent a bid can still open it.",
              "بعد الإغلاق لا يُفتح المزاد إلا لمن أرسل عرضًا فيه.",
            )
          : l(trouble.text)}
      </Empty>
    );
  } else if (!detail) {
    body = trouble ? (
      <Failed message={l(trouble.text)} onRetry={onRetry} />
    ) : (
      <PageLoading kind={kind} />
    );
  } else {
    const at = standing(detail, now),
      writing = at === "bid" || sending;
    const slip = writing ? (
      <BidForm
        client={client}
        lot={detail}
        today={now}
        draft={(draft && fitDraft(draft, detail)) ?? newDraft(detail)}
        onDraft={onDraft}
        restored={restored}
        onDiscard={onDiscard}
        sending={sending}
        blocked={blocked}
        onSend={(ready) => onSend(detail, ready)}
      />
    ) : at === "banned" ? (
      <StandingNote standing={strikes} at="slip" kept={Boolean(draft && fitDraft(draft, detail))} />
    ) : (
      <OwnBid
        lot={detail}
        at={at as Exclude<typeof at, "bid" | "banned">}
        fresh={justSealed}
        client={client}
        notify={notify}
        onWithdraw={() => onWithdraw(detail)}
        onBack={onBack}
        onWork={onWork}
      />
    );
    body = (
      <>
        {trouble && (
          <p className="work-stale" role="status">
            {t(
              "This could not be refreshed. You are seeing the last copy.",
              "تعذّر التحديث. ما تراه هو آخر نسخة.",
            )}
            <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>
              {t("Try again", "إعادة المحاولة")}
            </Button>
          </p>
        )}
        {kind === "single" ? (
          <div className="bid-layout">
            <Brief
              lot={detail}
              now={now}
              skew={skew}
              client={client}
              notify={notify}
              onZero={onZero}
              writing={writing}
            />
            <div>
              {detail.invitations?.length ? (
                <TeamReplies key={detail.task_id} lot={detail} client={client} refresh={onRetry} />
              ) : null}
              {detail.bid && <Breakdown team={detail} total={detail.bid.points} />}
              {detail.bid && (
                <BidChanges key={detail.task_id} lot={detail} client={client} refresh={onRetry} />
              )}
              {!detail.invitations?.some((i) => i.state === "accepted") && slip}
            </div>
          </div>
        ) : (
          <div
            className={`kind-layout${writing && kind === "split" ? " is-wide" : ""}${writing && detail.parts.length > 4 ? " is-many" : ""}`}
          >
            {slip}
            <KindBrief lot={detail} now={now} client={client} notify={notify} writing={writing} />
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <Bar
        {...(lot ? { house: lot.house } : { icon: <Gavel size={24} /> })}
        title={lot?.title ?? t("Auction", "المزاد")}
        fact={
          lot &&
          (kind !== "single" && !isShut(lot, now) ? (
            <Countdown
              to={Date.parse(lot.closes_at)}
              skew={skew}
              soonHours={lot.closing_soon_hours}
              onZero={onZero}
            />
          ) : (
            <span dir="auto">{l(lot.house.name)}</span>
          ))
        }
        back={
          <Button
            kind="quiet"
            className="back"
            aria-label={t("Back to all auctions", "العودة إلى كل المزادات")}
            icon={<ChevronLeft size={18} />}
            onClick={onBack}
          >
            <span>{t("Auctions", "المزادات")}</span>
          </Button>
        }
      >
        {tabs}
      </Bar>
      {body}
    </>
  );
}

function PageLoading({ kind }: { kind: Kind }) {
  const { t } = useText();
  if (kind !== "single")
    return (
      <div
        className={`kind-layout${kind === "split" ? " is-wide" : ""}`}
        aria-busy="true"
        role="status"
      >
        <span className="sr">{t("Loading the auction", "جارٍ تحميل المزاد")}</span>
        <div className="slip kind-slip">
          <Skeleton style={{ height: kind === "split" ? 148 : 66 }} />
          <Skeleton style={{ height: 110, borderRadius: 12 }} />
          <Skeleton style={{ height: 68, borderRadius: 14 }} />
          <Skeleton style={{ height: 96 }} />
        </div>
        <div className="kind-brief raised">
          <Skeleton style={{ height: 60 }} />
          <Skeleton style={{ height: 60 }} />
        </div>
      </div>
    );
  return (
    <div className="bid-layout" aria-busy="true" role="status">
      <span className="sr">{t("Loading the auction", "جارٍ تحميل المزاد")}</span>
      <div className="bid-brief raised">
        <Skeleton
          style={{
            height: 190,
            margin: "calc(var(--s5) * -1) calc(var(--s5) * -1) 0",
            borderRadius: "20px 20px 0 0",
          }}
        />
        <Skeleton style={{ height: 60 }} />
        <Skeleton style={{ width: "95%" }} />
        <Skeleton style={{ width: "70%" }} />
      </div>
      <div className="slip">
        <Skeleton style={{ width: 110, height: 24, justifySelf: "center" }} />
        <Skeleton style={{ height: 88, borderRadius: 12 }} />
        <Skeleton style={{ height: 44 }} />
        <Skeleton style={{ height: 110 }} />
        <Skeleton style={{ height: 42 }} />
      </div>
    </div>
  );
}
