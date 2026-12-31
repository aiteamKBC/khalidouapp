import { useEffect, useRef, useState } from "react";
import { Envelope } from "../kit/auction";
import { Art, type ArtName } from "../kit/art";
import { useText } from "../kit/i18n";
import { ArrowRight } from "../kit/icons";
import { Button, type Notice } from "../kit/kit";
import { figure, useUnits } from "../kit/lots";
import type { Standing } from "../model/auctions";
import type { AuctionDetail, EmployeeClient, Name } from "../model/types";
import { BidContents } from "./BidContents";
import { FileList } from "./FileList";

type Shown = Exclude<Standing, "bid" | "banned">;
const SAY: Record<Shown, { art: ArtName; title: Name; body: Name }> = {
  sealed: {
    art: "envelope",
    title: { en: "Your bid is sealed", ar: "أُغلق عرضك" },
    body: {
      en: "Only the house managers and company admins can open it. You will be told the result either way.",
      ar: "لا يفتحه إلا إدارة الدار وإدارة الشركة. ستصلك النتيجة في كل الأحوال.",
    },
  },
  waiting: {
    art: "scroll",
    title: {
      en: "Bidding is closed. The result is on its way.",
      ar: "أُغلق المزاد والنتيجة في الطريق",
    },
    body: {
      en: "A manager is choosing now. You will be told the result either way.",
      ar: "الاختيار الآن لدى إدارة الدار. ستصلك النتيجة في كل الأحوال.",
    },
  },
  won: {
    art: "laurel",
    title: { en: "You won this task", ar: "فزت بهذه المهمة" },
    body: {
      en: "It is in your work now, for the points you asked for.",
      ar: "أصبحت المهمة ضمن أعمالك بالنقاط التي طلبتها.",
    },
  },
  lost: {
    art: "flag",
    title: { en: "Your bid was not chosen this time", ar: "لم يُختر عرضك هذه المرة" },
    body: {
      en: "The auction has ended. Other tasks are open for your next bid.",
      ar: "انتهى المزاد. توجد مهام أخرى لعرضك القادم.",
    },
  },
  cancelled: {
    art: "torn",
    title: { en: "This auction was cancelled", ar: "أُلغي هذا المزاد" },
    body: {
      en: "No bid was chosen. If the task is published again, you get a notification.",
      ar: "لم يُختر أي عرض. إذا نُشرت المهمة من جديد فسيصلك إشعار.",
    },
  },
  withdrawn: {
    art: "envelope",
    title: { en: "You withdrew from this auction", ar: "سُحب عرضك من هذا المزاد" },
    body: {
      en: "A withdrawn bid cannot be replaced. You can still bid on other tasks.",
      ar: "لا يمكن استبدال عرض بعد سحبه. ما زال التقديم على مهام أخرى متاحًا لك.",
    },
  },
  withdrew_before: {
    art: "envelope",
    title: { en: "You withdrew from this task before", ar: "سبق سحب عرضك على هذه المهمة" },
    body: {
      en: "After withdrawing, nobody can bid on the same task again, even in a new auction. Other tasks are still open to you.",
      ar: "بعد السحب لا يمكن التقديم على المهمة نفسها مرة أخرى حتى في مزاد جديد. المهام الأخرى ما زالت متاحة لك.",
    },
  },
  closed: {
    art: "gavel",
    title: { en: "Bidding is closed", ar: "انتهى استقبال العروض" },
    body: { en: "This auction takes no more bids.", ar: "لم يعد هذا المزاد يستقبل العروض." },
  },
};

/** The reader's own bid and what became of it. Nothing here says anything about another bid. */
export function OwnBid({
  lot,
  at,
  fresh,
  client,
  notify,
  onWithdraw,
  onBack,
  onWork,
}: {
  lot: AuctionDetail;
  at: Shown;
  /** Sent a moment ago, so the envelope is seen closing. */
  fresh: boolean;
  client: EmployeeClient;
  notify: (notice: Omit<Notice, "id">) => void;
  onWithdraw: () => Promise<boolean>;
  onBack: () => void;
  /** Null: what they won are tasks of their own, cut from this one. */
  onWork: (taskId: string | null) => void;
}) {
  const { t, l, dateTime, count, points } = useText();
  const units = useUnits();
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // The form that had the focus is gone; the heading says what happened.
  useEffect(() => {
    if (fresh) title.current?.focus();
  }, [fresh]);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  const { bid } = lot;
  const { art, title: heading, body } = SAY[at];
  // Part of a task: what they got, in their own numbers, and nothing about the rest.
  const wonParts = bid?.parts?.filter((part) => part.won).length ?? 0;
  const pieces =
    at !== "won" || !bid
      ? null
      : bid.won_units !== null
        ? t(`You won ${units(bid.won_units, lot.unit)}`, `فزت بـ ${units(bid.won_units, lot.unit)}`)
        : bid.parts
          ? t(
              `You won ${count(wonParts, ["part", "parts"], ["", "", "", ""])}`,
              `فزت بـ ${count(wonParts, ["", ""], ["جزء واحد", "جزأين", "أجزاء", "جزءًا"])}`,
            )
          : null;
  const paper = bid ? figure(bid.points) : "";
  const withdraw = async () => {
    if (leaving) return;
    setLeaving(true);
    const done = await onWithdraw();
    setLeaving(false);
    setAsking(false);
    requestAnimationFrame(() => (done ? title : opener).current?.focus());
  };
  return (
    <div className={`slip slip-sealed is-${at}`}>
      {at === "sealed" && bid ? (
        <div className={`seal-scene${fresh ? "" : " is-still"}`} aria-hidden="true">
          <span className="seal-paper">
            <span
              className="num"
              style={paper.length > 4 ? { fontSize: 200 / paper.length } : undefined}
            >
              {paper}
            </span>
          </span>
          <Envelope mine className="seal-envelope" />
        </div>
      ) : (
        <span className="slip-art">
          <Art name={art} size={at === "won" ? 168 : 132} />
        </span>
      )}
      <h2 ref={title} tabIndex={-1}>
        {pieces ?? l(heading)}
      </h2>
      <p>
        {pieces && bid?.won_points != null
          ? t(
              `This is in your work now, for ${points(bid.won_points)}.`,
              `أصبح ذلك ضمن أعمالك مقابل ${points(bid.won_points)}.`,
            )
          : l(body)}
      </p>
      {at === "won" && (
        <Button
          kind="solid"
          className="btn-wide"
          onClick={() => onWork(pieces ? null : lot.task_id)}
        >
          {t("Open the work", "فتح المهمة في أعمالي")}
          <ArrowRight size={16} className="flip" />
        </Button>
      )}
      {bid && (
        <BidContents
          lot={lot}
          bid={bid}
          total={bid.points}
          decided={at === "won"}
          files={
            bid.files.length > 0 && (
              <FileList
                files={bid.files}
                house={lot.house}
                notify={notify}
                open={(file) => client.openBidFile(lot.task_id, file.id, file.file_name)}
              />
            )
          }
        >
          <div>
            <dt>{t("Sent", "أُرسل")}</dt>
            <dd>{dateTime(bid.sent_at)}</dd>
          </div>
          {bid.withdrawn_at && (
            <div>
              <dt>{t("Withdrawn", "سُحب")}</dt>
              <dd>{dateTime(bid.withdrawn_at)}</dd>
            </div>
          )}
        </BidContents>
      )}
      {at === "sealed" &&
        (lot.can_withdraw ? (
          asking ? (
            <div className="confirm" role="group" aria-labelledby="ah-withdraw">
              <p id="ah-withdraw">
                {t(
                  "Withdraw this bid? You will not be able to bid on this task again, even if it is published again.",
                  "هل تريد سحب العرض؟ لن يمكنك التقديم على هذه المهمة مرة أخرى حتى لو نُشرت من جديد.",
                )}
              </p>
              <div className="row">
                <Button kind="danger" aria-disabled={leaving} onClick={() => void withdraw()}>
                  {leaving ? t("Withdrawing…", "جارٍ السحب…") : t("Withdraw my bid", "سحب عرضي")}
                </Button>
                <button
                  ref={keep}
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    if (leaving) return;
                    setAsking(false);
                    requestAnimationFrame(() => opener.current?.focus());
                  }}
                >
                  {t("Keep my bid", "الإبقاء على عرضي")}
                </button>
              </div>
            </div>
          ) : (
            <button
              ref={opener}
              type="button"
              className="btn btn-quiet"
              onClick={() => setAsking(true)}
            >
              {t("Withdraw", "سحب العرض")}
            </button>
          )
        ) : (
          <p className="hint">
            {t("Bids in this house cannot be withdrawn.", "لا تسمح هذه الدار بسحب العروض.")}
          </p>
        ))}
      {(at === "lost" ||
        at === "cancelled" ||
        at === "withdrawn" ||
        at === "withdrew_before" ||
        at === "closed") && (
        <Button kind="solid" onClick={onBack}>
          {t("See open auctions", "المزادات المفتوحة")}
        </Button>
      )}
    </div>
  );
}
