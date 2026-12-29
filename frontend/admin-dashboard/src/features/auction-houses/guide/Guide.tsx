import { useId, useRef, useState } from "react";
import { MEANING_LOOK } from "../employee/HouseBoard";
import { Art } from "../kit/art";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  BookOpen,
  Boxes,
  ChartBar,
  CheckCheck,
  CircleHelp,
  Coins,
  Gavel,
  Hammer,
  HeartHandshake,
  Landmark,
  Mail,
  Pencil,
  Plus,
  Repeat2,
  Search,
  SearchCheck,
  Send,
  Settings2,
  ShieldAlert,
  Ticket,
  Undo2,
  type Icon,
} from "../kit/icons";
import { Button, Choice, Popup } from "../kit/kit";
import { Seal } from "../kit/seal";
import { MEANINGS } from "../model/house-list";
import { MEANING_NAMES } from "../model/work";
import { pieces, type Audience, type Block, type Chapter, type ChapterId } from "./content";
import { EMPLOYEE_GUIDE } from "./employee-guide";
import { MANAGER_GUIDE } from "./manager-guide";
import "./guide.css";

const GUIDES: Record<Audience, Chapter[]> = { employee: EMPLOYEE_GUIDE, manager: MANAGER_GUIDE };
const ICONS: Record<ChapterId, Icon> = {
  start: Landmark,
  find: Search,
  bid: Mail,
  lots: Boxes,
  work: Hammer,
  helpers: HeartHandshake,
  handin: Send,
  tickets: Ticket,
  points: Coins,
  strikes: ShieldAlert,
  review: SearchCheck,
  requests: Plus,
  houses: Landmark,
  publish: Pencil,
  award: Gavel,
  routines: Repeat2,
  follow: Hammer,
  accept: CheckCheck,
  takeback: Undo2,
  results: ChartBar,
  settings: Settings2,
};

/** The button that opens the guide, beside the language in the dashboard and beside the views for an employee. */
export function HelpButton({ onOpen }: { onOpen: (button: HTMLButtonElement) => void }) {
  const { t } = useText();
  const name = t("Help", "المساعدة");
  return (
    <button
      type="button"
      className="help-button"
      aria-haspopup="dialog"
      aria-label={name}
      title={name}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <CircleHelp size={20} />
    </button>
  );
}

/** The guide, in a centred pop-up. With `both`, a manager can also read what employees read. Draw it outside the
 *  banner its button stands in: a banner turns every colour inside it to white on cloth. */
export function Guide({
  audience: first,
  chapter: wanted,
  both,
  onClose,
}: {
  audience: Audience;
  chapter?: ChapterId | undefined;
  both?: boolean;
  onClose: () => void;
}) {
  const { t, l } = useText();
  const [audience, setAudience] = useState(first);
  const [picked, setPicked] = useState<ChapterId | undefined>(wanted);
  const chapters = GUIDES[audience];
  const at = Math.max(
    0,
    chapters.findIndex((one) => one.id === picked),
  );
  const chapter = chapters[at]!,
    next = chapters[at + 1];
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const go = (to: ChapterId) => {
    setPicked(to);
    // Each chapter is read from its start.
    top.current?.closest(".popup-body")?.scrollTo({ top: 0 });
  };
  const chapterList = t("Chapters", "الفصول");
  return (
    <Popup
      title={
        audience === "manager"
          ? t("Guide for managers", "دليل المديرين")
          : t("Guide for employees", "دليل الموظفين")
      }
      icon={<BookOpen size={30} />}
      onClose={onClose}
    >
      <div className="guide" ref={top}>
        {both && (
          <Choice<Audience>
            label={t("Which guide", "أي دليل")}
            value={audience}
            onChange={setAudience}
            options={[
              { value: "manager", label: t("For managers", "للمديرين") },
              { value: "employee", label: t("For employees", "للموظفين") },
            ]}
          />
        )}
        <div className="guide-pages">
          <nav className="guide-list" aria-label={chapterList}>
            <ol>
              {chapters.map((one) => {
                const Mark = ICONS[one.id];
                return (
                  <li key={one.id}>
                    <button
                      type="button"
                      aria-current={one === chapter || undefined}
                      onClick={() => go(one.id)}
                    >
                      <Mark size={18} />
                      <span>{l(one.title)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
          {/* On a phone the same list is one field. Only one of the two is ever shown. */}
          <div className="guide-pick">
            <label htmlFor={`${id}-pick`}>{t("Chapter", "الفصل")}</label>
            <select
              id={`${id}-pick`}
              className="input"
              value={chapter.id}
              onChange={(event) => go(event.target.value as ChapterId)}
            >
              {chapters.map((one) => (
                <option key={one.id} value={one.id}>
                  {l(one.title)}
                </option>
              ))}
            </select>
          </div>
          <div
            key={`${audience}-${chapter.id}`}
            className="guide-chapter"
            role="group"
            aria-labelledby={`${id}-title`}
          >
            <div className="guide-head">
              {chapter.art === "wax" ? (
                <Wax />
              ) : chapter.art === "rail" ? (
                <Rail />
              ) : (
                <Art name={chapter.art} size={120} />
              )}
              <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>
                {l(chapter.title)}
              </h3>
            </div>
            <p className="guide-lead">
              <Words text={l(chapter.lead)} />
            </p>
            {chapter.blocks.map((block, i) => (
              <Part key={i} block={block} />
            ))}
            {next && (
              <Button
                className="guide-next"
                onClick={() => {
                  go(next.id);
                  requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
                }}
              >
                <span>
                  {t("Next:", "التالي:")} {l(next.title)}
                </span>
                <ArrowRight size={16} className="flip" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </Popup>
  );
}

/** A sentence, with the names of things on the screen set apart. */
const Words = ({ text }: { text: string }) => (
  <>
    {pieces(text).map((one, i) =>
      one.label ? (
        <b key={i} className="guide-word">
          {one.text}
        </b>
      ) : (
        one.text
      ),
    )}
  </>
);

function Part({ block }: { block: Block }) {
  const { l } = useText();
  if (block.kind === "path") return <Path />;
  if (block.kind === "note")
    return (
      <p className="guide-note">
        <Words text={l(block.text)} />
      </p>
    );
  const items = block.items.map((item) => (
    <li key={item.en}>
      <p>
        <Words text={l(item)} />
      </p>
    </li>
  ));
  return (
    <div className="guide-part">
      {block.title && <h4>{l(block.title)}</h4>}
      {block.kind === "steps" ? (
        <ol className="guide-steps">{items}</ol>
      ) : (
        <ul className="guide-facts">{items}</ul>
      )}
    </div>
  );
}

/** The six stages every task passes, in the colours and icons of the board. */
function Path() {
  const { t, l } = useText();
  return (
    <div className="guide-part">
      <h4>{t("The way of a task", "مسار المهمة")}</h4>
      <ol className="guide-path">
        {MEANINGS.map((meaning) => {
          const { icon: Mark } = MEANING_LOOK[meaning];
          return (
            <li key={meaning} data-meaning={meaning}>
              <span>
                <Mark size={18} />
              </span>
              {l(MEANING_NAMES[meaning])}
            </li>
          );
        })}
      </ol>
      <p className="hint">
        {t("Your house may give its columns other names.", "قد تسمّي دارك أعمدتها بأسماء أخرى.")}
      </p>
    </div>
  );
}

/** The seal of the right to bid, cracked twice. It illustrates, so nobody is told that they have strikes. */
const Wax = () => (
  <span aria-hidden="true">
    <Seal count={2} of={3} size={88} />
  </span>
);

/** One rail, cut between three people: a task's points, or its quantity. In the style of kit/art. */
const Rail = () => (
  <svg className="art" width={120} height={90} viewBox="0 0 160 120" aria-hidden="true">
    <ellipse cx="80" cy="112" rx="54" ry="6" fill="var(--art-shade)" />
    <path d="M22 20 H82 V92 L52 106 L22 92Z" fill="var(--art-mid)" />
    <path d="M85 20 H115 V72 L100 82 L85 72Z" fill="var(--art-pop)" />
    <path d="M118 20 H138 V56 L128 64 L118 56Z" fill="var(--art-light)" />
    <rect x="14" y="12" width="132" height="8" rx="4" fill="var(--art-gold)" />
    <circle cx="14" cy="16" r="7" fill="var(--art-gold-2)" />
    <circle cx="146" cy="16" r="7" fill="var(--art-gold-2)" />
    <path
      d="M52 44 L63 58 L52 72 L41 58Z M100 38 L107 47 L100 56 L93 47Z M128 32 L133 38 L128 44 L123 38Z"
      fill="#fff"
    />
  </svg>
);
