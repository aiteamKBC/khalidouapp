import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  VERSION_STATES,
  MEASURES,
  averageOf,
  isFinished,
  isHidden,
  scaleOf,
  valueOf,
  type Measure,
  type Shown,
} from "../model/routines";
import type { Routine, RoutineRef, RoutineVersion } from "../model/types";
import { useText } from "./i18n";
import {
  BadgeCheck,
  Flag,
  Gavel,
  Hammer,
  Lock,
  Plus,
  Repeat2,
  SearchCheck,
  Send,
  X,
  type Icon,
} from "./icons";
import { Face } from "./kit";
import { figure } from "./lots";
import "./routines.css";

const STATE_ICONS: Record<RoutineVersion["state"], Icon> = {
  auction: Gavel,
  held: Flag,
  working: Hammer,
  submitted: Send,
  review: SearchCheck,
  done: BadgeCheck,
  closed: X,
};

export function useVersion() {
  const { t } = useText();
  return (n: number) => t(`Version ${n}`, `النسخة ${n}`);
}
/** "12 Dec", with the year when it is not this one. */
export function usePublished() {
  const { lang } = useText();
  return (value: string) => {
    const day = new Date(value);
    return day.toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
      day: "numeric",
      month: "short",
      ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    });
  };
}
/** Writes a value of "what changed" in the reader's language. */
export function useShown() {
  const { t, l, count, date } = useText();
  return (value: Shown): string => {
    if (!value) return t("Not set", "غير محدد");
    if (value.as === "changed") return t("Changed", "تغيّر");
    if (value.as === "text") return value.text;
    if (value.as === "name") return l(value.name);
    if (value.as === "date") return date(value.day);
    if (value.as === "days")
      return count(value.n, ["day", "days"], ["يوم واحد", "يومان", "أيام", "يومًا"]);
    if (value.as === "hours")
      return count(value.n, ["hour", "hours"], ["ساعة واحدة", "ساعتان", "ساعات", "ساعة"]);
    return figure(value.n);
  };
}
/** Instead of a figure this reader may not see yet. */
export const HiddenValue = ({ points }: { points?: boolean }) => {
  const { t } = useText();
  return (
    <span className="hidden-value">
      <Lock size={14} />
      {points ? t("Points hidden", "النقاط مخفية") : t("Hidden", "مخفية")}
    </span>
  );
};

/** Why some points are not on screen, and what to do about it. Never a 0 and never an empty space. */
export function Veil({ routine }: { routine?: boolean }) {
  const { t } = useText();
  return (
    <section className="veil" aria-label={t("Points hidden", "النقاط مخفية")}>
      <Lock size={22} />
      <div>
        <strong>{t("Points are hidden from you for now", "النقاط مخفية عنك حاليًا")}</strong>
        <p>
          {routine
            ? t(
                "A version of this task is still open and you may bid on it, so you do not see what the others cost. The points appear once you bid, or when nothing is open any more.",
                "ما زالت إحدى نسخ هذه المهمة مفتوحة ويمكنك التقديم عليها، لذلك لا تظهر لك نقاط النسخ الأخرى. تظهر النقاط بعد إرسال عرضك، أو عندما لا يبقى شيء مفتوح.",
              )
            : t(
                "You may still bid on related work, so you do not see what this one was won for. The points appear once you bid, or when nothing is open any more. Until then another manager or an admin accepts this work and changes its points.",
                "ما زال بإمكانك التقديم على عمل مرتبط بهذه المهمة، لذلك لا يظهر لك مقابلها. تظهر النقاط بعد إرسال عرضك، أو عندما لا يبقى شيء مفتوح. وحتى ذلك الحين يتولى مدير آخر أو أحد المسؤولين قبول هذا العمل وتعديل نقاطه.",
              )}
        </p>
      </div>
    </section>
  );
}

/** On a card or an auction: this work comes back, and which time this is. */
export function VersionMark({ routine }: { routine: RoutineRef | null }) {
  const { l } = useText();
  const version = useVersion();
  return (
    routine && (
      <span className="version-mark" title={l(routine.name)}>
        <Repeat2 size={15} />
        {version(routine.number)}
      </span>
    )
  );
}

const LATEST = 7;
/** The versions in order, hung from one seam: a pennant is as long as its value, and the average is a dashed line.
 *  Low: a picture of the latest ones for a list. Otherwise each can be chosen, and the arrow keys walk along. */
export function Standard({
  routine,
  measure,
  picked,
  onPick,
  low,
  next,
}: {
  routine: Pick<Routine, "versions" | "totals" | "next_number">;
  measure: Measure;
  picked?: number;
  onPick?: (number: number) => void;
  low?: boolean;
  next?: (inside: ReactNode) => ReactNode;
}) {
  const { t, l, lang } = useText();
  const version = useVersion();
  const published = usePublished();
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const scale = scaleOf(routine, measure),
    average = averageOf(routine.totals, measure);
  const versions = low ? routine.versions.slice(-LATEST) : routine.versions;
  const name = l(MEASURES[measure]);
  const newest = versions.at(-1)?.number;
  // The newest is at the end of the line, so a long history opens there.
  useEffect(() => {
    const el = box.current;
    if (el && !low) el.scrollLeft = (lang === "ar" ? -1 : 1) * el.scrollWidth;
  }, [newest, lang, low]);
  // The line's own label is at the first version. Once that can scroll away, it is said above as well.
  useEffect(() => {
    const el = box.current;
    if (!el || low) return;
    const watch = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth + 1));
    watch.observe(el);
    return () => watch.disconnect();
  }, [newest, low]);
  const mean =
    !low && average !== null && routine.totals.finished > 1 ? (
      <>
        {t("Average", "المتوسط")}
        <b className="num">{figure(average)}</b>
      </>
    ) : null;
  const walk = (event: KeyboardEvent) => {
    const ahead = lang === "ar" ? "ArrowLeft" : "ArrowRight",
      back = lang === "ar" ? "ArrowRight" : "ArrowLeft";
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button[data-version]")];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to =
      event.key === ahead
        ? at + 1
        : event.key === back
          ? at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : null;
    if (at < 0 || to === null || !buttons[to]) return;
    event.preventDefault();
    buttons[to].focus();
    onPick?.(Number(buttons[to].dataset.version));
  };
  const line = (
    <div
      ref={box}
      className={`standard${low ? " is-low" : ""}`}
      role="group"
      aria-label={
        low ? t("Latest versions", "أحدث النسخ") : t("Versions in order", "النسخ بالترتيب")
      }
      onKeyDown={low ? undefined : walk}
    >
      <ol>
        {mean && average !== null && (
          <li
            className={`standard-average${scale(average) < 0.24 ? " is-near-seam" : ""}`}
            style={{ "--v": scale(average) } as CSSProperties}
            aria-hidden="true"
          >
            {!wide && <span>{mean}</span>}
          </li>
        )}
        {versions.map((one, i) => {
          const over = isFinished(one),
            hidden = over && isHidden(one, measure),
            value = over ? valueOf(one, measure) : null;
          const Mark = hidden ? Lock : STATE_ICONS[one.state];
          const state = hidden
            ? t("Points hidden", "النقاط مخفية")
            : value === null
              ? over
                ? t("Not known", "غير معروفة")
                : l(VERSION_STATES[one.state])
              : null;
          const label = `${version(one.number)}: ${state ?? `${name} ${figure(value!)}`}${over && one.people.length ? `${t(", ", "، ")}${one.people.map((person) => person.name).join(t(", ", "، "))}` : ""}`;
          const inside = (
            <>
              <span className="pennant-collar">
                <b className="num">{one.number}</b>
                {!low && <small>{published(one.published_at)}</small>}
              </span>
              <span className="pennant-tail">
                {over && !hidden ? (
                  value !== null && (
                    <i
                      style={
                        {
                          "--v": scale(value),
                          "--i": Math.max(0, i - Math.max(0, versions.length - 12)),
                        } as CSSProperties
                      }
                    />
                  )
                ) : (
                  <i
                    className={hidden ? "is-open is-hidden" : "is-open"}
                    data-meaning={hidden || one.state === "closed" ? undefined : one.state}
                  >
                    <Mark size={low ? 14 : 20} />
                  </i>
                )}
                {!low && (state ? <small>{state}</small> : <b className="num">{figure(value!)}</b>)}
                {!low && over && one.people.length > 0 && (
                  <span className="faces">
                    {one.people.slice(0, 3).map((person) => (
                      <Face key={person.id} who={person} size={28} />
                    ))}
                  </span>
                )}
              </span>
            </>
          );
          return (
            <li key={one.number} className="pennant">
              {onPick ? (
                <button
                  type="button"
                  data-version={one.number}
                  aria-pressed={picked === one.number}
                  tabIndex={picked === one.number ? 0 : -1}
                  aria-label={label}
                  title={label}
                  onClick={() => onPick(one.number)}
                >
                  {inside}
                </button>
              ) : (
                <span role="img" aria-label={label}>
                  {inside}
                </span>
              )}
            </li>
          );
        })}
        {next && (
          <li className="pennant is-next">
            {next(
              <>
                <span className="pennant-collar">
                  <Plus size={22} />
                </span>
                <span className="pennant-tail">
                  <span>
                    {t(
                      `Publish version ${routine.next_number}`,
                      `انشر النسخة ${routine.next_number}`,
                    )}
                  </span>
                </span>
              </>,
            )}
          </li>
        )}
      </ol>
    </div>
  );
  // One shape either way: a chart drawn anew would lose its place.
  return (
    <>
      {wide && mean && (
        <p className="standard-key" aria-hidden="true">
          <i />
          {mean}
        </p>
      )}
      {line}
    </>
  );
}
