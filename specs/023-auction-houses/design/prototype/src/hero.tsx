import { useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { Art, type ArtName } from "./art";
import type { TeamId } from "./data";
import { useText } from "./i18n";
import { Crest, type ArmsMap } from "./kit";

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A figure that counts up to its value once, and again when the value changes. */
export function Count({ value, suffix = "" }: { value: number; suffix?: string }) {
  const [shown, setShown] = useState(() => (calm() ? value : 0));
  useEffect(() => {
    if (calm()) return setShown(value);
    let frame = 0;
    const from = shown, begin = performance.now();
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
  /* Whole numbers while it rolls, then exactly the figure that will be posted. */
  return <span className="count num"><span aria-hidden="true">{text(shown === value ? value : Math.round(shown))}</span><span className="sr">{text(value)}</span></span>;
}

/**
 * The great banner that opens every screen: hung from the top edge, lit from above, with the company
 * horse on both sides as supporters. `stage` swaps the pointed hem for a floor (leaderboard).
 */
export function Hero({ title, sub, art, crest, crestArms, back, children, stage, low }: {
  title: ReactNode; sub?: ReactNode; art?: ArtName; crest?: TeamId[]; crestArms?: ArmsMap; back?: ReactNode; children?: ReactNode; stage?: boolean; low?: boolean;
}) {
  return (
    <header className={`hero${stage ? " is-stage" : ""}${low ? " is-low" : ""}`}>
      <div className="hero-cloth">
        <span className="hero-horse is-start" aria-hidden="true" /><span className="hero-horse is-end" aria-hidden="true" />
        {back && <div className="hero-back">{back}</div>}
        <div className="hero-body">
          {crest && <span className="hero-crest"><Crest teams={crest} size={low ? 58 : 74} rim="#fff" {...(crestArms ? { arms: crestArms } : {})} /></span>}
          {art && <Art name={art} size={low ? 100 : 124} />}
          <h1 dir="auto">{title}</h1>
          {sub && <p className="hero-sub">{sub}</p>}
          {children}
        </div>
      </div>
    </header>
  );
}

/** Working screens: one line, so the content starts near the top. */
export function Bar({ crest, icon, title, fact, back, children }: { children?: ReactNode; crest?: TeamId[]; icon?: ReactNode; title: ReactNode; fact?: ReactNode; back?: ReactNode }) {
  return (
    <header className="ah-bar"><div className="ah-bar-in">{back}
      {crest ? <Crest teams={crest} size={30} rim="#fff" /> : icon && <span className="ah-bar-icon" aria-hidden="true">{icon}</span>}
      <h1 dir="auto">{title}</h1>{fact && <span className="ah-bar-fact">{fact}</span>}{children}</div></header>
  );
}

/** Crests are how a person picks a house, a team or a settings level, everywhere. */
export function CrestWall<V extends string>({ label, value, onChange, items, arms }: {
  label: string; value: V; onChange: (value: V) => void; arms?: ArmsMap;
  items: { value: V; teams: TeamId[]; name: string; sub?: string; icon?: ReactNode }[];
}) {
  return (
    <div className="crest-wall" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.value} type="button" aria-pressed={item.value === value} onClick={() => onChange(item.value)}>
          {item.icon ?? <Crest teams={item.teams} size={42} rim="#fff" {...(arms ? { arms } : {})} />}<strong>{item.name}</strong>{item.sub && <small>{item.sub}</small>}
        </button>
      ))}
    </div>
  );
}

export function Delta({ by, suffix = "", than }: { by: number; suffix?: string; than?: string }) {
  const { t } = useText();
  const Icon = by > 0 ? ArrowUp : by < 0 ? ArrowDown : ArrowRight;
  return (
    <span className={`delta ${by > 0 ? "is-up" : by < 0 ? "is-down" : ""}`}><Icon size={14} aria-hidden="true" />
      <span className="sr">{by > 0 ? t("Up", "ارتفاع") : by < 0 ? t("Down", "انخفاض") : ""}</span>
      {by === 0 ? t("No change", "بلا تغيير") : <bdi className="num">{Math.abs(by)}{suffix}</bdi>}{than && <small>{than}</small>}</span>
  );
}
export function Tile({ icon, label, value, suffix, children }: { icon: ReactNode; label: string; value: number; suffix?: string; children?: ReactNode }) {
  return <div className="tile"><span className="tile-icon" aria-hidden="true">{icon}</span><span className="tile-label">{label}</span><strong><Count value={value} {...(suffix ? { suffix } : {})} /></strong>{children}</div>;
}
/** Figures that sit inside a hero. */
export const HeroStats = ({ items }: { items: { label: string; value: number; live?: boolean }[] }) => (
  <dl className="hero-stats">{items.map((item) => <div key={item.label} className={item.live ? "is-live" : ""}><dt>{item.label}</dt><dd><Count value={item.value} /></dd></div>)}</dl>
);
