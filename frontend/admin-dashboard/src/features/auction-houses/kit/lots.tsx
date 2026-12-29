/** Bulk and split tasks as drawn things: the roll of cloth, its parts, the large number, and the line on a card.
 *  The dashboard, the portal and the tracker all use these. */
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { paint } from "./arms";
import { PointsRange } from "./auction";
import { useText } from "./i18n";
import { Check, Layers, Plus, Ruler } from "./icons";
import { Face } from "./kit";
import { latinNumber } from "../model/points";
import type { CardLot, LotPart, Name, OpenPart, Person } from "../model/types";
import "./lots.css";

export const figure = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
/** "300 photos", in the reader's language. */
export function useUnits() {
  const { l } = useText();
  return (n: number, unit: Name | null) => (unit ? `${figure(n)} ${l(unit)}` : figure(n));
}
const dyeOf = (who: Pick<Person, "arms">) =>
  ({ "--p": who.arms ? paint(who.arms) : "var(--house-navy)" }) as CSSProperties;

/* ---------- the roll: every unit of a bulk task is a length of one cloth ---------- */

export type Length = { who: Pick<Person, "id" | "name" | "arms" | "avatar_url">; units: number };
/** Each person's length is cut and dyed; the bare cloth is what nobody has taken. `lots` marks where the rest
 *  will be cut. `mine` is a bidder's own view: it says how many there are, never how many are left. */
export function Roll({
  total,
  cuts,
  unit,
  lots,
  low,
  mine,
}: {
  total: number;
  cuts: Length[];
  unit: Name | null;
  lots?: number[] | undefined;
  low?: boolean;
  mine?: boolean;
}) {
  const { t, l } = useText();
  const units = useUnits();
  const left = Math.max(0, total - cuts.reduce((sum, one) => sum + one.units, 0));
  const all = t(`of ${units(total, unit)}`, `من ${units(total, unit)}`);
  return (
    <div
      className={`roll${low ? " is-low" : ""}`}
      role="img"
      aria-label={[
        ...cuts.map((one) => `${one.who.name}: ${units(one.units, unit)}`),
        mine ? all : t(`${units(left, unit)} not taken`, `${units(left, unit)} لم يأخذها أحد`),
      ].join(t("; ", "؛ "))}
    >
      <div className="roll-cloth">
        {cuts.map((one, i) => (
          <div
            key={`${one.who.id}-${i}`}
            className="length cloth"
            style={{ flexGrow: one.units, ...dyeOf(one.who) }}
          >
            <Face who={one.who} size={low ? 24 : 32} />
            <b className="num">{figure(one.units)}</b>
          </div>
        ))}
        {left > 0 &&
          (lots?.length ? (
            lots.map((size, i) => (
              <div key={i} className="length is-bare is-lot" style={{ flexGrow: size }}>
                <b className="num">{figure(size)}</b>
              </div>
            ))
          ) : (
            <div className="length is-bare" style={{ flexGrow: left }}>
              {mine ? (
                <span>{all}</span>
              ) : (
                <>
                  <b className="num">{figure(left)}</b>
                  <span>{cuts.length ? t("left", "متبقٍّ") : unit && l(unit)}</span>
                </>
              )}
            </div>
          ))}
      </div>
      {!low && (
        <div className="roll-tape num" aria-hidden="true">
          <span>0</span>
          <span>{figure(total / 2)}</span>
          <span>{figure(total)}</span>
        </div>
      )}
    </div>
  );
}

/* ---------- one number, large enough to be the point of the form ---------- */

/** `value` null is an empty box. Whatever is typed is kept as typed; it is judged when the person leaves it, and
 *  never quietly changed. `max` null means no limit, and then there is no slider. */
export function Dial({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  name,
  small,
  slide,
  error,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min: number;
  max: number | null;
  step?: number;
  /** Names the buttons when several dials share a label. */
  name?: string;
  small?: boolean;
  slide?: boolean;
  /** From the form or the server; shown in place of the range. */
  error?: string | undefined;
}) {
  const { t } = useText();
  const id = useId();
  const places = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const show = (n: number) => (places === 2 ? n.toFixed(2) : String(n));
  const [typed, setTyped] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const outside = value === null || value < min || (max !== null && value > max);
  const bad = Boolean(error) || (left && outside);
  const put = (n: number) => {
    setTyped(null);
    onChange(Math.round(Math.max(min, max === null ? n : Math.min(max, n)) * 100) / 100);
  };
  const now = value ?? min;
  const range =
    max === null
      ? t(`Enter ${show(min)} or more.`, `أدخل ${show(min)} أو أكثر.`)
      : t(
          `Enter a number from ${show(min)} to ${places === 2 ? show(max) : figure(max)}.`,
          `أدخل رقمًا من ${show(min)} إلى ${places === 2 ? show(max) : figure(max)}.`,
        );
  return (
    <div className={`dial${small ? " is-small" : ""}`}>
      <label htmlFor={id} className={small ? "sr" : ""}>
        {name ? `${label}: ${name}` : label}
      </label>
      <div className="stepper">
        <button
          type="button"
          aria-label={t(`Less: ${name ?? label}`, `أقل: ${name ?? label}`)}
          disabled={now <= min}
          onClick={() => put(now - step)}
        >
          −
        </button>
        <input
          id={id}
          className="num"
          inputMode={places ? "decimal" : "numeric"}
          dir="ltr"
          value={typed ?? (value === null ? "" : show(value))}
          aria-invalid={bad}
          aria-describedby={`${id}-n`}
          onFocus={() => setLeft(false)}
          onBlur={() => {
            setLeft(true);
            setTyped(null);
          }}
          onChange={(event) => {
            const raw = latinNumber(event.target.value).replace(places ? /[^\d.]/g : /\D/g, "");
            setTyped(raw);
            onChange(
              raw === "" || Number.isNaN(Number(raw)) ? null : Math.round(Number(raw) * 100) / 100,
            );
          }}
        />
        <button
          type="button"
          aria-label={t(`More: ${name ?? label}`, `أكثر: ${name ?? label}`)}
          disabled={max !== null && now >= max}
          onClick={() => put(now + step)}
        >
          +
        </button>
      </div>
      {slide && max !== null && max > min && (
        <input
          type="range"
          aria-label={name ? `${label}: ${name}` : label}
          min={min}
          max={max}
          step={step}
          value={Math.max(min, Math.min(max, now))}
          onChange={(event) => put(Number(event.target.value))}
        />
      )}
      <p
        id={`${id}-n`}
        className={bad ? "field-error" : "range-ends"}
        role={bad ? "alert" : undefined}
      >
        {bad ? (
          (error ?? range)
        ) : (
          <>
            <span>
              {t("Lowest ", "الأدنى ")}
              <bdi>{show(min)}</bdi>
            </span>
            {max !== null && (
              <span>
                {t("Highest ", "الأقصى ")}
                <bdi>{places === 2 ? show(max) : figure(max)}</bdi>
              </span>
            )}
          </>
        )}
      </p>
    </div>
  );
}

/* ---------- the panels: a split task is one cloth cut into parts ---------- */

/** `who` dyes the panel. Under it go the bids, or the points box of a bidder. */
export function Panel({
  part,
  who,
  points,
  children,
  pick,
}: {
  part: LotPart | OpenPart;
  who?: Pick<Person, "name" | "arms" | "avatar_url"> | null | undefined;
  points?: number | null | undefined;
  children?: ReactNode;
  pick?: { on: boolean; toggle: () => void } | undefined;
}) {
  const { t, date } = useText();
  // On the cloth itself, so white text always gets the darker step of the colour.
  const look = {
    className: `panel-cloth${who ? " cloth" : ""}`,
    ...(who ? { style: dyeOf(who) } : {}),
  };
  const head = (
    <>
      <span className="panel-n num">{part.n}</span>
      <strong dir="auto">{part.title}</strong>
      {who ? (
        <span className="panel-who">
          <Face who={who} size={28} />
          {points != null && <b className="num">{figure(points)}</b>}
        </span>
      ) : (
        "min_points" in part && <PointsRange min={part.min_points} max={part.max_points} />
      )}
      {part.deadline && (
        <small>
          {t("Due ", "التسليم ")}
          {date(part.deadline)}
        </small>
      )}
    </>
  );
  return (
    <section className={`panel${who ? " is-dyed" : ""}`}>
      {pick ? (
        <button type="button" {...look} aria-pressed={pick.on} onClick={pick.toggle}>
          {head}
          <span className="panel-tick" aria-hidden="true">
            {pick.on ? <Check size={17} /> : <Plus size={17} />}
          </span>
        </button>
      ) : (
        <div {...look}>{head}</div>
      )}
      {children && <div className="panel-body">{children}</div>}
    </section>
  );
}
/** `sewn` closes the gaps, because the whole task goes to one person. */
export const Panels = ({ sewn, children }: { sewn?: boolean; children: ReactNode }) => (
  <div className={`panels${sewn ? " is-sewn" : ""}`}>{children}</div>
);

/** How a card says that a task is bulk, split, or one piece of either. */
export function KindLine({
  lot,
}: {
  lot: Pick<CardLot, "kind" | "units" | "unit" | "parts" | "from"> | null;
}) {
  const { t, count } = useText();
  const units = useUnits();
  if (!lot) return null;
  const { from } = lot;
  if (from) {
    const piece =
      lot.units !== null
        ? units(lot.units, lot.unit)
        : from.n !== null && from.of !== null
          ? t(`Part ${from.n} of ${from.of}`, `الجزء ${from.n} من ${from.of}`)
          : null;
    return (
      <span className="kind-line is-piece">
        {piece && <span>{piece}</span>}
        {/* A quantity keeps the name of its task; a part has its own. */}
        <small dir="auto">
          {from.units === null
            ? from.title
            : t(`of ${units(from.units, lot.unit)}`, `من ${units(from.units, lot.unit)}`)}
        </small>
      </span>
    );
  }
  if (lot.units !== null)
    return (
      <span className="kind-line">
        <Ruler size={15} />
        {units(lot.units, lot.unit)}
      </span>
    );
  if (lot.parts !== null)
    return (
      <span className="kind-line">
        <Layers size={15} />
        {count(lot.parts, ["part", "parts"], ["جزء واحد", "جزءان", "أجزاء", "جزءًا"])}
      </span>
    );
  return null;
}

/** Beside a bid whose deadline could be negotiated: the date they would deliver, and how far it is from the one asked for. */
export function Proposed({ asked, wish }: { asked: string | null; wish: string | null }) {
  const { t, date, count } = useText();
  const day = wish ?? asked;
  if (!day) return null;
  const shift = wish && asked ? Math.round((Date.parse(wish) - Date.parse(asked)) / 86_400_000) : 0;
  const days = count(Math.abs(shift), ["day", "days"], ["يوم", "يومين", "أيام", "يومًا"]);
  return (
    <span className={`due-chip${shift > 0 ? " is-later" : shift < 0 ? " is-sooner" : ""}`}>
      {date(day)}
      {shift !== 0 && (
        <b>
          {shift > 0
            ? t(`${days} later`, `بعد الموعد بـ ${days}`)
            : t(`${days} sooner`, `قبل الموعد بـ ${days}`)}
        </b>
      )}
    </span>
  );
}
