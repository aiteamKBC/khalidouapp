import { useEffect, useState, type ReactNode } from "react";
import { Art, type ArtName } from "./art";
import type { Badge } from "./arms";
import { Crest } from "./kit";

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A figure that counts up to its value once, and again when the value changes. */
export function Count({ value, suffix = "" }: { value: number; suffix?: string }) {
  const [shown, setShown] = useState(() => (calm() ? value : 0));
  useEffect(() => {
    if (calm()) return setShown(value);
    let frame = 0;
    const from = shown,
      begin = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - begin) / 900);
      setShown(from + (value - from) * (1 - (1 - k) ** 4));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // Restart only when the target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const text = (n: number) => `${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}${suffix}`;
  // Whole numbers while it rolls, then the exact figure: 16.5 points are never shown as 17.
  return (
    <span className="count num">
      <span aria-hidden="true">{text(shown === value ? value : Math.round(shown))}</span>
      <span className="sr">{text(value)}</span>
    </span>
  );
}

/** The great banner. Only the house list, the leaderboard and statistics use it; working screens use Bar. */
/** `stage` swaps the pointed hem for a floor to stand on. `top` holds the way to other views, for hosts without a menu. */
export function Hero({
  title,
  sub,
  art,
  stage,
  top,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  art?: ArtName;
  stage?: boolean;
  top?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className={`hero${stage ? " is-stage" : ""}`}>
      <div className="hero-cloth">
        <span className="hero-horse is-start" aria-hidden="true" />
        <span className="hero-horse is-end" aria-hidden="true" />
        {top && <div className="hero-top">{top}</div>}
        <div className="hero-body">
          {art && <Art name={art} size={124} />}
          <h1>{title}</h1>
          {sub && <p className="hero-sub">{sub}</p>}
          {children}
        </div>
      </div>
    </header>
  );
}

/** The one-line header of every working screen: at most 64px high, content directly under it. */
export function Bar({
  house,
  icon,
  title,
  fact,
  back,
  children,
}: {
  house?: Badge;
  icon?: ReactNode;
  title: ReactNode;
  fact?: ReactNode;
  back?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="ah-bar">
      <div className="ah-bar-in">
        {back}
        {house ? (
          <Crest house={house} size={32} rim="#fff" />
        ) : (
          icon && (
            <span className="ah-bar-icon" aria-hidden="true">
              {icon}
            </span>
          )
        )}
        <h1 dir="auto" title={typeof title === "string" ? title : undefined}>
          {title}
        </h1>
        {fact && <span className="ah-bar-fact">{fact}</span>}
        {children && <div className="ah-bar-actions">{children}</div>}
      </div>
    </header>
  );
}

/** Crests are how a person picks a house, a team or a settings level, everywhere. */
export function CrestWall<V extends string>({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: V;
  onChange: (value: V) => void;
  items: { value: V; house: Badge; name: string; sub?: string; icon?: ReactNode }[];
}) {
  return (
    <div className="crest-wall" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={item.value === value}
          onClick={() => onChange(item.value)}
        >
          {item.icon ?? <Crest house={item.house} size={42} rim="#fff" />}
          <strong title={item.name}>{item.name}</strong>
          {item.sub && <small>{item.sub}</small>}
        </button>
      ))}
    </div>
  );
}

/** Figures that sit inside a hero. */
export const HeroStats = ({
  items,
}: {
  items: { label: string; value: number; live?: boolean }[];
}) => (
  <dl className="hero-stats">
    {items.map((item) => (
      <div key={item.label} className={item.live ? "is-live" : ""}>
        <dt>{item.label}</dt>
        <dd>
          <Count value={item.value} />
        </dd>
      </div>
    ))}
  </dl>
);
