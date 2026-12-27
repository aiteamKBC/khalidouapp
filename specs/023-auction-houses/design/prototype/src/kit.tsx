import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type CSSProperties, type ReactNode,
} from "react";
import { X } from "lucide-react";
import { SHAPES, defaultArms, type Arms } from "./arms";
import { TEAMS, TEAM_IDS, person, type TeamId } from "./data";
import { useText, type Lang } from "./i18n";
import { Art, type ArtName } from "./art";

export function useNow(every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

export function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/* ---------- crest: a house's arms are its teams' arms on one shield ---------- */

const SHIELD = "M50 3 C62 11 78 16 93 18 L93 62 C93 88 72 106 50 117 C28 106 7 88 7 62 L7 18 C22 16 38 11 50 3Z";
/** Team arms are data chosen by an admin; the store replaces this map when they change. */
export type ArmsMap = Record<TeamId, Arms>;
export const ArmsContext = createContext<ArmsMap>(
  Object.fromEntries(TEAM_IDS.map((id, n) => [id, defaultArms(n)])) as ArmsMap);
export const paint = (arms: Arms) => `var(--arms-${arms.color})`;

export function Crest({ teams, size = 40, rim = "var(--ah-surface)", label, arms: preview }: {
  teams: TeamId[]; size?: number; rim?: string; label?: string; arms?: ArmsMap;
}) {
  const saved = useContext(ArmsContext);
  const arms = preview ?? saved;
  const id = useId();
  const company = teams.length === 0 || teams.length > 4;
  const cells: [number, number, number, number][] =
    teams.length === 1 ? [[0, 0, 100, 120]]
    : teams.length === 2 ? [[0, 0, 50, 120], [50, 0, 50, 120]]
    : teams.length === 3 ? [[0, 0, 50, 58], [50, 0, 50, 58], [0, 58, 100, 62]]
    : [[0, 0, 50, 58], [50, 0, 50, 58], [0, 58, 50, 62], [50, 58, 50, 62]];
  return (
    <svg className="crest" width={size} height={size * 1.2} viewBox="0 0 100 120"
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs><clipPath id={id}><path d={SHIELD} /></clipPath><linearGradient id={`${id}-l`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.3" /><stop offset="0.45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#0c0424" stopOpacity="0.3" /></linearGradient></defs>
      <g clipPath={`url(#${id})`}>
        {company ? (
          <>
            <rect width="100" height="120" fill="var(--house-navy)" />
            <foreignObject x="20" y="16" width="62" height="92"><div className="crest-horse" /></foreignObject>
          </>
        ) : teams.map((team, i) => {
          const [x, y, w, h] = cells[i]!;
          return (
            <svg key={team} x={x} y={y} width={w} height={h} viewBox="0 0 100 120" preserveAspectRatio="none">
              <rect width="100" height="120" fill={paint(arms[team])} />
              <path d={SHAPES[arms[team].shape]} fill="#fff" />
            </svg>
          );
        })}
        <rect width="100" height="120" fill={`url(#${id}-l)`} />
      </g>
      <path d={SHIELD} fill="none" stroke={rim} strokeWidth="5" />
    </svg>
  );
}

/** Bar and banner fill for a house: one colour per team, in crest order. */
export function useHouseFill() {
  const arms = useContext(ArmsContext);
  return (teams: TeamId[], direction = "to bottom") => {
    if (teams.length === 0 || teams.length > 4) return "var(--house-navy)";
    if (teams.length === 1) return paint(arms[teams[0]!]);
    const step = 100 / teams.length;
    return `linear-gradient(${direction}, ${teams
      .map((team, i) => `${paint(arms[team])} ${i * step}% ${(i + 1) * step}%`).join(", ")})`;
  };
}

export function TeamNames({ teams }: { teams: TeamId[] }) {
  const { l, t } = useText();
  if (teams.length > 4) return <>{t("Every team", "كل الفرق")}</>;
  return <>{teams.map((team) => l(TEAMS[team].name)).join(t(", ", "، "))}</>;
}

/* ---------- people ---------- */

export function Face({ id, size = 32 }: { id: string; size?: number }) {
  const { l } = useText();
  const arms = useContext(ArmsContext);
  const who = person(id);
  const name = l(who.name);
  const letters = name.split(" ").map((part) => part[0]).slice(0, 2).join("\u200c");
  return (
    <span className="face" style={{ width: size, height: size, fontSize: size * 0.38, background: paint(arms[who.team]) }} aria-hidden="true">
      {letters}
    </span>
  );
}
export function Who({ id, sub }: { id: string; sub?: ReactNode }) {
  const { l } = useText();
  return (
    <span className="who">
      <Face id={id} />
      <span><strong>{l(person(id).name)}</strong>{sub && <small>{sub}</small>}</span>
    </span>
  );
}

export function usePersonFill() {
  const arms = useContext(ArmsContext);
  return (id: string) => paint(arms[person(id).team]);
}

/* ---------- controls ---------- */

export function Button({ kind = "plain", icon, children, className = "", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "solid" | "plain" | "quiet" | "danger"; icon?: ReactNode }) {
  return <button type="button" className={`btn btn-${kind} ${className}`} {...rest}>{icon}{children}</button>;
}

export function Choice<V extends string>({ label, value, options, onChange, small }: {
  label: string; value: V; options: { value: V; label: ReactNode }[]; onChange: (value: V) => void; small?: boolean;
}) {
  return (
    <div className={`choice${small ? " choice-small" : ""}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label, name }: { on: boolean; onChange: (on: boolean) => void; label: string; name?: string }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" aria-label={name} checked={on} onChange={(event) => onChange(event.target.checked)} />
      <span aria-hidden="true" />{label}
    </label>
  );
}

export function Field({ label, hint, error, children }: {
  label: string; hint?: ReactNode; error?: string | undefined; children: (id: string, describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, `${id}-note`)}
      {(error ?? hint) && <p id={`${id}-note`} className={error ? "field-error" : "field-hint"} role={error ? "alert" : undefined}>{error ?? hint}</p>}
    </div>
  );
}

/* ---------- auction vocabulary ---------- */

export function clock(left: number, lang: "en" | "ar") {
  const s = Math.max(0, Math.floor(left / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d) return lang === "ar" ? `${d}ي ${h}س` : `${d}d ${h}h`;
  return `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
export type Urgency = "calm" | "soon" | "last" | "closed";
export const urgency = (left: number): Urgency =>
  left <= 0 ? "closed" : left < 3_600_000 ? "last" : left < 6 * 3_600_000 ? "soon" : "calm";

/** Only the digits that change move, so a glance shows the clock is alive. */
const Ticker = ({ text }: { text: string }) => (
  <><span aria-hidden="true" className="ticker">{[...text].map((ch, i) => <span key={`${i}${ch}`}>{ch === " " ? "\u00a0" : ch}</span>)}</span><span className="sr">{text}</span></>
);
/** Arabic day and hour letters join, so that form stays in one piece. */
const digits = (left: number, lang: Lang) => (left >= 86_400_000 && lang === "ar" ? clock(left, lang) : <Ticker text={clock(left, lang)} />);

export function Countdown({ to, big, plate }: { to: number; big?: boolean; plate?: boolean }) {
  const { lang, t, dateTime } = useText();
  const left = to - useNow();
  const state = urgency(left);
  return (
    <span className={`countdown is-${state}${big ? " is-big" : ""}${plate ? " is-plate" : ""}`} title={dateTime(new Date(to))}>
      <span className="countdown-label">
        {state === "closed" ? t("Closed", "أُغلق") : state === "last" ? t("Last hour", "الساعة الأخيرة") : t("Closes in", "يُغلق خلال")}
      </span>
      {state !== "closed" && <span className="num" dir={left < 86_400_000 ? "ltr" : undefined}>{digits(left, lang)}</span>}
    </span>
  );
}
export function TimeLine({ from, to, fill }: { from: number; to: number; fill: string }) {
  const now = useNow(5000);
  const left = Math.max(0, Math.min(1, (to - now) / (to - from)));
  return <span className="timeline" aria-hidden="true"><span style={{ width: `${left * 100}%`, background: fill }} /></span>;
}

/** One closed envelope per bidder. It says how many, and nothing else. */
export function Envelopes({ count, mine, onRostrum }: { count: number; mine?: boolean; onRostrum?: boolean }) {
  const text = useText();
  const label = count === 0
    ? text.t("No bids yet", "لا توجد عروض بعد")
    : text.count(count, ["sealed bid", "sealed bids"], ["عرض واحد مغلق", "عرضان مغلقان", "عروض مغلقة", "عرضًا مغلقًا"]);
  return (
    <span className={`envelopes${onRostrum ? " on-rostrum" : ""}`}>
      <span className="envelope-row" aria-hidden="true">
        {Array.from({ length: Math.min(count, 6) }, (_, i) => <Envelope key={i} mine={Boolean(mine) && i === 0} />)}
        {count === 0 && <span className="envelope is-ghost" />}
      </span>
      <span>{label}{mine && text.t(", yours included", "، منها عرضك")}</span>
    </span>
  );
}
export const Envelope = ({ mine, className = "" }: { mine?: boolean; className?: string }) => (
  <span className={`envelope${mine ? " is-mine" : ""} ${className}`}>
    <svg viewBox="0 0 28 20" aria-hidden="true"><path d="M1 2 L14 12 L27 2" /><circle cx="14" cy="11.5" r="3.4" /></svg>
  </span>
);

export function PointsRange({ min, max, each }: { min: number; max: number; each?: boolean }) {
  const { t } = useText();
  return (
    <span className="range">
      <bdi className="num" dir="ltr">{each ? min.toFixed(2) : min}<i>–</i>{each ? max.toFixed(2) : max}</bdi><small>{each ? t("points each", "نقطة للوحدة") : t("points", "نقطة")}</small>
    </span>
  );
}

export type Tone = "good" | "warn" | "bad" | "info" | "quiet";
export const Badge = ({ tone = "quiet", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) => (
  <span className={`badge is-${tone}`}>{icon}{children}</span>
);

export function MetricBars({ metrics }: { metrics: { name: { en: string; ar: string }; score: number }[] }) {
  const { l, t } = useText();
  return (
    <dl className="metrics">
      {metrics.map((metric) => (
        <div key={metric.name.en}>
          <dt>{l(metric.name)}</dt>
          <dd aria-label={t(`${metric.score} out of 10`, `${metric.score} من 10`)}>
            <span className="pips" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} data-on={i < metric.score || undefined} />)}</span>
            <span className="num">{metric.score}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- states ---------- */

export const Empty = ({ title, children, action, art }: { title: string; children: ReactNode; action?: ReactNode; art: ArtName }) => (
  <div className="empty"><Art name={art} size={184} /><h3>{title}</h3><p>{children}</p>{action}</div>
);
export const Skeleton = ({ style }: { style?: CSSProperties }) => <span className="skeleton" style={style} aria-hidden="true" />;

export type Notice = { id: number; title: string; body: string; teams: TeamId[]; go?: () => void };
export function Toasts({ items, onDismiss }: { items: Notice[]; onDismiss: (id: number) => void }) {
  const { t } = useText();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <div className="toast" key={item.id}>
          <Crest teams={item.teams} size={30} rim="transparent" />
          <div><strong>{item.title}</strong><p>{item.body}</p></div>
          <div className="toast-actions">
            {item.go && <Button kind="quiet" onClick={() => { item.go?.(); onDismiss(item.id); }}>{t("Open", "افتح")}</Button>}
            <Button kind="quiet" onClick={() => onDismiss(item.id)}>{t("Dismiss", "إخفاء")}</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A centred pop-up with its own scrolling. A native dialog: focus stays inside, Escape closes it. */
export function Popup({ title, teams, onClose, children }: { title: string; teams: TeamId[]; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressed = useRef(false);
  const { t } = useText();
  const houseFill = useHouseFill();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    // Closing by any route, a removed dialog included, gives focus back to what opened it.
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={ref} className="popup" aria-label={title} onClose={onClose}
      onPointerDown={(event) => { pressed.current = event.target === ref.current; }}
      onClick={(event) => { if (pressed.current && event.target === ref.current) ref.current?.close(); }}>
      <header className="popup-head"><div className="cloth" style={{ background: houseFill(teams, "105deg") }}><Crest teams={teams} size={54} rim="#fff" /><h2 dir="auto">{title}</h2></div>
        <button type="button" className="popup-x" aria-label={t("Close", "إغلاق")} onClick={() => ref.current?.close()}><X size={20} /></button></header>
      <div className="popup-body" data-lenis-prevent="">{children}</div>
    </dialog>
  );
}

/* ---------- names typed by an admin or a manager ---------- */

/** Each typed name has an English and an Arabic version. The second is optional: one version serves both languages. */
export type Name = { en: string; ar: string };
export const said = (name: Name, lang: Lang) => name[lang].trim() || name[lang === "en" ? "ar" : "en"].trim();
export function NameInputs({ value, onChange, label, invalid }: { value: Name; onChange: (value: Name) => void; label: string; invalid?: boolean }) {
  const { t } = useText();
  return (
    <span className="names" role="group" aria-label={label}>
      <label><span>English</span><input className="input" dir="ltr" lang="en" aria-invalid={invalid} value={value.en} placeholder={value.ar && t(`Shows ${value.ar}`, `يظهر ${value.ar}`)} onChange={(e) => onChange({ ...value, en: e.target.value })} /></label>
      <label dir="rtl"><span>العربية</span><input className="input" dir="rtl" lang="ar" aria-invalid={invalid} value={value.ar} placeholder={value.en && t(`Shows ${value.en}`, `يظهر ${value.en}`)} onChange={(e) => onChange({ ...value, ar: e.target.value })} /></label>
    </span>
  );
}
