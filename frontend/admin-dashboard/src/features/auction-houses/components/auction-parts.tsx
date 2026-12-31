import { useEffect, useRef } from "react";
import { useText } from "../kit/i18n";
import { clock, useNow } from "../kit/kit";
import { HOUR } from "../model/compare";
import { addPoints } from "../model/lots";
import type { Comparison } from "../model/types";
import "./auction.css";

/** A running clock. `offset` corrects a wrong computer clock, `soonHours` is the house's own rule for when it
 *  lights up, and `onEnd` runs once, just after the time has really passed. */
export function Clock({
  to,
  soonHours,
  offset = 0,
  onEnd,
  big,
}: {
  to: number;
  soonHours: number;
  offset?: number;
  onEnd?: () => void;
  big?: boolean;
}) {
  const { t, lang, dateTime } = useText();
  const left = to - offset - useNow();
  const running = useRef(false);
  useEffect(() => {
    if (left > 0) running.current = true;
    else if (running.current && left <= -1000) {
      running.current = false;
      onEnd?.();
    }
  }, [left, onEnd]);
  const state =
    left <= 0 ? "closed" : left < HOUR ? "last" : left < soonHours * HOUR ? "soon" : "calm";
  const label =
    state === "closed"
      ? t("Closed", "أُغلق")
      : state === "last"
        ? t("Last hour", "الساعة الأخيرة")
        : state === "soon"
          ? t("Closing soon", "يُغلق قريبًا")
          : t("Closes in", "يُغلق خلال");
  return (
    <span
      className={`countdown is-${state} ${big ? "is-big" : "is-plate"}`}
      title={dateTime(new Date(to))}
    >
      <span className="countdown-label">{label}</span>
      {state !== "closed" && <Ticking text={clock(left, lang)} whole={left >= 24 * HOUR} />}
    </span>
  );
}
/** Only the digits that change move. Arabic day and hour letters join, so a longer time stays in one piece. */
function Ticking({ text, whole }: { text: string; whole: boolean }) {
  const { lang } = useText();
  if (whole && lang === "ar") return <span className="num">{text}</span>;
  return (
    <span className="num" dir="ltr">
      <span aria-hidden="true" className="ticker">
        {[...text].map((ch, i) => (
          <span key={`${i}${ch}`}>{ch === " " ? "\u00a0" : ch}</span>
        ))}
      </span>
      <span className="sr">{text}</span>
    </span>
  );
}

/** One closed envelope for each bid, up to six drawn, with the number written. Null: this house keeps the
 *  number from the reader. */
export function Envelopes({ count }: { count: number | null }) {
  const text = useText();
  if (count === null)
    return (
      <span className="envelopes">
        <span>{text.t("Number of bids is hidden", "عدد العروض مخفي")}</span>
      </span>
    );
  return (
    <span className="envelopes">
      <span className="envelope-row" aria-hidden="true">
        {Array.from({ length: Math.min(count, 6) }, (_, i) => (
          <span key={i} className="envelope">
            <svg viewBox="0 0 28 20">
              <path d="M1 2 L14 12 L27 2" />
              <circle cx="14" cy="11.5" r="3.4" />
            </svg>
          </span>
        ))}
        {count === 0 && <span className="envelope is-ghost" />}
      </span>
      <span>
        {count === 0
          ? text.t("No bids yet", "لا توجد عروض بعد")
          : text.count(
              count,
              ["sealed bid", "sealed bids"],
              ["عرض واحد مغلق", "عرضان مغلقان", "عروض مغلقة", "عرضًا مغلقًا"],
            )}
      </span>
    </span>
  );
}

/** The range of a round: for one unit of a quantity, or the parts added up. */
export function RoundRange({ data }: { data: Pick<Comparison, "auction" | "lot"> }) {
  const { auction, lot } = data;
  if (lot?.kind !== "split")
    return (
      <PointsRange min={auction.min_points} max={auction.max_points} each={lot?.kind === "bulk"} />
    );
  const end = (values: (number | null)[]) =>
    values.some((one) => one === null) ? null : addPoints(values as number[]);
  return (
    <PointsRange
      min={end(lot.parts.map((part) => part.min_points))}
      max={end(lot.parts.map((part) => part.max_points))}
    />
  );
}

/** The agreed limits. A house may use one of them, both or neither. */
export function PointsRange({
  min,
  max,
  each,
}: {
  min: number | null;
  max: number | null;
  /** For one unit of many. */ each?: boolean;
}) {
  const { t } = useText();
  // the price of one unit is often under a point: two decimals keep both ends the same length
  const cents = each && [min, max].some((n) => n !== null && !Number.isInteger(n));
  const show = (n: number | null) =>
    n?.toLocaleString("en-GB", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
  if (min === null && max === null)
    return (
      <span className="range is-open">
        {each
          ? t("Any number of points each", "أي عدد من النقاط للوحدة")
          : t("Any number of points", "أي عدد من النقاط")}
      </span>
    );
  return (
    <span className="range">
      {min === null || max === null ? (
        <>
          <small>{min === null ? t("up to", "حتى") : t("from", "من")}</small>
          <bdi className="num" dir="ltr">
            {show(min ?? max)}
          </bdi>
        </>
      ) : (
        <bdi className="num" dir="ltr">
          {show(min)}
          {min !== max && (
            <>
              <i>–</i>
              {show(max)}
            </>
          )}
        </bdi>
      )}
      <small>{each ? t("points each", "نقطة للوحدة") : t("points", "نقطة")}</small>
    </span>
  );
}
