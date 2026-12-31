import { useState } from "react";
import { ArrowRight, Gavel, History, PencilLine, RotateCcw, ShieldAlert, Undo2, Unlock, UserCheck } from "lucide-react";
import { HOUSES, PEOPLE, at, house, person, type HouseId, type Task } from "./data";
import { Bar } from "./hero";
import { useText } from "./i18n";
import { Badge, Button, Empty, Face, Field, Popup, Who } from "./kit";
import { useStore, type Strike } from "./store";

export const BAN_AT = 3;

/** The right to bid, as a wax seal. Each strike cracks it; at the limit it breaks in two. */
export function Seal({ count, of = BAN_AT, size = 72 }: { count: number; of?: number; size?: number }) {
  const { t } = useText();
  const broken = count >= of;
  const cracks = ["M32 32 L26 21 L29 13 L24 5", "M32 32 L45 36 L49 45 L58 48", "M32 32 L22 41 L20 50 L12 55", "M32 32 L43 23 L46 15"];
  const face = <><path d="M32 3c5 0 6 4 11 5s8-1 11 3 0 7 2 12 5 5 5 10-4 5-5 10 1 8-3 11-7 0-12 2-5 5-10 5-5-4-10-5-8 1-11-3 0-7-2-12-5-5-5-10 4-5 5-10-1-8 3-11 7 0 12-2 4-5 9-5Z" className="wax" /><circle cx="32" cy="32" r="19" className="wax-ring" /><path d="M22 38 34 26M30 22l8 8M27 25l3-3M35 33l3-3M20 42h10" className="wax-mark" /></>;
  return (
    <span className={`seal${broken ? " is-broken" : ""}`} style={{ width: size, height: size }} role="img" aria-label={broken ? t("Seal broken: banned from bidding", "الختم مكسور: محظور من التقديم") : t(`${count} of ${of} strikes`, `${count} من ${of} إنذارات`)}>
      <svg viewBox="-4 -2 72 70" width={size} height={size} aria-hidden="true">
        {broken ? <>
          <g className="half-a" style={{ clipPath: "polygon(-10% -10%, 52% -10%, 44% 34%, 56% 60%, 42% 110%, -10% 110%)" }}>{face}</g>
          <g className="half-b" style={{ clipPath: "polygon(54% -10%, 110% -10%, 110% 110%, 45% 110%, 59% 60%, 47% 34%)" }}>{face}</g></>
          : <>{face}{cracks.slice(0, Math.min(count, cracks.length)).map((d) => <path key={d} d={d} className="crack" />)}</>}
      </svg>
    </span>
  );
}

export const activeStrikes = (all: Strike[], who: string) => all.filter((one) => one.who === who && !one.gone);

export function Strikes() {
  const { t } = useText();
  const { strikes, admin } = useStore();
  const [form, setForm] = useState<{ kind: "give" | "lift"; who: string } | null>(null);
  const people = [...new Set(strikes.filter((one) => !one.gone).map((one) => one.who))].map((who) => ({ who, own: activeStrikes(strikes, who) })).sort((a, b) => b.own.length - a.own.length);
  const banned = people.filter((one) => one.own.length >= BAN_AT), marked = people.filter((one) => one.own.length < BAN_AT);
  return (
    <div className="page">
      <Bar icon={<ShieldAlert size={24} />} title={t("Strikes", "الإنذارات")} fact={t(`At ${BAN_AT} strikes a person cannot bid in any house until an admin lifts the ban.`, `عند ${BAN_AT} إنذارات لا يستطيع الشخص التقديم في أي دار حتى يرفع مسؤول الحظر.`)}>
        <Button kind="solid" onClick={() => setForm({ kind: "give", who: "" })}>{t("Give a strike", "أعطِ إنذارًا")}</Button>
      </Bar>
      {people.length === 0 && <Empty art="seal" title={t("Nobody has a strike", "لا أحد لديه إنذار")}>{t("Strikes are always given by hand, with a reason. A missed deadline never gives one.", "تُعطى الإنذارات يدويًا دائمًا مع ذكر السبب. فوات الموعد لا يعطي إنذارًا.")}</Empty>}
      {banned.length > 0 && <section><h2 className="mid">{t("Banned from bidding", "محظورون من التقديم")}</h2>
        <div className="bans">{banned.map((one) => (
          <article key={one.who} className="ban raised">
            <div className="ban-cloth"><Seal count={one.own.length} size={104} /></div>
            <div className="ban-who"><Face id={one.who} size={56} /><Name who={one.who} /><p>{t("Keeps and finishes the work already held.", "يحتفظ بالعمل الذي لديه وينهيه.")}</p></div>
            <Reasons own={one.own} />
            {admin ? <Button kind="solid" icon={<Unlock size={17} />} onClick={() => setForm({ kind: "lift", who: one.who })}>{t("Lift the ban", "ارفع الحظر")}</Button> : <p className="hint">{t("Only an admin can lift the ban.", "رفع الحظر للمسؤول فقط.")}</p>}
          </article>))}</div></section>}
      {marked.length > 0 && <section><h2 className="mid">{t("Still allowed to bid", "ما زال التقديم متاحًا لهم")}</h2>
        <ul className="strike-list">{marked.map((one) => (
          <li key={one.who} className="raised"><Seal count={one.own.length} size={64} />
            <div><Who id={one.who} sub={t(`${one.own.length} of ${BAN_AT} strikes`, `${one.own.length} من ${BAN_AT} إنذارات`)} /></div>
            <Reasons own={one.own} />
            <Button onClick={() => setForm({ kind: "give", who: one.who })}>{t("Give another", "أعطِ إنذارًا آخر")}</Button></li>))}</ul></section>}
      {form?.kind === "give" && <GiveStrike who={form.who} onClose={() => setForm(null)} />}
      {form?.kind === "lift" && <LiftBan who={form.who} onClose={() => setForm(null)} />}
    </div>
  );
}
const Name = ({ who }: { who: string }) => { const { l } = useText(); return <strong className="ban-name">{l(person(who).name)}</strong>; };
export function Reasons({ own }: { own: Strike[] }) {
  const { t, l, date } = useText();
  return <ol className="reasons">{own.map((one) => <li key={one.id}><p>{l(one.reason)}</p><small>{[l(person(one.by).name), l(house(one.house).name), date(at(-one.days * 86_400_000))].join(t(", ", "، "))}</small></li>)}</ol>;
}

/** Shows the seal as it will be after this strike, so nobody bans a person by surprise. */
export function GiveStrike({ who: start, task, onClose }: { who: string; task?: Task; onClose: () => void }) {
  const { t, l } = useText();
  const { strikes, setStrikes, viewer, notify } = useStore();
  const [who, setWho] = useState(start);
  const [home, setHome] = useState<HouseId>(task?.house ?? "studio");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const has = who ? activeStrikes(strikes, who).length : 0, next = has + 1;
  const name = who ? l(person(who).name) : "";
  const send = () => {
    setTried(true);
    if (!who || !reason.trim()) return;
    setStrikes((all) => [...all, { id: Date.now(), who, by: viewer, house: home, days: 0, reason: { en: reason, ar: reason }, ...(task ? { task: task.title } : {}) }]);
    notify(next >= BAN_AT ? t(`${name} is banned from bidding`, `حُظر ${name} من التقديم`) : t("Strike given", "أُعطي الإنذار"), t(`${name} was told, with your reason.`, `وصل الإشعار إلى ${name} مع السبب.`), house(home).teams);
    onClose();
  };
  return (
    <Popup teams={house(home).teams} title={who ? t(`Give ${name} a strike`, `أعطِ ${name} إنذارًا`) : t("Give a strike", "أعطِ إنذارًا")} onClose={onClose}>
      <div className="strike-form">
        <div className={`strike-after${who && next >= BAN_AT ? " is-ban" : ""}`}><Seal key={next} count={who ? next : 0} size={112} />
          <p>{!who ? t("Choose a person to see where this strike leaves them.", "اختر الشخص لترى أثر هذا الإنذار.") : next >= BAN_AT ? t(`This is strike ${next} of ${BAN_AT}. ${name} will be banned from bidding in every house until an admin lifts the ban. Work already held continues.`, `هذا الإنذار ${next} من ${BAN_AT}. سيُحظر ${name} من التقديم في كل الدور حتى يرفع مسؤول الحظر، ويستمر العمل الذي لديه.`) : t(`This is strike ${next} of ${BAN_AT}. ${name} can still bid.`, `هذا الإنذار ${next} من ${BAN_AT}. ما زال بإمكان ${name} التقديم.`)}</p></div>
        {!start && <Field label={t("Person", "الشخص")} {...(tried && !who ? { error: t("Choose who gets the strike.", "اختر من يأخذ الإنذار.") } : {})}>
          {(id, by) => <select id={id} aria-describedby={by} className="input" value={who} onChange={(event) => setWho(event.target.value)}><option value="">{t("Choose a person", "اختر شخصًا")}</option>{PEOPLE.filter((one) => one.id !== viewer).map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>}</Field>}
        {!task && <Field label={t("House", "الدار")}>{(id, by) => <select id={id} aria-describedby={by} className="input" value={home} onChange={(event) => setHome(event.target.value as HouseId)}>{HOUSES.map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>}</Field>}
        {task && <p className="hint">{t(`For the task “${l(task.title)}”.`, `بخصوص مهمة «${l(task.title)}».`)}</p>}
        <Field label={t("What happened", "ما الذي حدث")} hint={t("They read exactly this. Say what you agreed and what went wrong.", "سيقرأ هذا النص كما هو. اذكر ما اتفقتما عليه وما الذي لم يحدث.")} {...(tried && !reason.trim() ? { error: t("Write the reason.", "اكتب السبب.") } : {})}>
          {(id, by) => <textarea id={id} aria-describedby={by} className="input" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
        <div className="row"><Button kind="danger" onClick={send}>{t("Give the strike", "أعطِ الإنذار")}</Button><Button onClick={onClose}>{t("Keep things as they are", "اترك الأمر كما هو")}</Button></div>
      </div>
    </Popup>
  );
}

export function LiftBan({ who, onClose }: { who: string; onClose: () => void }) {
  const { t, l } = useText();
  const { setStrikes, notify } = useStore();
  const [note, setNote] = useState("");
  const name = l(person(who).name);
  return (
    <Popup teams={[person(who).team]} title={t(`Lift the ban on ${name}`, `ارفع الحظر عن ${name}`)} onClose={onClose}>
      <div className="strike-form">
        <div className="strike-after is-mend"><Seal count={BAN_AT} size={84} /><span className="mend-arrow" aria-hidden="true"><ArrowRight size={22} className="flip" /></span><Seal count={0} size={104} />
          <p>{t(`${name} can bid in every house again, starting from zero strikes. The old strikes stay in the history.`, `سيتمكن ${name} من التقديم في كل الدور من جديد، بلا إنذارات. تبقى الإنذارات السابقة في السجل.`)}</p></div>
        <Field label={t("Note for them (optional)", "ملاحظة للشخص (اختيارية)")}>{(id, by) => <textarea id={id} aria-describedby={by} className="input" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />}</Field>
        <div className="row"><Button kind="solid" icon={<Unlock size={17} />} onClick={() => { setStrikes((all) => all.map((one) => (one.who === who ? { ...one, gone: true } : one))); notify(t("Ban lifted", "رُفع الحظر"), t(`${name} was told.`, `وصل الإشعار إلى ${name}.`), [person(who).team]); onClose(); }}>{t("Lift the ban", "ارفع الحظر")}</Button><Button onClick={onClose}>{t("Keep the ban", "أبقِ الحظر")}</Button></div>
      </div>
    </Popup>
  );
}

/** Inside the task pop-up: the work did not happen and comes back to the manager. */
export function TakeBack({ task, onDone, onCancel }: { task: Task; onDone: () => void; onCancel: () => void }) {
  const { t, l, points } = useText();
  const { takeBack, notify, crews } = useStore();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const name = l(person(task.owner!).name);
  const helpers = (crews[task.id] ?? []).filter((one) => one.state === "accepted").length;
  return (
    <section className="takeback" ref={(node) => node?.scrollIntoView({ block: "nearest" })}>
      <h3>{t(`Take the work back from ${name}`, `استرجع العمل من ${name}`)}</h3>
      <ul className="losses">
        <li><b className="num">0</b><span>{t(`points posted. The ${points(task.agreed ?? 0)} agreed are not given${helpers ? " to anyone" : ""}.`, `نقطة تُضاف. لن تُمنح ${points(task.agreed ?? 0)} المتفق عليها${helpers ? " لأي شخص" : ""}.`)}</span></li>
        <li><RotateCcw size={20} /><span>{t("The task comes back to you with its files and comments. Time already tracked stays.", "تعود المهمة إليك بملفاتها وتعليقاتها. يبقى الوقت المسجل كما هو.")}</span></li>
        <li><ShieldAlert size={20} /><span>{t("No strike is given. That is a separate decision.", "لا يُعطى أي إنذار. هذا قرار منفصل.")}</span></li></ul>
      <Field label={t("Why it did not work out", "لماذا لم يكتمل العمل")} hint={t(`${name} reads this.`, `سيقرأ ${name} هذا السبب.`)} {...(tried && !reason.trim() ? { error: t("Write the reason.", "اكتب السبب.") } : {})}>{(id, by) => <textarea id={id} aria-describedby={by} className="input" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
      <div className="row"><Button kind="danger" onClick={() => { setTried(true); if (!reason.trim()) return; takeBack(task.id, { en: reason, ar: reason }); notify(t("The work is back with you", "عاد العمل إليك"), l(task.title), house(task.house).teams); onDone(); }}>{t("Take the work back", "استرجع العمل")}</Button><Button onClick={onCancel}>{t("Leave it with them", "اتركه لديه")}</Button></div>
    </section>
  );
}

/** Work that came back: who had it, who bid before, and the two ways on. */
export function CameBack({ task, onEdit, onAgain }: { task: Task; onEdit: () => void; onAgain: () => void }) {
  const { t, l, date } = useText();
  const { giveTo, notify, strikes } = useStore();
  const back = task.back!;
  const [who, setWho] = useState("");
  const [points, setPoints] = useState("");
  const [tried, setTried] = useState(false);
  const [strike, setStrike] = useState(false);
  const wrong = !(Number(points) > 0);
  return (
    <section className="cameback">
      <div className="cameback-note"><Undo2 size={22} /><p><strong>{t(`${l(person(back.who).name)} did not finish this.`, `لم يُنهِ ${l(person(back.who).name)} هذا العمل.`)}</strong> {l(back.reason)}</p>
        {activeStrikes(strikes, back.who).length < BAN_AT && <Button kind="quiet" onClick={() => setStrike(true)}>{t("Give a strike", "أعطِ إنذارًا")}</Button>}</div>
      <h3>{t("Give it to someone who bid before", "امنحه لمن سبق أن قدّم")}</h3>
      <ul className="earlier">{back.bids.map((bid) => { const banned = activeStrikes(strikes, bid.who).length >= BAN_AT; return (
        <li key={bid.who}><button type="button" aria-pressed={who === bid.who} onClick={() => { setWho(bid.who); setPoints(String(bid.points)); }}><Face id={bid.who} size={44} /><span>{l(person(bid.who).name)}<small>{bid.who === back.who ? t("Had it before", "كان لديه من قبل") : t(`By ${date(at(bid.deadline))}`, `حتى ${date(at(bid.deadline))}`)}{banned && t(", cannot bid", "، لا يستطيع التقديم")}</small></span><b className="num">{bid.points}</b></button></li>); })}</ul>
      <div className="cameback-give"><Field label={t("Person", "الشخص")} {...(tried && !who ? { error: t("Choose a person.", "اختر شخصًا.") } : {})}>{(id, by) => <select id={id} aria-describedby={by} className="input" value={who} onChange={(event) => setWho(event.target.value)}><option value="">{t("Anyone in the house", "أي شخص في الدار")}</option>{PEOPLE.filter((one) => house(task.house).teams.includes(one.team) && one.id !== "dalia").map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>}</Field>
        <Field label={t("Points", "النقاط")} {...(tried && wrong ? { error: t("Enter the points.", "أدخل النقاط.") } : {})}>{(id, by) => <input id={id} aria-describedby={by} className="input num" type="number" min="0.01" step="0.01" value={points} onChange={(event) => setPoints(event.target.value)} />}</Field>
        <Button kind="solid" icon={<UserCheck size={17} />} onClick={() => { setTried(true); if (!who || wrong) return; giveTo(task.id, who, Number(points)); notify(t("Work given", "مُنح العمل"), l(person(who).name), house(task.house).teams); }}>{who ? t(`Give it to ${l(person(who).name)}`, `امنحه إلى ${l(person(who).name)}`) : t("Give the work", "امنح العمل")}</Button></div>
      <div className="row"><Button icon={<PencilLine size={17} />} onClick={onEdit}>{t("Edit the task first", "عدّل المهمة أولًا")}</Button><Button icon={<Gavel size={17} />} onClick={onAgain}>{t("Put it back in auction", "أعدها إلى المزاد")}</Button></div>
      {strike && <GiveStrike who={back.who} task={task} onClose={() => setStrike(false)} />}
    </section>
  );
}

/** For the employee: nothing at all without strikes, a calm line with some, the full story when banned. */
export function Standing({ compact }: { compact?: boolean }) {
  const { t } = useText();
  const { strikes, viewer } = useStore();
  const [open, setOpen] = useState(false);
  const own = activeStrikes(strikes, viewer);
  if (own.length === 0) return null;
  const banned = own.length >= BAN_AT;
  if (compact && !banned) return null;
  return (
    <section className={`standing-note raised${banned ? " is-ban" : ""}`}>
      <Seal count={own.length} size={banned ? 104 : 72} />
      <div><h2>{banned ? t("You cannot bid at the moment", "لا يمكنك التقديم حاليًا") : t(`${own.length} of ${BAN_AT} strikes`, `${own.length} من ${BAN_AT} إنذارات`)}</h2>
        <p>{banned ? t("You have reached the limit of strikes, so bidding is closed to you in every house. Finish the work you hold as usual. An admin can lift this.", "بلغت حد الإنذارات، لذلك أُغلق التقديم أمامك في كل الدور. أكمل العمل الذي لديك كالمعتاد. يمكن لمسؤول رفع الحظر.") : t(`You can still bid. At ${BAN_AT} you cannot, until an admin lifts it.`, `ما زال بإمكانك التقديم. عند ${BAN_AT} يتوقف حتى يرفعه مسؤول.`)}</p>
        <Button kind="quiet" icon={<History size={16} />} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t("Hide the reasons", "أخفِ الأسباب") : t("Read the reasons", "اقرأ الأسباب")}</Button>
        {open && <Reasons own={own} />}</div>
    </section>
  );
}
export const useBanned = () => { const { strikes } = useStore(); return (who: string) => activeStrikes(strikes, who).length >= BAN_AT; };
export const BannedBadge = ({ who }: { who: string }) => { const { t } = useText(); const { strikes } = useStore(); return activeStrikes(strikes, who).length >= BAN_AT ? <Badge tone="warn" icon={<ShieldAlert size={13} />}>{t("Banned", "محظور")}</Badge> : null; };
