import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { X } from "./icons";
import { Art, type ArtName } from "./art";
import { SHAPES, houseFill, isCompany, paint, type Badge as HouseLook } from "./arms";
import { LangContext, useText } from "./i18n";
import type { Lang, Name, Person } from "../model/types";
import "./tokens.css";
import "./kit.css";
import "./screens.css";

/** What someone has typed but not sent, by name. It lives as long as the screens do, so closing a pop-up loses nothing. */
const Unsent = createContext<Map<string, string> | null>(null);
export function useDraft(name: string) {
  const kept = useContext(Unsent);
  const [text, setText] = useState(() => kept?.get(name) ?? "");
  useEffect(() => {
    if (text) kept?.set(name, text);
    else kept?.delete(name);
  }, [kept, name, text]);
  return [text, setText] as const;
}

/** Every auction-house screen lives inside one of these. `dashboard` uses the dashboard's colours;
    otherwise the colours come from the employee's own palette (--k-*). */
export function AuctionRoot({
  lang,
  dark,
  dashboard,
  style,
  children,
}: {
  lang: Lang;
  dark: boolean;
  dashboard?: boolean;
  /** The reader's own palette. */ style?: CSSProperties;
  children: ReactNode;
}) {
  const [unsent] = useState(() => new Map<string, string>());
  return (
    <LangContext.Provider value={lang}>
      <Unsent.Provider value={unsent}>
        <div
          className={`ah ah-ground${dashboard ? " ah-dashboard" : ""}${dark ? " is-dark" : ""}`}
          lang={lang}
          dir={lang === "ar" ? "rtl" : "ltr"}
          style={style}
        >
          <div className="stage">{children}</div>
        </div>
      </Unsent.Provider>
    </LangContext.Provider>
  );
}

export function useNow(every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/* ---------- crest: a house's arms are its teams' arms on one shield ---------- */

const SHIELD =
  "M50 3 C62 11 78 16 93 18 L93 62 C93 88 72 106 50 117 C28 106 7 88 7 62 L7 18 C22 16 38 11 50 3Z";

export function Crest({
  house,
  size = 40,
  rim = "var(--ah-surface)",
  label,
}: {
  house: HouseLook;
  size?: number;
  rim?: string;
  label?: string;
}) {
  const id = useId();
  const teams = house.teams;
  const cells: [number, number, number, number][] =
    teams.length === 1
      ? [[0, 0, 100, 120]]
      : teams.length === 2
        ? [
            [0, 0, 50, 120],
            [50, 0, 50, 120],
          ]
        : teams.length === 3
          ? [
              [0, 0, 50, 58],
              [50, 0, 50, 58],
              [0, 58, 100, 62],
            ]
          : [
              [0, 0, 50, 58],
              [50, 0, 50, 58],
              [0, 58, 50, 62],
              [50, 58, 50, 62],
            ];
  return (
    <svg
      className="crest"
      width={size}
      height={size * 1.2}
      viewBox="0 0 100 120"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <clipPath id={id}>
          <path d={SHIELD} />
        </clipPath>
        <linearGradient id={`${id}-l`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.3" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#0c0424" stopOpacity="0.3" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${id})`}>
        {isCompany(house) ? (
          <>
            <rect width="100" height="120" fill="var(--house-navy)" />
            <foreignObject x="20" y="16" width="62" height="92">
              <div className="crest-horse" />
            </foreignObject>
          </>
        ) : (
          teams.map((team, i) => {
            const [x, y, w, h] = cells[i]!;
            return (
              <svg
                key={team.id}
                x={x}
                y={y}
                width={w}
                height={h}
                viewBox="0 0 100 120"
                preserveAspectRatio="none"
              >
                <rect width="100" height="120" fill={paint(team.arms)} />
                <path d={SHAPES[team.arms.shape]} fill="#fff" />
              </svg>
            );
          })
        )}
        <rect width="100" height="120" fill={`url(#${id}-l)`} />
      </g>
      <path d={SHIELD} fill="none" stroke={rim} strokeWidth="5" />
    </svg>
  );
}

export function TeamNames({ house }: { house: HouseLook }) {
  const { t } = useText();
  return (
    <>
      {isCompany(house)
        ? t("Every team", "كل الفرق")
        : house.teams.map((team) => team.name).join(t(", ", "، "))}
    </>
  );
}

/* ---------- people ---------- */

export function Face({
  who,
  size = 32,
}: {
  who: Pick<Person, "name" | "arms" | "avatar_url">;
  size?: number;
}) {
  // A zero-width non-joiner keeps two Arabic initials from joining into one shape.
  const letters = who.name
    .trim()
    .split(/\s+/)
    .map((part) => [...part][0])
    .slice(0, 2)
    .join("\u200c");
  const [broken, setBroken] = useState(false);
  return (
    <span
      className="face"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        background: who.arms ? paint(who.arms) : "var(--house-navy)",
      }}
      aria-hidden="true"
    >
      {who.avatar_url && !broken ? (
        <img
          src={who.avatar_url}
          alt=""
          width={size}
          height={size}
          onError={() => setBroken(true)}
        />
      ) : (
        letters
      )}
    </span>
  );
}
export function Who({ who, sub }: { who: Person; sub?: ReactNode }) {
  return (
    <span className="who">
      <Face who={who} />
      <span>
        <strong dir="auto">{who.name}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}

/* ---------- controls ---------- */

export function Button({
  kind = "plain",
  icon,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: "solid" | "plain" | "quiet" | "danger";
  icon?: ReactNode;
}) {
  return (
    <button type="button" className={`btn btn-${kind} ${className}`} {...rest}>
      {icon}
      {children}
    </button>
  );
}

export function Choice<V extends string>({
  label,
  value,
  options,
  onChange,
  small,
}: {
  label: string;
  value: V;
  options: { value: V; label: ReactNode }[];
  onChange: (value: V) => void;
  small?: boolean;
}) {
  return (
    <div className={`choice${small ? " choice-small" : ""}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  on,
  onChange,
  label,
  name,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  name?: string;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        role="switch"
        aria-label={name}
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span aria-hidden="true" />
      {label}
    </label>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (id: string, describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, `${id}-note`)}
      {(error ?? hint) && (
        <p
          id={`${id}-note`}
          className={error ? "field-error" : "field-hint"}
          role={error ? "alert" : undefined}
        >
          {error ?? hint}
        </p>
      )}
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
/** `soonHours` is the house's own rule for when a clock lights up. */
export const urgency = (left: number, soonHours = 6): Urgency =>
  left <= 0 ? "closed" : left < 3_600_000 ? "last" : left < soonHours * 3_600_000 ? "soon" : "calm";

/** Only the digits that change move, so a glance shows the clock is alive. */
const Ticker = ({ text }: { text: string }) => (
  <>
    <span aria-hidden="true" className="ticker">
      {[...text].map((ch, i) => (
        <span key={`${i}${ch}`}>{ch === " " ? "\u00a0" : ch}</span>
      ))}
    </span>
    <span className="sr">{text}</span>
  </>
);
/** Arabic day and hour letters join, so that form stays in one piece. */
const digits = (left: number, lang: Lang) =>
  left >= 86_400_000 && lang === "ar" ? clock(left, lang) : <Ticker text={clock(left, lang)} />;

/** `skew` is what to add to this computer's clock to get the server's. `onZero` runs once, when a running
 *  clock reaches its end. */
export function Countdown({
  to,
  big,
  plate,
  skew = 0,
  soonHours,
  onZero,
}: {
  to: number;
  big?: boolean;
  plate?: boolean;
  skew?: number;
  soonHours?: number;
  onZero?: () => void;
}) {
  const { lang, t, dateTime } = useText();
  const left = to - (useNow() + skew);
  const state = urgency(left, soonHours);
  const closed = state === "closed";
  const was = useRef(closed);
  useEffect(() => {
    if (closed && !was.current) onZero?.();
    was.current = closed;
  }, [closed, onZero]);
  return (
    <span
      className={`countdown is-${state}${big ? " is-big" : ""}${plate ? " is-plate" : ""}`}
      title={dateTime(new Date(to))}
    >
      <span className="countdown-label">
        {state === "closed"
          ? t("Closed", "أُغلق")
          : state === "last"
            ? t("Last hour", "الساعة الأخيرة")
            : t("Closes in", "يُغلق خلال")}
      </span>
      {state !== "closed" && (
        <span className="num" dir={left < 86_400_000 ? "ltr" : undefined}>
          {digits(left, lang)}
        </span>
      )}
    </span>
  );
}
export function TimeLine({ from, to, fill }: { from: number; to: number; fill: string }) {
  const now = useNow(5000);
  const left = Math.max(0, Math.min(1, (to - now) / (to - from)));
  return (
    <span className="timeline" aria-hidden="true">
      <span style={{ width: `${left * 100}%`, background: fill }} />
    </span>
  );
}

export type Tone = "good" | "warn" | "bad" | "info" | "quiet";
export const Badge = ({
  tone = "quiet",
  icon,
  children,
}: {
  tone?: Tone;
  icon?: ReactNode;
  children: ReactNode;
}) => (
  <span className={`badge is-${tone}`}>
    {icon}
    {children}
  </span>
);

export function MetricBars({ metrics }: { metrics: { id: string; name: Name; score: number }[] }) {
  const { l, t } = useText();
  return (
    <dl className="metrics">
      {metrics.map((metric) => (
        <div key={metric.id}>
          <dt>{l(metric.name)}</dt>
          <dd aria-label={t(`${metric.score} out of 10`, `${metric.score} من 10`)}>
            <span className="pips" aria-hidden="true">
              {Array.from({ length: 10 }, (_, i) => (
                <i key={i} data-on={i < metric.score || undefined} />
              ))}
            </span>
            <span className="num">{metric.score}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- states ---------- */

export const Empty = ({
  title,
  children,
  action,
  art,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  art: ArtName;
}) => (
  <div className="empty">
    <Art name={art} size={184} />
    <h2>{title}</h2>
    <p>{children}</p>
    {action}
  </div>
);
export const Skeleton = ({ style }: { style?: CSSProperties }) => (
  <span className="skeleton" style={style} aria-hidden="true" />
);
/** The one failure state: what went wrong, and a way to try again. */
export function Failed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useText();
  return (
    <div role="alert">
      <Empty
        art="torn"
        title={t("This could not be loaded", "تعذّر التحميل")}
        action={
          <Button kind="solid" onClick={onRetry}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        }
      >
        {message}
      </Empty>
    </div>
  );
}

export type Notice = { id: number; title: string; body?: string; house?: HouseLook; bad?: boolean };
/** Short results of an action. Errors stay until dismissed; the rest leave after six seconds. */
export function useNotices() {
  const [items, setItems] = useState<Notice[]>([]);
  const next = useRef(1);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const dismiss = (id: number) => setItems((all) => all.filter((item) => item.id !== id));
  const notify = (notice: Omit<Notice, "id">) => {
    const id = next.current++;
    setItems((all) => [...all.slice(-2), { ...notice, id }]);
    if (!notice.bad) timers.current.push(setTimeout(() => dismiss(id), 6000));
  };
  return { items, notify, dismiss };
}
export function Toasts({ items, onDismiss }: { items: Notice[]; onDismiss: (id: number) => void }) {
  const { t } = useText();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <div className={`toast${item.bad ? " is-bad-news" : ""}`} key={item.id}>
          {item.house ? <Crest house={item.house} size={30} rim="transparent" /> : <span />}
          <div>
            <strong>{item.title}</strong>
            {item.body && <p dir="auto">{item.body}</p>}
          </div>
          <div className="toast-actions">
            <Button
              kind="quiet"
              onClick={(event) => {
                // The button goes away with its message; inside a pop-up the keyboard would be left nowhere.
                event.currentTarget
                  .closest("dialog")
                  ?.querySelector<HTMLElement>(".popup-x")
                  ?.focus({ preventScroll: true });
                onDismiss(item.id);
              }}
            >
              {t("Dismiss", "إخفاء")}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A centred pop-up with its own scrolling. A native dialog: focus stays inside, Escape closes it. */
export function Popup({
  title,
  house,
  icon,
  narrow,
  onClose,
  children,
}: {
  title: string;
  house?: HouseLook;
  icon?: ReactNode;
  narrow?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressed = useRef(false);
  const { t } = useText();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    if (!ref.current?.open) ref.current?.showModal();
    // Closing by any route, a removed dialog included, gives focus back to what opened it.
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  // The page behind stays where it was, also when the wheel turns over the dimmed part or the banner. The
  // listener is the window's: a browser does not wait for one on the dialog when the wheel is over its backdrop.
  useEffect(() => {
    const hold = (event: WheelEvent) => {
      const over = event.target as Element;
      if (ref.current?.contains(over) && !over.closest(".popup-body")) event.preventDefault();
    };
    window.addEventListener("wheel", hold, { passive: false });
    return () => window.removeEventListener("wheel", hold);
  }, []);
  return (
    <dialog
      ref={ref}
      data-lenis-prevent=""
      className={narrow ? "popup is-narrow" : "popup"}
      aria-label={title}
      onClose={onClose}
      onPointerDown={(event) => {
        pressed.current = event.target === ref.current;
      }}
      onClick={(event) => {
        if (pressed.current && event.target === ref.current) ref.current?.close();
      }}
    >
      <header className="popup-head">
        <div
          className={house ? "cloth" : "cloth is-rostrum"}
          style={house && { background: houseFill(house) }}
        >
          {house ? <Crest house={house} size={54} rim="#fff" /> : icon}
          <h2 dir="auto">{title}</h2>
        </div>
        <button
          type="button"
          className="popup-x"
          aria-label={t("Close", "إغلاق")}
          onClick={() => ref.current?.close()}
        >
          <X size={20} />
        </button>
      </header>
      <div className="popup-body" data-lenis-prevent="">
        {children}
      </div>
    </dialog>
  );
}

/* ---------- names typed by an admin or a manager ---------- */

/** The second language is optional: one version serves both. */
export function NameInputs({
  value,
  onChange,
  label,
  invalid,
}: {
  value: Name;
  onChange: (value: Name) => void;
  label: string;
  invalid?: boolean;
}) {
  const { t } = useText();
  return (
    <span className="names" role="group" aria-label={label}>
      <label>
        <span>English</span>
        <input
          className="input"
          dir="ltr"
          lang="en"
          aria-invalid={invalid}
          value={value.en}
          placeholder={value.ar && t(`Shows ${value.ar}`, `يظهر ${value.ar}`)}
          onChange={(e) => onChange({ ...value, en: e.target.value })}
        />
      </label>
      <label dir="rtl">
        <span>العربية</span>
        <input
          className="input"
          dir="rtl"
          lang="ar"
          aria-invalid={invalid}
          value={value.ar}
          placeholder={value.en && t(`Shows ${value.en}`, `يظهر ${value.en}`)}
          onChange={(e) => onChange({ ...value, ar: e.target.value })}
        />
      </label>
    </span>
  );
}
