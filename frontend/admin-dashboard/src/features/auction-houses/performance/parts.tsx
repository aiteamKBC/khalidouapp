import type { CSSProperties, ReactNode } from "react";
import { Branch } from "../kit/art";
import { Count } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, RefreshCw } from "../kit/icons";
import { Button, Choice, Crest } from "../kit/kit";
import { figure } from "../kit/lots";
import { around, monthName, type Asked } from "../model/performance";
import type { HouseBadge, Name, PeriodInfo } from "../model/types";
import "./performance.css";

/** What a page of this feature needs to be read. `busy`: another month or house is on its way, and the old numbers
 *  still stand there. */
export type Loaded<T> = {
  data: T | null;
  trouble: Name | null;
  busy: boolean;
  onRetry: () => void;
};
/** The month and the house a page is about. `everyHouse`: this reader may see all of them as one. */
export type Chosen = {
  period: Asked | null;
  onPeriod: (period: Asked) => void;
  houseId: string | null;
  everyHouse: boolean;
  onHouse: (houseId: string | null) => void;
};

/* ---------- drawings of the stage ---------- */
export const Medal = ({ place, size = 58 }: { place: 1 | 2 | 3; size?: number }) => (
  <svg
    className={`medal is-${place}`}
    width={size}
    height={size * 1.3}
    viewBox="0 0 60 78"
    aria-hidden="true"
  >
    <path d="M14 0 H28 L36 30 H22Z" fill="var(--art-pop)" />
    <path d="M46 0 H32 L24 30 H38Z" fill="var(--medal-ribbon)" />
    <circle cx="30" cy="50" r="26" fill="var(--metal-3)" />
    <circle cx="30" cy="48.500" r="25" fill="var(--metal-2)" />
    <circle cx="30" cy="48.500" r="19.500" fill="var(--metal-1)" />
    <path
      d="M14 40 A18 18 0 0 1 36 31"
      fill="none"
      stroke="#fff"
      strokeWidth="3"
      strokeLinecap="round"
      opacity="0.85"
    />
    <text x="30" y="58" textAnchor="middle" className="num">
      {place}
    </text>
  </svg>
);
export const Crown = () => (
  <svg className="crown" width="54" height="36" viewBox="0 0 54 36" aria-hidden="true">
    <path d="M4 9 L15 19 L27 3 L39 19 L50 9 L45 31 H9Z" fill="var(--art-gold)" />
    <path d="M9 31 H45 V35 H9Z" fill="var(--art-gold-2)" />
    <circle cx="4" cy="8" r="3.500" fill="var(--art-gold)" />
    <circle cx="27" cy="4" r="4" fill="var(--art-pop)" />
    <circle cx="50" cy="8" r="3.500" fill="var(--art-gold)" />
  </svg>
);
export const Wreath = () => (
  <svg className="wreath" viewBox="24 16 112 96" aria-hidden="true">
    <Branch />
    <Branch flip />
  </svg>
);
const PAPER = ["var(--art-gold)", "#f25a94", "#8f7bff", "#3fd0a0", "#fff"];
export const Confetti = () => (
  <span className="confetti" aria-hidden="true">
    {Array.from({ length: 46 }, (_, i) => (
      <i
        key={i}
        style={
          {
            "--x": `${(i * 37) % 100}%`,
            "--d": `${(i * 53) % 900}ms`,
            "--t": `${1900 + ((i * 71) % 1300)}ms`,
            "--r": `${(i * 97) % 360}deg`,
            "--c": PAPER[i % 5],
          } as CSSProperties
        }
      />
    ))}
  </span>
);

/* ---------- figures ---------- */
/** The change since the month before, in words as well as in colour. */
export function Delta({ by, than }: { by: number; than?: string }) {
  const { t } = useText();
  const Mark = by > 0 ? ArrowUp : by < 0 ? ArrowDown : ArrowRight;
  return (
    <span className={`delta ${by > 0 ? "is-up" : by < 0 ? "is-down" : ""}`}>
      {by !== 0 && <Mark size={14} />}
      <span className="sr">{by > 0 ? t("Up", "ارتفاع") : by < 0 ? t("Down", "انخفاض") : ""}</span>
      {by === 0 ? t("No change", "بلا تغيير") : <bdi className="num">{figure(Math.abs(by))}</bdi>}
      {than && <small>{than}</small>}
    </span>
  );
}
/** A number, or words where a number would mislead. */
export function Tile({
  icon,
  label,
  value,
  children,
}: {
  icon: ReactNode;
  label: string;
  value: number | string;
  children?: ReactNode;
}) {
  return (
    <div className="tile">
      <span className="tile-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="tile-label">{label}</span>
      <strong>
        {typeof value === "number" ? (
          <Count value={value} />
        ) : (
          <span className="count num">{value}</span>
        )}
      </strong>
      {children}
    </div>
  );
}

/* ---------- the month and the house ---------- */
const FEW = 3;
export function Periods({
  info,
  houses,
  period,
  onPeriod,
  houseId,
  everyHouse,
  onHouse,
}: Chosen & { info: PeriodInfo | null; houses: HouseBadge[] }) {
  const { t, l, lang } = useText();
  const shown: Asked | null = period ?? info?.now ?? null;
  const { before, after } = info && shown ? around(shown, info) : { before: null, after: null };
  const all = shown === "all";
  const company = t("All houses", "كل الدور");
  return (
    <div className="filters">
      <div className="month" role="group" aria-label={t("Month", "الشهر")}>
        {!all && (
          <button
            type="button"
            aria-label={
              before
                ? t(`Show ${monthName(before, lang)}`, `عرض ${monthName(before, lang)}`)
                : t("No earlier month", "لا يوجد شهر سابق")
            }
            disabled={!before}
            onClick={() => before && onPeriod(before)}
          >
            <ChevronLeft size={18} className="flip" />
          </button>
        )}
        <strong aria-live="polite">
          {shown === null ? "\u00a0" : all ? t("All time", "كل الأوقات") : monthName(shown, lang)}
        </strong>
        {!all && (
          <button
            type="button"
            aria-label={
              after
                ? t(`Show ${monthName(after, lang)}`, `عرض ${monthName(after, lang)}`)
                : t("No later month", "لا يوجد شهر لاحق")
            }
            disabled={!after}
            onClick={() => after && onPeriod(after)}
          >
            <ChevronRight size={18} className="flip" />
          </button>
        )}
      </div>
      <Choice
        label={t("Period", "الفترة")}
        value={all ? "all" : "month"}
        onChange={(next) => {
          if (next === "all") onPeriod("all");
          else if (all && info) onPeriod(info.now);
        }}
        options={[
          { value: "month", label: t("By month", "حسب الشهر") },
          { value: "all", label: t("All time", "كل الأوقات") },
        ]}
      />
      {houses.length > 1 &&
        (houses.length <= FEW ? (
          <Choice
            label={t("House", "الدار")}
            value={houseId ?? ""}
            onChange={(id) => onHouse(id || null)}
            options={[
              ...(everyHouse ? [{ value: "", label: company }] : []),
              ...houses.map((one) => ({
                value: one.id,
                label: (
                  <>
                    <Crest house={one} size={18} rim="#fff" />
                    {l(one.name)}
                  </>
                ),
              })),
            ]}
          />
        ) : (
          <select
            className="input house-pick"
            aria-label={t("House", "الدار")}
            value={houseId ?? ""}
            onChange={(event) => onHouse(event.target.value || null)}
          >
            {everyHouse && <option value="">{company}</option>}
            {houses.map((one) => (
              <option key={one.id} value={one.id}>
                {l(one.name)}
              </option>
            ))}
          </select>
        ))}
    </div>
  );
}

/** Old numbers stay readable when a refresh fails; this says that they are old. */
export function Stale({ trouble, onRetry }: { trouble: Name; onRetry: () => void }) {
  const { t, l } = useText();
  return (
    <p className="performance-stale" role="alert">
      {l(trouble)}
      <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>
        {t("Try again", "حاول مرة أخرى")}
      </Button>
    </p>
  );
}
