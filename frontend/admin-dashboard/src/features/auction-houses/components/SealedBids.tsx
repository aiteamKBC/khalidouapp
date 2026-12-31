import { useState } from "react";
import { Lock, Mail } from "../kit/icons";
import { useText } from "../kit/i18n";
import { explain } from "../model/messages";
import type { Comparison } from "../model/types";
import { useAuctionActions, useRefreshAuction } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";

/** For a manager who may still bid: what is inside stays closed until they choose reading over bidding. */
export function SealedBids({
  data,
  open,
  onRead,
}: {
  data: Comparison;
  open: boolean;
  onRead: () => void;
}) {
  const { t, l, count } = useText();
  const { notify } = useAuction();
  const refresh = useRefreshAuction();
  const actions = useAuctionActions(data.task.id);
  const [error, setError] = useState<string>();
  const busy = actions.open.isPending;
  const sent = data.bid_count;
  const read = async () => {
    if (busy) return;
    setError(undefined);
    try {
      await actions.open.mutateAsync();
      onRead();
      notify({
        title: t("Bids opened", "فُتحت العروض"),
        body: t(
          "You can compare them now. You can no longer bid on this task.",
          "يمكنك المقارنة بينها الآن، ولم يعد بإمكانك التقديم على هذه المهمة.",
        ),
        house: data.house,
      });
    } catch (caught) {
      setError(l(explain(caught)));
      refresh(data.task.id);
    }
  };
  return (
    <section className="sealed" aria-labelledby="sealed-title">
      <div className="sealed-pile" aria-hidden="true">
        {Array.from({ length: Math.max(1, Math.min(sent ?? 3, 7)) }, (_, i) => (
          <span key={i} className="envelope">
            <svg viewBox="0 0 28 20">
              <path d="M1 2 L14 12 L27 2" />
              <circle cx="14" cy="11.5" r="3.4" />
            </svg>
          </span>
        ))}
      </div>
      <h2 id="sealed-title">
        {sent === 0
          ? t("No bids yet", "لا توجد عروض بعد")
          : sent === null
            ? t("The bids are sealed", "العروض مغلقة")
            : count(
                sent,
                ["bid, still sealed", "bids, still sealed"],
                [
                  "عرض واحد ما زال مغلقًا",
                  "عرضان ما زالا مغلقين",
                  "عروض ما زالت مغلقة",
                  "عرضًا ما زال مغلقًا",
                ],
              )}
      </h2>
      <p>
        {open
          ? t(
              "You may bid on this task yourself, so the bids stay closed to you. Send your bid from your employee account, or read the bids here and decide who wins. You cannot do both.",
              "يمكنك التقديم على هذه المهمة بنفسك، لذلك تبقى العروض مغلقة أمامك. أرسل عرضك من حسابك كموظف، أو اقرأ العروض هنا واختر الفائز. لا يمكن الجمع بين الأمرين.",
            )
          : t(
              "This auction takes no bids now, but it can open again and you could bid then. So the bids stay closed to you until you choose to read them.",
              "لا يستقبل هذا المزاد عروضًا الآن، لكن قد يُفتح من جديد ويمكنك التقديم حينها. لذلك تبقى العروض مغلقة أمامك حتى تختار قراءتها.",
            )}
      </p>
      <button
        type="button"
        className="btn btn-solid sealed-read"
        aria-disabled={busy}
        aria-busy={busy}
        onClick={() => void read()}
      >
        <Mail size={18} />
        <span>
          <strong>
            {busy ? t("Opening the bids", "جارٍ فتح العروض") : t("Read the bids", "اقرأ العروض")}
          </strong>
          <small>
            {t("Ends your chance to bid on this task", "ينهي فرصتك في التقديم على هذه المهمة")}
          </small>
        </span>
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** For a manager who has bid here: they see their own bid only. */
export function BidderNote() {
  const { t } = useText();
  return (
    <p className="bidder-note">
      <Lock size={17} />
      {t(
        "You bid on this task, so another manager or an admin decides. You see only your own bid.",
        "لديك عرض على هذه المهمة، لذلك يتخذ القرار مدير آخر أو أحد المسؤولين. يظهر لك عرضك فقط.",
      )}
    </p>
  );
}
