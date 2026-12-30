/** Sealed envelopes and the points range: the auction's own vocabulary, for any screen that shows a round. */
import { useText } from "./i18n";
import { Crest } from "./kit";
import type { HouseBadge } from "../model/types";
import "./auctions.css";

export const Envelope = ({ mine, className = "" }: { mine?: boolean; className?: string }) => (
  <span className={`envelope${mine ? " is-mine" : ""} ${className}`}>
    <svg viewBox="0 0 28 20" aria-hidden="true">
      <path d="M1 2 L14 12 L27 2" />
      <circle cx="14" cy="11.5" r="3.4" />
    </svg>
  </span>
);

/** One closed envelope per bidder. It shows how many people compete and nothing else. */
export function Envelopes({
  count,
  mine,
  onRostrum,
}: {
  count: number;
  mine?: boolean;
  onRostrum?: boolean;
}) {
  const text = useText();
  const label =
    count === 0
      ? text.t("No bids yet", "لا توجد عروض بعد")
      : text.count(
          count,
          ["sealed bid", "sealed bids"],
          ["عرض واحد مغلق", "عرضان مغلقان", "عروض مغلقة", "عرضًا مغلقًا"],
        );
  return (
    <span className={`envelopes${onRostrum ? " on-rostrum" : ""}`}>
      <span className="envelope-row" aria-hidden="true">
        {Array.from({ length: Math.min(count, 6) }, (_, i) => (
          <Envelope key={i} mine={Boolean(mine) && i === 0} />
        ))}
        {count === 0 && <span className="envelope is-ghost" />}
      </span>
      <span>
        {label}
        {mine && count > 0 && text.t(", yours included", "، منها عرضك")}
      </span>
    </span>
  );
}

/** Either end may be missing when the house does not use it. `each`: for one unit of a quantity. */
export function PointsRange({
  min,
  max,
  each,
}: {
  min: number | null;
  max: number | null;
  each?: boolean;
}) {
  const { t } = useText();
  const show = (n: number) => (each ? n.toFixed(2) : n.toLocaleString("en-GB"));
  if (min === null && max === null)
    return (
      <span className="range is-open">
        {each
          ? t("Any points each", "نقاط الوحدة مفتوحة")
          : t("Any number of points", "عدد النقاط مفتوح")}
      </span>
    );
  const word = <small>{each ? t("points each", "نقطة للوحدة") : t("points", "نقطة")}</small>;
  if (min === null || max === null || min === max)
    return (
      <span className="range">
        {min === null ? (
          <small>{t("Up to", "حتى")}</small>
        ) : (
          max === null && <small>{t("From", "من")}</small>
        )}
        <bdi className="num" dir="ltr">
          {show((min ?? max)!)}
        </bdi>
        {word}
      </span>
    );
  return (
    <span className="range">
      <bdi className="num" dir="ltr">
        {show(min)}
        <i>–</i>
        {show(max)}
      </bdi>
      {word}
    </span>
  );
}

/** The house filter in a bar: "All", then one crest per house. An empty value means all of them. */
export function HouseSwitch({
  houses,
  value,
  onChange,
  least = 2,
}: {
  houses: HouseBadge[];
  value: string;
  onChange: (id: string) => void;
  /** From how many houses there is something to choose. My work has a board to open even for one. */
  least?: number;
}) {
  const { t, l } = useText();
  if (houses.length < least) return null;
  return (
    <div className="house-switch" role="group" aria-label={t("Choose a house", "اختيار الدار")}>
      <button
        type="button"
        className="is-all"
        aria-pressed={value === ""}
        onClick={() => onChange("")}
      >
        {t("All", "الكل")}
      </button>
      {houses.map((one) => (
        <button
          key={one.id}
          type="button"
          aria-pressed={one.id === value}
          title={l(one.name)}
          aria-label={l(one.name)}
          onClick={() => onChange(one.id)}
        >
          <Crest house={one} size={24} rim="#fff" />
        </button>
      ))}
    </div>
  );
}
