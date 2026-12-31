import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, Check, Gavel, Layers, Plus, Ruler, ScrollText, TriangleAlert, UserPlus, X } from "lucide-react";
import { Attach, Sealed } from "./auction";
import { BULK_LOT, PARTS_LOT, PEOPLE, START, at, house, person, sum, type BulkOffer, type HouseId, type Part, type Task } from "./data";
import { useRule } from "./helpers";
import { Bar, Count } from "./hero";
import { useText, type Text } from "./i18n";
import { Button, Choice, Countdown, Envelopes, Face, Field, NameInputs, PointsRange, Switch, usePersonFill, type Name } from "./kit";
import { useStore } from "./store";

/** Whole units at a price in hundredths of a point, so the total is always exact. */
export const times = (units: number, price: number) => (units * Math.round(price * 100)) / 100;
const figure = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
export const useUnits = () => { const { l } = useText(); return (n: number, unit: Text) => `${figure(n)} ${l(unit)}`; };
const initial = (key: string) => new URLSearchParams(location.hash.slice(1)).get(key);

/* ---------- the roll: every unit of a bulk task is a length of one cloth ---------- */

export type Length = { who: string; units: number };
/** Each person's length is cut and dyed; the bare cloth is what nobody has taken. `lots` marks where the rest will be cut. */
export function Roll({ total, cuts, unit, lots, low, mine }: { total: number; cuts: Length[]; unit: Text; lots?: number[] | undefined; low?: boolean; mine?: boolean }) {
  const { t, l } = useText();
  const units = useUnits();
  const fill = usePersonFill();
  const left = total - sum(cuts.map((one) => one.units));
  return (
    <div className={`roll${low ? " is-low" : ""}`} role="img"
      aria-label={[...cuts.map((one) => `${l(person(one.who).name)}: ${units(one.units, unit)}`), mine ? t(`of ${units(total, unit)}`, `من ${units(total, unit)}`) : t(`${units(left, unit)} not taken`, `${units(left, unit)} لم يأخذها أحد`)].join(t("; ", "؛ "))}>
      <div className="roll-cloth">
        {cuts.map((one) => (
          <div key={one.who} className="length cloth" style={{ flexGrow: one.units, "--p": fill(one.who) } as CSSProperties}>
            <Face id={one.who} size={low ? 24 : 32} /><b className="num">{figure(one.units)}</b></div>
        ))}
        {left > 0 && (lots ? lots.map((size, i) => <div key={i} className="length is-bare is-lot" style={{ flexGrow: size }}><b className="num">{figure(size)}</b></div>)
          : <div className="length is-bare" style={{ flexGrow: left }}>{mine ? <span>{t(`of ${units(total, unit)}`, `من ${units(total, unit)}`)}</span> : <><b className="num">{figure(left)}</b><span>{cuts.length ? t("left", "متبقٍّ") : l(unit)}</span></>}</div>)}
      </div>
      {!low && <div className="roll-tape num" aria-hidden="true"><span>0</span><span>{figure(total / 2)}</span><span>{figure(total)}</span></div>}
    </div>
  );
}

/* ---------- one number, large enough to be the point of the form ---------- */

export function Dial({ label, value, onChange, min, max, step = 1, name, small, slide }: {
  label: string; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; name?: string; small?: boolean; slide?: boolean;
}) {
  const { t } = useText();
  const id = useId();
  const cents = step < 1;
  const show = (n: number) => (cents ? n.toFixed(2) : String(n));
  const [typed, setTyped] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const bad = left && !(value >= min && value <= max);
  const put = (n: number) => { setTyped(null); onChange(Math.round(Math.max(min, Math.min(max, n)) * 100) / 100); };
  return (
    <div className={`dial${small ? " is-small" : ""}`}>
      <label htmlFor={id} className={small ? "sr" : ""}>{label}</label>
      <div className="stepper">
        <button type="button" aria-label={t(`Less: ${name ?? label}`, `أقل: ${name ?? label}`)} disabled={value <= min} onClick={() => put(value - step)}>−</button>
        <input id={id} className="num" inputMode={cents ? "decimal" : "numeric"} dir="ltr" value={typed ?? show(value)} aria-invalid={bad} aria-describedby={`${id}-n`}
          onFocus={() => setLeft(false)} onBlur={() => { setLeft(true); setTyped(null); }}
          onChange={(e) => { const raw = e.target.value.replace(cents ? /[^\d.]/g : /\D/g, ""); setTyped(raw); onChange(Math.round(Number(raw) * 100) / 100 || 0); }} />
        <button type="button" aria-label={t(`More: ${name ?? label}`, `أكثر: ${name ?? label}`)} disabled={value >= max} onClick={() => put(value + step)}>+</button>
      </div>
      {slide && <input type="range" aria-label={label} min={min} max={max} step={step} value={Math.max(min, Math.min(max, value))} onChange={(e) => put(Number(e.target.value))} />}
      <p id={`${id}-n`} className={bad ? "field-error" : "range-ends"} role={bad ? "alert" : undefined}>
        {bad ? t(`Enter a number from ${show(min)} to ${figure(max)}.`, `أدخل رقمًا من ${show(min)} إلى ${figure(max)}.`)
          : <><span>{t("Lowest ", "الأدنى ")}<bdi>{show(min)}</bdi></span><span>{t("Highest ", "الأقصى ")}<bdi>{cents ? show(max) : figure(max)}</bdi></span></>}</p>
    </div>
  );
}

/* ---------- the panels: a split task is one cloth cut into parts ---------- */

/** `who` dyes the panel. `sewn` closes the gaps, because the whole task goes to one person. */
export function Panel({ part, who, points, children, pick, n }: { part: Part; who?: string | undefined; points?: number | undefined; children?: ReactNode; pick?: { on: boolean; toggle: () => void }; n: number }) {
  const { t, l, date } = useText();
  const fill = usePersonFill();
  /* On the cloth itself, so white text always gets the darker step of the colour. */
  const dye = who ? ({ "--p": fill(who) } as CSSProperties) : undefined;
  const head = <>
    <span className="panel-n num">{n}</span><strong dir="auto">{l(part.title)}</strong>
    {who ? <span className="panel-who"><Face id={who} size={28} />{points !== undefined && <b className="num">{figure(points)}</b>}</span> : <PointsRange min={part.min} max={part.max} />}
    <small>{t("Due ", "التسليم ")}{date(at(part.deadline))}</small></>;
  return (
    <section className={`panel${who ? " is-dyed" : ""}`}>
      {pick ? <button type="button" style={dye} className={`panel-cloth${who ? " cloth" : ""}`} aria-pressed={pick.on} onClick={pick.toggle}>{head}<span className="panel-tick" aria-hidden="true">{pick.on ? <Check size={17} strokeWidth={3} /> : <Plus size={17} />}</span></button>
        : <div style={dye} className={`panel-cloth${who ? " cloth" : ""}`}>{head}</div>}
      {children && <div className="panel-body">{children}</div>}
    </section>
  );
}
export const Panels = ({ sewn, children }: { sewn?: boolean; children: ReactNode }) => <div className={`panels${sewn ? " is-sewn" : ""}`}>{children}</div>;

/** How a card says that a task is bulk, split, or one piece of either. */
export function KindLine({ task }: { task: Task }) {
  const { t, l, count } = useText();
  const units = useUnits();
  if (task.from) return <span className="kind-line is-piece"><span>{task.units ? units(task.units, task.unit!) : t(`Part ${task.from.n} of ${task.from.of}`, `الجزء ${task.from.n} من ${task.from.of}`)}</span><small>{l(task.from.title)}</small></span>;
  if (task.units) return <span className="kind-line"><Ruler size={15} />{units(task.units, task.unit!)}</span>;
  if (task.parts) return <span className="kind-line"><Layers size={15} />{count(task.parts.length, ["part", "parts"], ["جزء واحد", "جزءان", "أجزاء", "جزءًا"])}</span>;
  return null;
}

/* ---------- a date the bidder proposes ---------- */

const DAY = 86_400_000;
/** Beside each bid: the date they would deliver, and how far it is from the one asked for. */
export function Proposed({ asked, date: wish }: { asked: number; date: number | undefined }) {
  const { t, date, count } = useText();
  const shift = wish === undefined ? 0 : Math.round((wish - asked) / DAY);
  const days = count(Math.abs(shift), ["day", "days"], ["يوم", "يومين", "أيام", "يومًا"]);
  return <span className={`due-chip${shift > 0 ? " is-later" : shift < 0 ? " is-sooner" : ""}`}>{date(at(wish ?? asked))}{shift !== 0 && <b>{shift > 0 ? t(`${days} later`, `بعد الموعد بـ ${days}`) : t(`${days} sooner`, `قبل الموعد بـ ${days}`)}</b>}</span>;
}
/** The deadline can be moved a day at a time. Another date asks for a reason further down. */
function DateStep({ asked, days, onChange, name }: { asked: number; days: number; onChange: (days: number) => void; name: string }) {
  const { t, date } = useText();
  const base = Math.round(asked / DAY);
  return <div className="date-step" role="group" aria-label={t(`Deliver ${name} by`, `تسليم ${name} في`)}><button type="button" aria-label={t("One day sooner", "قبل يوم")} disabled={days <= 1} onClick={() => onChange(days - 1)}>−</button>
    <output><small>{days === base ? t("Deliver by", "التسليم في") : t("You propose", "تقترح")}</small>{date(at(days * DAY))}</output><button type="button" aria-label={t("One day later", "بعد يوم")} onClick={() => onChange(days + 1)}>+</button></div>;
}
function WhyDate({ show, value, onChange }: { show: boolean; value: string; onChange: (v: string) => void }) {
  const { t } = useText();
  return show ? <Field label={t("Why another date", "لماذا موعد آخر")}>{(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" value={value} onChange={(e) => onChange(e.target.value)} />}</Field> : null;
}

/* ---------- bidding ---------- */

function BidPage({ task, children, aside }: { task: Task; children: ReactNode; aside: ReactNode }) {
  const { t, l } = useText();
  const { go, bids, withdrawn } = useStore();
  const home = house(task.house);
  return (
    <div className="page">
      <Bar crest={home.teams} title={l(task.title)} fact={<Countdown to={START + (task.closes ?? 0)} />}
        back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("auctions")}><span>{t("Auctions", "المزادات")}</span></Button>} />
      <div className={`kind-layout${task.parts ? " is-wide" : ""}${(task.parts?.length ?? 0) > 4 ? " is-many" : ""}`}>
        {bids[task.id] ? <Sealed task={task} /> : withdrawn.includes(task.id)
          ? <div className="slip"><h2>{t("You withdrew from this auction", "انسحبت من هذا المزاد")}</h2><p>{t("A withdrawn bid cannot be replaced. You can still bid on other tasks.", "لا يمكن استبدال عرض بعد سحبه. ما زال بإمكانك التقديم على مهام أخرى.")}</p><Button kind="solid" onClick={() => go("auctions")}>{t("See other auctions", "مزادات أخرى")}</Button></div>
          : children}
        <aside className="kind-brief raised"><p className="lead" dir="auto">{l(task.detail)}</p>{aside}<Envelopes count={task.bidders} mine={Boolean(bids[task.id])} />
          <p className="hint">{t("You see how many people are bidding, never who they are or what they offered.", "ترى عدد المتقدمين فقط، ولا ترى أسماءهم أو عروضهم.")}</p></aside>
      </div>
    </div>
  );
}

/** The total and the way forward stay together at the foot of the form. */
function Finish({ total, what, ready, note, onSeal }: { total: number; what: ReactNode; ready: boolean; note: string; onSeal: () => void }) {
  const { t, points } = useText();
  const [asking, setAsking] = useState(false);
  const [tried, setTried] = useState(false);
  return asking && ready ? (
    <div className="confirm" role="alert"><p>{t(`A sealed bid is final. You can withdraw it, but you cannot change it or bid again on this task.`, "العرض المغلق نهائي. يمكنك سحبه، لكن لا يمكنك تعديله أو التقديم مرة أخرى على هذه المهمة.")}</p>
      <div className="row"><Button kind="solid" autoFocus onClick={onSeal}>{t(`Seal my bid of ${points(total)}`, `أغلق عرضي: ${points(total)}`)}</Button><Button kind="quiet" onClick={() => setAsking(false)}>{t("Keep editing", "متابعة التعديل")}</Button></div></div>
  ) : (
    <div className="kind-foot"><p className="kind-total"><Count value={total} /><span>{what}</span></p>
      {tried && !ready && <p className="field-error" role="alert">{note}</p>}
      <Button kind="solid" onClick={() => { setTried(true); if (ready) setAsking(true); }}>{t("Review and seal", "راجع وأغلق العرض")}</Button></div>
  );
}
function Pitch({ text, setText, files, setFiles }: { text: string; setText: (v: string) => void; files: string[]; setFiles: (v: string[]) => void }) {
  const { t } = useText();
  return <><Field label={t("Why you", "لماذا أنت")} hint={t("The manager reads this next to your points.", "يقرأ المدير هذا النص بجانب نقاطك.")}>
    {(id, note) => <textarea id={id} aria-describedby={note} className="input" rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />}</Field><Attach files={files} setFiles={setFiles} /></>;
}

export function BulkBid({ task }: { task: Task }) {
  const { t, l, date } = useText();
  const { sealBid, viewer } = useStore();
  const rule = useRule();
  const say = useUnits();
  const total = task.units!, unit = task.unit!, least = task.least ?? 1, most = Math.min(task.most ?? total, total);
  const [units, setUnits] = useState(Math.min(most, 120));
  const [price, setPrice] = useState(Math.round((task.min + task.max) * 50) / 100);
  const [fewer, setFewer] = useState(true);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const worth = times(units, price);
  const [days, setDays] = useState(Math.round(task.deadline / DAY));
  const [whyDate, setWhyDate] = useState("");
  const ready = units >= least && units <= most && price >= task.min && price <= task.max;
  return (
    <BidPage task={task} aside={<dl className="facts">
      <div><dt>{t("In this auction", "في هذا المزاد")}</dt><dd>{say(total, unit)}</dd></div>
      <div><dt>{t("One person may take", "نصيب الشخص الواحد")}</dt><dd>{t(`${figure(least)} to ${figure(most)}`, `من ${figure(least)} إلى ${figure(most)}`)}</dd></div>
      <div><dt>{t("Points each", "النقاط للوحدة")}</dt><dd><span>{t(`${task.min.toFixed(2)} to ${task.max.toFixed(2)}`, `${task.min.toFixed(2)} إلى ${task.max.toFixed(2)}`)}</span></dd></div>
      <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{date(at(task.deadline))}</dd></div></dl>}>
      <form className="slip kind-slip" noValidate onSubmit={(e) => e.preventDefault()}>
        <Roll total={total} unit={unit} cuts={[{ who: viewer, units: Math.max(0, Math.min(total, units)) }]} low mine />
        <div className="dials">
          <Dial slide label={t(`How many ${l(unit)}`, `العدد (${l(unit)})`)} value={units} onChange={setUnits} min={least} max={most} step={10} />
          <Dial slide label={t("Points for each one", "النقاط لكل وحدة")} value={price} onChange={setPrice} min={task.min} max={task.max} step={0.01} />
        </div>
        {task.negotiable && <DateStep asked={task.deadline} days={days} onChange={setDays} name={l(task.title)} />}
        <WhyDate show={days !== Math.round(task.deadline / DAY)} value={whyDate} onChange={setWhyDate} />
        <Finish total={worth} ready={ready} note={t("Correct the quantity or the points first.", "صحّح العدد أو النقاط أولًا.")}
          what={t(`points for ${say(units, unit)}`, `نقطة مقابل ${say(units, unit)}`)}
          onSeal={() => sealBid(task.id, { points: worth, days: days === Math.round(task.deadline / DAY) ? null : days, text, link: "", files, units, price, fewer })} />
        {rule(task.house, "bulk.award_fewer") === "asked" && <Switch on={fewer} onChange={setFewer} label={t("If fewer are left, I'll take what remains at the same points each", "إن بقي عدد أقل، آخذ المتبقي بالنقاط نفسها لكل وحدة")} />}
        <Pitch text={text} setText={setText} files={files} setFiles={setFiles} />
      </form>
    </BidPage>
  );
}

export function PartsBid({ task }: { task: Task }) {
  const { t, l, date } = useText();
  const { sealBid, viewer } = useStore();
  const rule = useRule();
  const parts = task.parts!;
  const [mode, setMode] = useState<"parts" | "whole">(initial("bid") === "whole" ? "whole" : "parts");
  const middle = (part: Part) => Math.round((part.min + part.max) / 2);
  const [picks, setPicks] = useState<Record<string, number>>({ [parts[0]!.id]: middle(parts[0]!) });
  const low = sum(parts.map((one) => one.min)), high = sum(parts.map((one) => one.max));
  const [whole, setWhole] = useState(Math.round((low + high) / 2));
  const [text, setText] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const chosen = parts.filter((one) => one.id in picks);
  const [dates, setDates] = useState<Record<string, number>>({});
  const [whyDate, setWhyDate] = useState("");
  const asked = (part: Part) => Math.round(part.deadline / DAY);
  const moved = mode === "whole" ? dates.whole !== undefined && dates.whole !== Math.round(task.deadline / DAY) : chosen.some((one) => (dates[one.id] ?? asked(one)) !== asked(one));
  const total = mode === "whole" ? whole : sum(Object.values(picks));
  const ready = mode === "whole" ? whole >= low && whole <= high : chosen.length > 0 && chosen.every((one) => picks[one.id]! >= one.min && picks[one.id]! <= one.max);
  const toggle = (part: Part) => setPicks((all) => { if (!(part.id in all)) return { ...all, [part.id]: middle(part) }; const { [part.id]: _gone, ...rest } = all; return rest; });
  return (
    <BidPage task={task} aside={<dl className="facts"><div><dt>{t("Whole task", "المهمة كاملة")}</dt><dd><PointsRange min={low} max={high} /></dd></div><div><dt>{t("Last part due", "تسليم آخر جزء")}</dt><dd>{date(at(task.deadline))}</dd></div></dl>}>
      <form className="slip kind-slip" noValidate onSubmit={(e) => e.preventDefault()}>
        {Boolean(rule(task.house, "split.whole_bids")) && <Choice label={t("Bid on", "التقديم على")} value={mode} onChange={setMode}
          options={[{ value: "parts", label: t("Parts I choose", "أجزاء أختارها") }, { value: "whole", label: t("The whole task", "المهمة كاملة") }]} />}
        <Panels sewn={mode === "whole"}>{parts.map((part, i) => (
          <Panel key={part.id} n={i + 1} part={part} who={mode === "whole" || part.id in picks ? viewer : undefined} {...(mode === "parts" ? { pick: { on: part.id in picks, toggle: () => toggle(part) } } : {})}>
            {mode === "parts" && part.id in picks && <Dial small label={t("Your points", "نقاطك")} name={l(part.title)} value={picks[part.id]!} onChange={(n) => setPicks((all) => ({ ...all, [part.id]: n }))} min={part.min} max={part.max} />}
            {task.negotiable && mode === "parts" && part.id in picks && <DateStep asked={part.deadline} days={dates[part.id] ?? asked(part)} onChange={(n) => setDates((all) => ({ ...all, [part.id]: n }))} name={l(part.title)} />}
          </Panel>))}</Panels>
        {mode === "whole" && <Dial slide label={t("One total for everything", "إجمالي واحد لكل الأجزاء")} value={whole} onChange={setWhole} min={low} max={high} />}
        {task.negotiable && mode === "whole" && <DateStep asked={task.deadline} days={dates.whole ?? Math.round(task.deadline / DAY)} onChange={(n) => setDates((all) => ({ ...all, whole: n }))} name={l(task.title)} />}
        <WhyDate show={moved} value={whyDate} onChange={setWhyDate} />
        <Finish total={total} ready={ready} note={chosen.length ? t("Correct the points first.", "صحّح النقاط أولًا.") : t("Choose at least one part.", "اختر جزءًا واحدًا على الأقل.")}
          what={mode === "whole" ? t("points, only if you win every part", "نقطة، بشرط الفوز بكل الأجزاء") : t(`points if you win ${chosen.length === 1 ? "it" : `all ${chosen.length}`}`, "نقطة إن فزت بكل ما اخترته")}
          onSeal={() => sealBid(task.id, { points: total, days: null, text, link: "", files, ...(mode === "whole" ? {} : { picks }) })} />
        <p className="hint">{mode === "whole" ? t("The manager gives you every part or none.", "يمنحك المدير كل الأجزاء أو لا شيء.") : t("Each part is decided separately. You may win some and not others.", "يُحسم كل جزء على حدة، وقد تفوز ببعضها دون غيرها.")}</p>
        <Pitch text={text} setText={setText} files={files} setFiles={setFiles} />
      </form>
    </BidPage>
  );
}

/* ---------- the manager awards ---------- */

function AwardPage({ title, home, fact, children }: { title: Text; home: HouseId; fact: ReactNode; children: ReactNode }) {
  const { t, l } = useText();
  const { go } = useStore();
  return <div className="page"><Bar crest={house(home).teams} title={l(title)} fact={fact} back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("board")}><span>{t("Board", "اللوحة")}</span></Button>} />{children}</div>;
}
function AwardBar({ head, sub, why, onAward, label }: { head: string; sub: string; why: string | null; onAward: (reason: string) => void; label: string }) {
  const { t } = useText();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  return (
    <div className="award-bar kind-award"><div><strong>{head}</strong><p>{sub}</p></div>
      {why && <Field label={why} error={tried && !reason.trim() ? t("Write a reason before you award.", "اكتب السبب قبل الترسية.") : undefined} hint={t("Kept with the award. Bidders do not see it.", "يُحفظ مع قرار الترسية ولا يراه المتقدمون.")}>{(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>}
      <Button kind="solid" icon={<Gavel size={17} />} onClick={() => { setTried(true); if (!why || reason.trim()) onAward(reason); }}>{label}</Button></div>
  );
}
const History = ({ onTime, open, limit }: { onTime: number; open: number; limit: number | null }) => {
  const { t, count } = useText();
  const full = limit !== null && open >= limit;
  return <small>{t(`${onTime}% on time, `, `${onTime}% في الموعد، `)}<span className={full ? "ink-warn" : ""}>{count(open, ["open task", "open tasks"], ["مهمة مفتوحة واحدة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"])}{full && t(`, house limit is ${limit}`, `، وحد الدار ${limit}`)}</span></small>;
};
/** The house limit: a warning that asks for a reason, or a block. */
function useLimit(home: HouseId) {
  const rule = useRule();
  const limit = rule(home, "work.max_open_tasks") as number | null;
  const full = (open: number) => limit !== null && open >= limit;
  return { limit, full, blocks: (open: number) => full(open) && rule(home, "work.limit_action") === "block" };
}

export function BulkAward() {
  const { t, l, points } = useText();
  const { notify } = useStore();
  const rule = useRule();
  const say = useUnits();
  const lot = BULK_LOT, unit = lot.unit;
  const start = initial("state");
  const limit = useLimit(lot.house);
  const [chosen, setChosen] = useState<string[]>(start ? ["lina", "salma", "ziad"] : []);
  const [done, setDone] = useState(start === "awarded");
  const offers = [...lot.bids].sort((a, b) => a.price - b.price);
  const fewer = rule(lot.house, "bulk.award_fewer");
  const may = (one: BulkOffer) => fewer === "always" || (fewer === "asked" && one.fewer);
  /* Accepted bids are measured off in the order they were chosen; the last may get only what remains. */
  let left = lot.units;
  const cuts = chosen.map((who) => { const one = offers.find((it) => it.who === who)!; const units = Math.min(one.units, left); left -= units; return { who, units, price: one.price }; });
  const worth = Math.round(sum(cuts.map((one) => times(one.units, one.price) * 100))) / 100;
  const dearest = Math.max(0, ...cuts.map((one) => one.price));
  const skipped = offers.filter((one) => !chosen.includes(one.who) && one.price < dearest);
  const names = (list: string[]) => ({ en: list.map((id) => person(id).name.en).join(" and "), ar: list.map((id) => person(id).name.ar).join(" و") });
  const over = offers.filter((one) => chosen.includes(one.who) && limit.full(one.open)).map((one) => one.who);
  const whyOver = (ids: string[]) => t(`Why ${names(ids).en}, already at the limit of ${limit.limit} open tasks?`, `لماذا ${names(ids).ar} مع بلوغ حد ${limit.limit} مهام مفتوحة؟`);
  const award = () => { setDone(true); notify(t("Awarded", "تمت الترسية"), t(`${cuts.length} people won ${say(lot.units - left, unit)}. Everyone who bid has been told.`, `رست ${say(lot.units - left, unit)} على ${cuts.length} أشخاص، وأُبلغ جميع المتقدمين.`), house(lot.house).teams); };
  if (done) return <AwardPage title={lot.title} home={lot.house} fact={t("Awarded", "تمت الترسية")}><Rest units={left} cuts={cuts} /></AwardPage>;
  return (
    <AwardPage title={lot.title} home={lot.house} fact={t(`${offers.length} bids, sorted by points each`, `${offers.length} عروض، مرتبة حسب نقاط الوحدة`)}>
      <div className="roll-stage raised"><Roll total={lot.units} unit={unit} cuts={cuts} /></div>
      <ul className="offers-list">{offers.map((one) => {
        const on = chosen.includes(one.who);
        const gets = cuts.find((it) => it.who === one.who)?.units ?? Math.min(one.units, left);
        const short = !on && left < one.units;
        const barred = !on && limit.blocks(one.open);
        const stuck = barred || (short && (left === 0 || !may(one)));
        return (
          <li key={one.who} className={on ? "is-on" : ""}>
            <Face id={one.who} size={44} />
            <div className="offers-who"><strong>{l(person(one.who).name)}</strong><History onTime={one.onTime} open={one.open} limit={limit.limit} /><Proposed asked={lot.deadline} date={one.deadline} /><p dir="auto">{l(one.proposal)}</p></div>
            <dl><div><dt>{l(unit)}</dt><dd className="num">{figure(one.units)}</dd></div><div><dt>{t("each", "للوحدة")}</dt><dd className="num">{one.price.toFixed(2)}</dd></div><div><dt>{t("total", "الإجمالي")}</dt><dd className="num">{figure(times(on ? gets : one.units, one.price))}</dd></div></dl>
            <div className="offers-do">
              {stuck ? <p className="limit-note"><TriangleAlert size={16} />{barred ? t("At the house limit of open tasks", "بلغ حد الدار من المهام المفتوحة") : left === 0 ? t("Nothing left", "لم يبقَ شيء") : t(`Wants all ${figure(one.units)}, only ${figure(left)} left`, `يطلب ${figure(one.units)} كاملة والمتبقي ${figure(left)}`)}</p>
                : <Button kind={on ? "solid" : "plain"} aria-pressed={on} {...(on ? { icon: <Check size={16} /> } : {})} onClick={() => setChosen(on ? chosen.filter((id) => id !== one.who) : [...chosen, one.who])}>
                  {on ? t(`Accepted: ${figure(gets)}`, `مقبول: ${figure(gets)}`) : short ? t(`Accept ${figure(gets)} of ${figure(one.units)}`, `اقبل ${figure(gets)} من ${figure(one.units)}`) : t(`Accept ${figure(gets)}`, `اقبل ${figure(gets)}`)}</Button>}
            </div>
          </li>
        );
      })}</ul>
      {cuts.length > 0 && <AwardBar label={t(`Award ${cuts.length === 1 ? "this bid" : `these ${cuts.length} bids`}`, "أرسِ العروض المقبولة")}
        head={t(`${say(lot.units - left, unit)} for ${points(worth)}`, `${say(lot.units - left, unit)} مقابل ${points(worth)}`)}
        sub={left ? t(`${figure(left)} left. You decide about them next.`, `يتبقى ${figure(left)}، وتقرر بشأنها في الخطوة التالية.`) : t("Everything is taken.", "اكتمل توزيع كل الوحدات.")}
        why={skipped.length || over.length ? [skipped.length ? t(`Why skip the cheaper bid of ${names(skipped.map((one) => one.who)).en}?`, `لماذا تجاوزت العرض الأقل من ${names(skipped.map((one) => one.who)).ar}؟`) : "", over.length ? whyOver(over) : ""].filter(Boolean).join(" ") : null} onAward={award} />}
    </AwardPage>
  );
}

export function PartsAward() {
  const { t, l, points } = useText();
  const { notify } = useStore();
  const lot = PARTS_LOT;
  const start = initial("state");
  const limit = useLimit(lot.house);
  const bidOf = (who: string) => lot.bids.find((one) => one.who === who)!;
  const atLimit = (ids: string[]) => [...new Set(ids)].filter((id) => limit.full(bidOf(id).open));
  const [picks, setPicks] = useState<Record<string, string>>(start ? { header: "lina", pages: "tarek", search: "rami" } : {});
  const [whole, setWhole] = useState<string | null>(null);
  const [done, setDone] = useState(start === "awarded");
  const priceOf = (who: string, part: string) => lot.bids.find((one) => one.who === who)!.picks![part]!;
  const forPart = (id: string) => lot.bids.filter((one) => one.picks && id in one.picks).sort((a, b) => a.picks![id]! - b.picks![id]!);
  const wholes = lot.bids.filter((one) => one.whole !== undefined).sort((a, b) => a.whole! - b.whole!);
  const taken = Object.keys(picks);
  const total = whole ? wholes.find((one) => one.who === whole)!.whole! : sum(taken.map((id) => priceOf(picks[id]!, id)));
  const dearer = taken.filter((id) => priceOf(picks[id]!, id) > forPart(id)[0]!.picks![id]!);
  const missing = lot.parts.filter((one) => !(one.id in picks));
  const over = atLimit(whole ? [whole] : Object.values(picks));
  const unbid = lot.parts.some((one) => !forPart(one.id).length);
  const partSum = sum(lot.parts.map((one) => forPart(one.id)[0]?.picks![one.id] ?? 0));
  const whyPrice = whole ? (!unbid && partSum < total ? t(`Why not part by part for ${figure(partSum)}?`, `لماذا لم تختر الأجزاء منفصلة مقابل ${figure(partSum)}؟`) : total > wholes[0]!.whole! ? t("Why not the lowest bid for the whole task?", "لماذا لم تختر أقل عرض للمهمة كاملة؟") : null)
    : dearer.length ? t(`Why not the lowest bid for ${dearer.map((id) => lot.parts.find((one) => one.id === id)!.title.en.toLowerCase()).join(" and ")}?`, `لماذا لم تختر أقل عرض في: ${dearer.map((id) => lot.parts.find((one) => one.id === id)!.title.ar).join("، ")}؟`)
    : !missing.length && total > wholes[0]!.whole! ? t(`Why not the whole task for ${wholes[0]!.whole}?`, `لماذا لم تختر المهمة كاملة مقابل ${wholes[0]!.whole}؟`) : null;
  const whyOver = over.length ? t(`Why ${over.map((id) => person(id).name.en).join(" and ")}, already at the limit of ${limit.limit} open tasks?`, `لماذا ${over.map((id) => person(id).name.ar).join(" و")} مع بلوغ حد ${limit.limit} مهام مفتوحة؟`) : null;
  const why = [whyPrice, whyOver].filter(Boolean).join(" ") || null;
  const award = () => { setDone(true); notify(t("Awarded", "تمت الترسية"), t("Everyone who bid has been told.", "أُبلغ جميع المتقدمين بالنتيجة."), house(lot.house).teams); };
  if (done) return <AwardPage title={lot.title} home={lot.house} fact={t("Awarded", "تمت الترسية")}><Rest parts={whole ? [] : missing} given={picks} whole={whole} priceOf={priceOf} /></AwardPage>;
  /* What the parts cost if each goes to its lowest bid: the figure to hold against the bids on the whole. */
  const priced = lot.parts.filter((one) => forPart(one.id).length), unpriced = lot.parts.filter((one) => !forPart(one.id).length);
  const cheapest = sum(priced.map((one) => forPart(one.id)[0]!.picks![one.id]!));
  const list = (ones: Part[]) => ({ en: ones.map((one) => one.title.en).join(", "), ar: ones.map((one) => one.title.ar).join("، ") });
  const last = Math.max(...lot.parts.map((one) => one.deadline));
  const pickButton = (who: string, value: number, on: boolean, act: () => void, lowest: boolean, asked: number, wish: number | undefined) => (
    <button key={who} type="button" className="part-bid" aria-pressed={on} disabled={limit.blocks(bidOf(who).open)} onClick={act}><Face id={who} size={30} /><span><strong>{l(person(who).name)}</strong>{lowest && <small>{t("Lowest", "الأقل")}</small>}{limit.full(bidOf(who).open) && <small className="ink-warn">{t("At the limit", "بلغ الحد")}</small>}<Proposed asked={asked} date={wish} /></span><b className="num">{figure(value)}</b></button>);
  return (
    <AwardPage title={lot.title} home={lot.house} fact={t("Choose one bid under each part, or one for the whole task", "اختر عرضًا لكل جزء أو عرضًا واحدًا للمهمة كاملة")}>
      <div className="parts-stage">
        <Panels sewn={Boolean(whole)}>{lot.parts.map((part, i) => { const list = forPart(part.id); const who = whole ?? picks[part.id]; return (
          <Panel key={part.id} n={i + 1} part={part} who={who} points={whole || !who ? undefined : priceOf(who, part.id)}>
            {list.map((one, n) => pickButton(one.who, one.picks![part.id]!, picks[part.id] === one.who, () => { setWhole(null); setPicks((all) => { if (all[part.id] !== one.who) return { ...all, [part.id]: one.who }; const { [part.id]: _gone, ...rest } = all; return rest; }); }, n === 0 && list.length > 1, part.deadline, one.dates?.[part.id]))}
            {!list.length && <p className="part-none">{t("Nobody bid on this part", "لم يتقدم أحد لهذا الجزء")}</p>}
          </Panel>); })}</Panels>
        <section className="whole-side raised">
          <div className={`parts-sum${unpriced.length ? " is-short" : ""}`}><span>{t("Cheapest bid on each part", "أقل عرض في كل جزء")}</span><b className="num">{figure(cheapest)}</b>
            <small>{unpriced.length ? t(`Covers ${priced.length} of ${lot.parts.length} parts. No bid on: ${list(unpriced).en}`, `يشمل ${priced.length} من ${lot.parts.length} أجزاء. بلا عروض: ${list(unpriced).ar}`) : t("Covers every part", "يشمل كل الأجزاء")}</small>
            {priced.length > 0 && <Button kind="quiet" onClick={() => { setWhole(null); setPicks(Object.fromEntries(priced.map((one) => [one.id, forPart(one.id)[0]!.who]))); }}>{t("Choose these", "اختر هذه")}</Button>}</div>
          <h2>{t("Whole task", "المهمة كاملة")}</h2>
          {wholes.map((one, n) => pickButton(one.who, one.whole!, whole === one.who, () => { setPicks({}); setWhole(whole === one.who ? null : one.who); }, n === 0, last, one.deadline))}
          <p className="hint">{t("One person does every part.", "شخص واحد ينفذ كل الأجزاء.")}</p></section>
      </div>
      {(whole || taken.length > 0) && <AwardBar label={whole ? t("Award the whole task", "أرسِ المهمة كاملة") : t(`Award ${taken.length === 1 ? "this part" : `these ${taken.length} parts`}`, "أرسِ الأجزاء المختارة")}
        head={whole ? t(`${person(whole).name.en}, everything for ${points(total)}`, `${person(whole).name.ar}، كل الأجزاء مقابل ${points(total)}`) : t(`${taken.length} of ${lot.parts.length} parts for ${points(total)}`, `${taken.length} من ${lot.parts.length} أجزاء مقابل ${points(total)}`)}
        sub={whole || !missing.length ? t("Nothing is left open.", "لا يبقى أي جزء مفتوح.") : t(`Still open: ${missing.map((one) => one.title.en).join(", ")}. You decide about it next.`, `ما زال مفتوحًا: ${missing.map((one) => one.title.ar).join("، ")}. تقرر بشأنه في الخطوة التالية.`)} why={why} onAward={award} />}
      <ul className="offers-list is-people">{lot.bids.map((one) => <li key={one.who}><Face id={one.who} size={40} /><div className="offers-who"><strong>{l(person(one.who).name)}</strong><History onTime={one.onTime} open={one.open} limit={limit.limit} /><p dir="auto">{l(one.proposal)}</p></div></li>)}</ul>
    </AwardPage>
  );
}

/* ---------- what nobody took ---------- */

type RestProps = { units: number; cuts: (Length & { price: number })[]; parts?: never } | { parts: Part[]; given: Record<string, string>; whole: string | null; priceOf: (who: string, part: string) => number; units?: never };
function Rest(props: RestProps) {
  const { t, l, count } = useText();
  const { go, notify } = useStore();
  const rule = useRule();
  const say = useUnits();
  const bulk = props.parts === undefined;
  const lot = bulk ? BULK_LOT : PARTS_LOT;
  const home = house(lot.house);
  const [left, setLeft] = useState(bulk ? props.units : props.parts.length);
  const [open, setOpen] = useState<Part[]>(bulk ? [] : props.parts);
  const [cuts, setCuts] = useState<Length[]>(bulk ? props.cuts : []);
  const [given, setGiven] = useState<Record<string, string>>(bulk ? {} : props.whole ? Object.fromEntries(PARTS_LOT.parts.map((one) => [one.id, props.whole!])) : props.given);
  const [way, setWay] = useState<"auction" | "assign" | "drop">(initial("way") === "assign" ? "assign" : "auction");
  const [size, setSize] = useState(Math.min(left, Number(rule(lot.house, "bulk.relist_lot") ?? left)));
  const part = open[0];
  const [min, setMin] = useState(bulk ? BULK_LOT.min : part?.min ?? 0);
  const [max, setMax] = useState(bulk ? BULK_LOT.max : part?.max ?? 0);
  const [who, setWho] = useState("");
  const [tried, setTried] = useState(false);
  const [units, setUnits] = useState(Math.min(left, 100));
  const [price, setPrice] = useState(bulk ? 0.15 : part ? Math.round((part.min + part.max) / 2) : 0);
  const [ended, setEnded] = useState<string | null>(null);
  const lots = bulk && size > 0 ? Array.from({ length: Math.ceil(left / size) }, (_, i) => Math.min(size, left - i * size)) : [];
  const what = bulk ? say(left, BULK_LOT.unit) : part ? l(part.title) : "";
  const people = PEOPLE.filter((one) => home.teams.includes(one.team));
  const badRange = !(min > 0) || max < min;
  const relist = () => {
    if (badRange) return setTried(true);
    setEnded(bulk ? t(`${count(lots.length, ["lot is", "lots are"], ["", "", "", ""])} open for bids.`, `فُتح المزاد على ${count(lots.length, ["", ""], ["حصة واحدة", "حصتين", "حصص", "حصة"])}.`) : t(`${what} is open for bids.`, `فُتح المزاد على: ${what}.`));
    notify(t("Published", "نُشر المزاد"), t("Everyone who may bid has been told.", "أُبلغ كل من يحق له التقديم."), home.teams);
  };
  const assign = () => {
    if (!who) return setTried(true);
    notify(t("Assigned", "تم الإسناد"), t(`${person(who).name.en} has been told.`, `أُبلغ ${person(who).name.ar}.`), home.teams);
    if (bulk) { const rest = left - units; setCuts((all) => { const had = all.find((one) => one.who === who); return had ? all.map((one) => (one === had ? { ...one, units: one.units + units } : one)) : [...all, { who, units }]; }); setLeft(rest); setUnits(Math.min(100, rest)); setSize(Math.min(size, rest)); }
    else { setGiven((all) => ({ ...all, [part!.id]: who })); setOpen(open.slice(1)); setLeft(left - 1); }
    setWho(""); setTried(false);
  };
  const range = <div className="pair"><Field label={bulk ? t("Lowest points each", "أقل نقاط للوحدة") : t("Minimum points", "الحد الأدنى للنقاط")} error={badRange ? t("The minimum must be above zero and no higher than the maximum.", "يجب أن يكون الحد الأدنى أكبر من صفر ولا يتجاوز الأقصى.") : undefined}>{(id, note) => <input id={id} aria-describedby={note} className="input num" type="number" step={bulk ? 0.01 : 1} min={0} value={min} onChange={(e) => setMin(Number(e.target.value))} />}</Field>
    <Field label={bulk ? t("Highest points each", "أعلى نقاط للوحدة") : t("Maximum points", "الحد الأقصى للنقاط")}>{(id) => <input id={id} className="input num" type="number" step={bulk ? 0.01 : 1} min={0} value={max} onChange={(e) => setMax(Number(e.target.value))} />}</Field></div>;
  return (
    <>
      {bulk ? <div className="roll-stage raised"><Roll total={BULK_LOT.units} unit={BULK_LOT.unit} cuts={cuts} lots={way === "auction" && left > 0 && !ended ? lots : undefined} /></div>
        : <Panels sewn={Boolean(props.whole)}>{PARTS_LOT.parts.map((one, i) => <Panel key={one.id} n={i + 1} part={one} who={given[one.id]} />)}</Panels>}
      {left === 0 || ended ? (
        <div className="rest-done raised"><span className="rest-seal"><Check size={26} strokeWidth={3} /></span><h2>{ended ?? t("Everything has someone", "لكل شيء من ينفّذه")}</h2><p>{t("Each person's piece is now a card of its own on the board.", "صار لكل شخص بطاقة مستقلة على اللوحة.")}</p><Button kind="solid" onClick={() => go("board", { house: lot.house })}>{t("Open the board", "افتح اللوحة")}</Button></div>
      ) : (
        <section className="rest raised">
          <h2>{bulk ? t(`${what} left`, `يتبقى ${what}`) : t(`${what} is still open`, `ما زال مفتوحًا: ${what}`)}</h2>
          <Choice label={t("What to do with it", "ماذا تفعل به")} value={way} onChange={(v) => { setWay(v); setTried(false); }} options={[{ value: "auction", label: <><Gavel size={16} />{t("Put back in auction", "أعده إلى المزاد")}</> }, { value: "assign", label: <><UserPlus size={16} />{t("Assign to someone", "أسنده إلى شخص")}</> }, { value: "drop", label: <><X size={16} />{t("Not needed", "لم يعد مطلوبًا")}</> }]} />
          {way === "auction" && <>
            {bulk && <Dial slide label={t(`${l(BULK_LOT.unit)} in one lot`, `حجم الحصة الواحدة (${l(BULK_LOT.unit)})`).replace(/^./, (c) => c.toUpperCase())} value={size} onChange={setSize} min={Math.min(10, left)} max={left} step={10} />}
            {range}
            <Button kind="solid" onClick={relist}>{bulk ? t(`Publish ${count(lots.length, ["lot", "lots"], ["", "", "", ""])}`, `انشر ${count(lots.length, ["", ""], ["حصة واحدة", "حصتين", "حصص", "حصة"])}`) : t("Publish this part", "انشر هذا الجزء")}</Button></>}
          {way === "assign" && <>
            <Field label={t("Person", "الشخص")} error={tried && !who ? t("Choose who will do it.", "اختر من سينفذه.") : undefined}>{(id, note) => <select id={id} aria-describedby={note} className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">{t("Choose a person", "اختر شخصًا")}</option>{people.map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>}</Field>
            <div className={bulk ? "dials" : "dials is-one"}>{bulk && <Dial slide label={t(`How many ${l(BULK_LOT.unit)}`, `العدد (${l(BULK_LOT.unit)})`)} value={units} onChange={setUnits} min={1} max={left} step={10} />}
              <Dial slide label={bulk ? t("Points for each one", "النقاط لكل وحدة") : t("Points", "النقاط")} value={price} onChange={setPrice} min={min} max={max} step={bulk ? 0.01 : 1} /></div>
            <Button kind="solid" onClick={assign}>{bulk ? t(`Assign ${say(units, BULK_LOT.unit)} for ${figure(times(units, price))} points`, `أسند ${say(units, BULK_LOT.unit)} مقابل ${figure(times(units, price))} نقطة`) : t(`Assign for ${price} points`, `أسند مقابل ${price} نقطة`)}</Button></>}
          {way === "drop" && <><p className="mid">{t("It closes without being done. The people who already won keep their work.", "يُغلق دون تنفيذ، ويحتفظ الفائزون بأعمالهم.")}</p><Button kind="danger" onClick={() => setEnded(t(`${what} closed`, `أُغلق: ${what}`))}>{t(`Close ${what}`, `أغلق ${what}`)}</Button></>}
        </section>
      )}
    </>
  );
}

/* ---------- publishing ---------- */

export type Kind = "one" | "bulk" | "parts";
const KINDS: { value: Kind; needs?: string; name: Text; about: Text; mark: ReactNode }[] = [
  { value: "one", name: { en: "One task", ar: "مهمة واحدة" }, about: { en: "One person wins it", ar: "يفوز بها شخص واحد" }, mark: <ScrollText size={30} /> },
  { value: "bulk", needs: "bulk.allowed", name: { en: "Many of the same", ar: "كمية من الشيء نفسه" }, about: { en: "Several people share the quantity", ar: "يتقاسم الكمية عدة أشخاص" }, mark: <Ruler size={30} /> },
  { value: "parts", needs: "split.allowed", name: { en: "In parts", ar: "على أجزاء" }, about: { en: "Each part can go to someone else", ar: "قد يذهب كل جزء إلى شخص" }, mark: <Layers size={30} /> },
];
export function KindPicker({ home, value, onChange }: { home: HouseId; value: Kind; onChange: (kind: Kind) => void }) {
  const { t, l } = useText();
  const rule = useRule();
  return <div className="kinds" role="group" aria-label={t("Kind of task", "نوع المهمة")}>{KINDS.filter((one) => !one.needs || rule(home, one.needs)).map((one) => (
    <button key={one.value} type="button" aria-pressed={value === one.value} onClick={() => onChange(one.value)}><span className="kinds-mark" data-kind={one.value} aria-hidden="true">{one.mark}</span><strong>{l(one.name)}</strong><small>{l(one.about)}</small></button>))}</div>;
}

export type BulkDraft = { units: number; unit: Name; min: number; max: number; least: number; most: number | null };
export const badBulk = (d: BulkDraft) => !(d.units > 1) || !(d.min > 0) || d.max < d.min || d.least < 1 || d.least > d.units || (d.most !== null && d.most < d.least);
export function BulkFields({ value, onChange }: { value: BulkDraft; onChange: (value: BulkDraft) => void }) {
  const { t, lang } = useText();
  const set = (patch: Partial<BulkDraft>) => onChange({ ...value, ...patch });
  const number = (key: "units" | "min" | "max" | "least", label: string, step: number, error?: string, hint?: string) => (
    <Field label={label} error={error} hint={hint}>{(id, note) => <input id={id} aria-describedby={note} aria-invalid={Boolean(error)} className="input num" type="number" min={step} step={step} value={value[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />}</Field>);
  const unit = value.unit[lang] || value.unit.en || value.unit.ar;
  const badRange = !(value.min > 0) || value.max < value.min;
  return <>
    <div className="pair">{number("units", t("How many", "الكمية"), 1, value.units > 1 ? undefined : t("Enter two or more.", "أدخل اثنين أو أكثر."))}
      <div className="field"><span className="label">{t("Counted in", "وحدة العد")}</span><NameInputs label={t("Counted in", "وحدة العد")} value={value.unit} onChange={(next) => set({ unit: next })} /><p className="field-hint">{t("As you write it after a number: 300 photos.", "كما تكتبها بعد الرقم: 300 صورة.")}</p></div></div>
    <div className="pair">{number("min", t("Lowest points each", "أقل نقاط للوحدة"), 0.01, badRange ? t("The lowest must be above zero and no higher than the highest.", "يجب أن يكون الأقل أكبر من صفر ولا يتجاوز الأعلى.") : undefined)}{number("max", t("Highest points each", "أعلى نقاط للوحدة"), 0.01)}</div>
    <div className="pair">{number("least", t("Least one person may take", "أقل كمية للشخص"), 1, value.least >= 1 && value.least <= value.units ? undefined : t(`Enter 1 to ${value.units}.`, `أدخل من 1 إلى ${value.units}.`))}
      <Field label={t("Most one person may take", "أكبر كمية للشخص")} hint={t("Leave empty for no limit.", "اتركه فارغًا لعدم وضع حد.")} error={value.most !== null && value.most < value.least ? t("This is below the least.", "هذا أقل من الحد الأدنى للكمية.") : undefined}>{(id, note) => <input id={id} aria-describedby={note} className="input num" type="number" min={1} value={value.most ?? ""} onChange={(e) => set({ most: e.target.value ? Number(e.target.value) : null })} />}</Field></div>
    {!badBulk(value) && <p className="kind-sum">{t("All ", "ستكلف ")}<b>{figure(value.units)} {unit}</b>{t(" will cost ", " من ")}<b className="num">{figure(times(value.units, value.min))}</b>{t(" to ", " إلى ")}<b className="num">{figure(times(value.units, value.max))}</b>{t(" points.", " نقطة.")}</p>}
  </>;
}

export type PartDraft = { id: string; title: string; min: number; max: number; days: number | null };
export const badPart = (one: PartDraft) => !one.title.trim() || !(one.min > 0) || one.max < one.min;
export function PartsFields({ value, onChange, tried, days }: { value: PartDraft[]; onChange: (value: PartDraft[]) => void; tried: boolean; days: number }) {
  const { t } = useText();
  const set = (id: string, patch: Partial<PartDraft>) => onChange(value.map((one) => (one.id === id ? { ...one, ...patch } : one)));
  return <>
    <ol className="part-rows">{value.map((one, i) => { const word = `${t("Part", "الجزء")} ${i + 1}`; const noName = tried && !one.title.trim(); const badRange = !(one.min > 0) || one.max < one.min; return (
      <li key={one.id}><span className="panel-n num" aria-hidden="true">{i + 1}</span>
        <Field label={t("Part name", "اسم الجزء")} error={noName ? t("Name this part or remove it.", "سمِّ هذا الجزء أو أزله.") : undefined}>{(id, note) => <input id={id} aria-describedby={note} aria-invalid={noName} className="input" dir="auto" value={one.title} onChange={(e) => set(one.id, { title: e.target.value })} />}</Field>
        <Field label={t("Minimum", "الأدنى")} error={badRange ? t("Too high", "أعلى من الأقصى") : undefined}>{(id, note) => <input id={id} aria-describedby={note} className="input num" type="number" min={1} value={one.min} onChange={(e) => set(one.id, { min: Number(e.target.value) })} />}</Field>
        <Field label={t("Maximum", "الأقصى")}>{(id) => <input id={id} className="input num" type="number" min={1} value={one.max} onChange={(e) => set(one.id, { max: Number(e.target.value) })} />}</Field>
        <Field label={t("Days", "الأيام")}>{(id) => <input id={id} className="input num" type="number" min={1} placeholder={String(days)} value={one.days ?? ""} onChange={(e) => set(one.id, { days: e.target.value ? Number(e.target.value) : null })} />}</Field>
        <button type="button" className="icon" aria-label={t(`Remove ${word}`, `أزل ${word}`)} disabled={value.length <= 2} onClick={() => onChange(value.filter((it) => it.id !== one.id))}><X size={17} /></button></li>); })}</ol>
    <Button icon={<Plus size={16} />} onClick={() => onChange([...value, { id: `p${Date.now()}`, title: "", min: 10, max: 30, days: null }])}>{t("Add a part", "أضف جزءًا")}</Button>
    <p className="kind-sum">{t("The whole task: ", "المهمة كاملة: ")}<b className="num">{sum(value.map((one) => one.min))}</b>{t(" to ", " إلى ")}<b className="num">{sum(value.map((one) => one.max))}</b>{t(" points.", " نقطة.")}</p>
    <p className="hint">{t("A part without its own days uses the task's deadline. Description, metrics and acceptors come from the task.", "الجزء الذي لا أيام له يأخذ موعد المهمة. ويؤخذ الوصف والمقاييس والمراجعون من المهمة.")}</p>
  </>;
}
