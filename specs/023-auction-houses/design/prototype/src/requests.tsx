import { useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, Check, Clock3, Paperclip, Pencil, Plus, Send, Undo2, X } from "lucide-react";
import { HOUSES, house, person, type HouseId } from "./data";
import { Bar, Count } from "./hero";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Crest, Face, Field, useHouseFill, type Tone } from "./kit";
import { useStore } from "./store";

/** Work asked for without an auction: the form, the employee's own list, and the managers' answers. */
type State = "waiting" | "offered" | "agreed" | "declined" | "withdrawn";
type Ask = { id: string; who: string; house: HouseId; title: Text; asked: number | null; points: number | null; state: State; note?: Text };
const T = (en: string, ar: string): Text => ({ en, ar });
let asks: Ask[] = [
  { id: "r1", who: "nour", house: "studio", title: T("Photos of the entrance", "صور المدخل"), asked: 60, points: 45, state: "offered", note: T("Two photos are enough", "تكفي صورتان") },
  { id: "r2", who: "nour", house: "design", title: T("Sign for the lift", "لافتة المصعد"), asked: 18, points: 18, state: "waiting" },
  { id: "r3", who: "tarek", house: "studio", title: T("Urgent fix for the booking form", "إصلاح عاجل لنموذج الحجز"), asked: 30, points: 30, state: "waiting" },
  { id: "r4", who: "nour", house: "studio", title: T("Urgent price list", "قائمة أسعار عاجلة"), asked: 25, points: 25, state: "agreed" },
  { id: "r5", who: "nour", house: "design", title: T("New chairs", "كراسي جديدة"), asked: 12, points: 12, state: "declined", note: T("The office buys these", "يشتريها المكتب") },
];
const listeners = new Set<() => void>();
const save = (next: Ask[]) => { asks = next; listeners.forEach((tell) => tell()); };
const useAsks = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => asks);
const change = (id: string, patch: Partial<Ask>) => save(asks.map((one) => (one.id === id ? { ...one, ...patch } : one)));
const STATES: Record<State, { name: Text; tone: Tone }> = {
  waiting: { name: T("Waiting for a manager", "بانتظار المدير"), tone: "quiet" }, offered: { name: T("Needs your answer", "بانتظار ردك"), tone: "warn" },
  agreed: { name: T("Agreed", "تم الاتفاق"), tone: "good" }, declined: { name: T("Declined", "مرفوض"), tone: "bad" }, withdrawn: { name: T("Taken back", "مسحوب"), tone: "quiet" },
};

export function AskScreen() {
  const { t, l } = useText();
  const { go, notify, viewer } = useStore();
  const fill = useHouseFill();
  const [home, setHome] = useState<HouseId | null>(null);
  const [title, setTitle] = useState("");
  const [points, setPoints] = useState("");
  const [tried, setTried] = useState(false);
  const chosen = home && house(home);
  const send = () => {
    setTried(true);
    if (!home || !title.trim()) return;
    const n = points ? Number(points) : null;
    save([{ id: `r${asks.length + 1}`, who: viewer, house: home, title: T(title.trim(), title.trim()), asked: n, points: n, state: "waiting" }, ...asks]);
    notify(t("Request sent", "أُرسل الطلب"), title.trim(), house(home).teams);
    go("requests");
  };
  return (
    <div className="page">
      <Bar icon={<Send size={24} />} title={t("Ask to do a task", "اطلب تنفيذ مهمة")} fact={t("A manager answers, without an auction", "يرد عليك مدير دون مزاد")}
        back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("board")}><span>{t("My work", "أعمالي")}</span></Button>} />
      <div className="ask-form">
        <fieldset className="ask-houses"><legend>{t("Which house is it for? (required)", "لأي دار؟ (إلزامي)")}</legend>
          <div>{HOUSES.filter((one) => ["studio", "design", "general"].includes(one.id)).map((one) => (
            <label key={one.id}><input type="radio" name="ask-house" className="sr" checked={home === one.id} onChange={() => setHome(one.id)} /><Crest teams={one.teams} size={36} /><strong>{l(one.name)}</strong></label>
          ))}</div>
          {tried && !home && <p className="field-error" role="alert">{t("Choose the house this work belongs to.", "اختر الدار التي يتبعها هذا العمل.")}</p>}
        </fieldset>
        <section className="form-card ask-letter">
          <span className="ask-cloth cloth" style={chosen ? { background: fill(chosen.teams, "105deg") } : undefined}>{chosen ? <Crest teams={chosen.teams} size={46} rim="#fff" /> : <Send size={30} />}</span>
          <h2 className="ask-title">{t("What you want to do", "ما تريد تنفيذه")}</h2>
          <Field label={t("Title (required)", "العنوان (إلزامي)")} error={tried && !title.trim() ? t("Give the task a title.", "اكتب عنوانًا للمهمة.") : undefined}>{(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Field label={t("Description", "الوصف")}>{(id) => <textarea id={id} className="input" rows={3} dir="auto" />}</Field>
          <div className="row"><Button icon={<Paperclip size={16} />}>{t("Add photos or files", "أضف صورًا أو ملفات")}</Button></div>
          <div className="ask-price">
            <Field label={t("Points you ask for", "النقاط التي تطلبها")} hint={t("Leave it empty and the manager sets the points. You then say yes or no.", "اتركها فارغة ليحددها المدير، ثم توافق أو ترفض.")}>{(id, note) => <input id={id} aria-describedby={note} className="input num ask-points" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ""))} />}</Field>
            <Field label={t("Deadline", "موعد التسليم")}>{(id) => <input id={id} type="date" className="input" />}</Field>
          </div>
        </section>
        {chosen && <details className="form-card ask-more"><summary><Plus size={18} />{t("More about the work", "المزيد عن العمل")}<small>{t("Expected hours, Steps", "الساعات المتوقعة، الخطوات")}</small></summary>
          <div className="ask-fields"><Field label={t("Expected hours", "الساعات المتوقعة")}>{(id) => <input id={id} className="input num" inputMode="numeric" />}</Field><Field label={t("Steps to tick off", "خطوات تُعلَّم عند إنجازها")}>{(id) => <input id={id} className="input" dir="auto" />}</Field></div></details>}
        <div className="ask-send"><Button kind="solid" icon={<Send size={17} />} onClick={send}>{t("Send the request", "أرسل الطلب")}</Button>
          <p className="hint">{t("If it is urgent, you can choose it as “Working on this now” while you wait for the answer.", "إن كان العمل عاجلًا، يمكنك اختياره في «أعمل على هذا الآن» أثناء انتظار الرد.")}</p></div>
      </div>
    </div>
  );
}

function Changed({ ask }: { ask: Ask }) {
  const { t } = useText();
  return <section className="request-changes" aria-label={t("What changed", "ما الذي تغيّر")}><h3>{t("What changed", "ما الذي تغيّر")}</h3>
    <dl><div data-points><dt>{t("Points", "النقاط")}</dt><dd><del className="num">{ask.asked ?? t("Nothing", "لا شيء")}</del></dd><ArrowRight size={18} className="flip" aria-hidden="true" /><dd><ins className="num">{ask.points}</ins></dd></div></dl></section>;
}

export function MyRequests() {
  const { t, l } = useText();
  const { go, viewer } = useStore();
  const list = useAsks().filter((one) => one.who === viewer);
  const [picked, setPicked] = useState<string | null>(null);
  const ask = list.find((one) => one.id === picked) ?? list[0];
  const open = list.filter((one) => one.state === "offered").length;
  return (
    <div className="page">
      <Bar icon={<Send size={24} />} title={t("My requests", "طلباتي")} fact={open ? t(`${open} waiting for your answer`, `بانتظار ردك: ${open}`) : t("Nothing to answer", "لا شيء بانتظار ردك")}
        back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("board")}><span>{t("My work", "أعمالي")}</span></Button>}><Button icon={<Send size={16} />} onClick={() => go("ask")}>{t("Ask to do a task", "اطلب تنفيذ مهمة")}</Button></Bar>
      {ask && <div className="split">
        <ul className="queue" aria-label={t("My requests", "طلباتي")}>{list.map((one) => <li key={one.id}><button type="button" aria-pressed={one.id === ask.id} onClick={() => setPicked(one.id)}><Crest teams={house(one.house).teams} size={34} /><span><strong>{l(one.title)}</strong><small>{l(house(one.house).name)}</small></span><Badge tone={STATES[one.state].tone}>{l(STATES[one.state].name)}</Badge></button></li>)}</ul>
        <article className="pane offer" key={ask.id}>
          <header className="pane-head">{ask.state === "offered" ? <p className="offer-from"><Face id="dalia" size={30} />{t("Dalia Nassar agrees, with changes", "موافقة مع تغييرات من داليا نصار")}</p> : <Badge tone={STATES[ask.state].tone}>{l(STATES[ask.state].name)}</Badge>}
            <h2>{l(ask.title)}</h2></header>
          {ask.note && <blockquote className="request-note">{l(ask.note)}</blockquote>}
          {ask.state === "offered" ? <Changed ask={ask} /> : ask.points !== null && <p className="offer-sum"><Count value={ask.points} /><span>{ask.state === "waiting" ? t("points asked for", "نقطة مطلوبة") : t("points", "نقطة")}</span></p>}
          <div className="row ask-row">
            {ask.state === "offered" && <><Button kind="solid" icon={<Check size={17} />} onClick={() => change(ask.id, { state: "agreed" })}>{t("Accept the changes", "اقبل التغييرات")}</Button><Button onClick={() => change(ask.id, { state: "withdrawn" })}>{t("Say no", "ارفض")}</Button></>}
            {ask.state === "waiting" && <Button icon={<Undo2 size={16} />} onClick={() => change(ask.id, { state: "withdrawn" })}>{t("Take it back", "اسحب الطلب")}</Button>}
            {ask.state === "agreed" && <Button kind="solid" onClick={() => go("board")}>{t("Open my work", "افتح أعمالي")}</Button>}
          </div>
        </article>
      </div>}
    </div>
  );
}

export function ManageRequests() {
  const { t, l } = useText();
  const { go, notify } = useStore();
  const all = useAsks();
  const [tab, setTab] = useState<"waiting" | "offered" | "closed">("waiting");
  const [picked, setPicked] = useState<string | null>(null);
  const [doing, setDoing] = useState<"change" | "decline" | null>(null);
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const inTab = (one: Ask, name: typeof tab) => (name === "closed" ? !["waiting", "offered"].includes(one.state) : one.state === name);
  const count = (name: typeof tab) => all.filter((one) => inTab(one, name)).length;
  const list = all.filter((one) => inTab(one, tab));
  const ask = list.find((one) => one.id === picked) ?? list[0];
  const start = (what: typeof doing, value = "") => { setDoing(what); setText(value); setTried(false); };
  const end = (patch: Partial<Ask>, said: string) => { change(ask!.id, patch); notify(said, l(ask!.title), house(ask!.house).teams); start(null); };
  const who = ask && l(person(ask.who).name);
  return (
    <div className="page">
      <Bar icon={<Send size={24} />} title={t("Requests", "الطلبات")} fact={t(`${count("waiting")} waiting for you`, `بانتظارك: ${count("waiting")}`)} back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("houses")}><span>{t("Houses", "الدور")}</span></Button>} />
      <div className="ask-row row"><Choice label={t("Requests to show", "الطلبات المعروضة")} value={tab} onChange={(next) => { setTab(next); start(null); }} options={[
        { value: "waiting", label: `${t("Waiting for you", "بانتظارك")} ${count("waiting")}` }, { value: "offered", label: `${t("Waiting for the employee", "بانتظار الموظف")} ${count("offered")}` }, { value: "closed", label: t("Settled", "المنتهية") }]} /></div>
      {!ask ? <p className="hint ask-none">{t("No request here.", "لا توجد طلبات هنا.")}</p> : <div className="split">
        <ul className="queue" aria-label={t("Requests", "الطلبات")}>{list.map((one) => <li key={one.id}><button type="button" aria-pressed={one.id === ask.id} onClick={() => { setPicked(one.id); start(null); }}><Face id={one.who} size={34} /><span><strong>{l(one.title)}</strong><small>{l(person(one.who).name)}{t(", ", "، ")}{l(house(one.house).name)}</small></span></button></li>)}</ul>
        <article className="pane offer" key={ask.id}>
          <header className="pane-head"><p className="offer-from"><Face id={ask.who} size={30} />{t(`${who} asks to do this`, `طلب تنفيذ من ${who}`)}</p><h2>{l(ask.title)}</h2><p className="hint">{l(house(ask.house).name)}</p></header>
          {ask.note && <blockquote className="request-note">{l(ask.note)}</blockquote>}
          {doing === "change" ? <>
            <Field label={t("Points for this work (required)", "نقاط هذا العمل (إلزامي)")} error={tried && !text ? t("Set the points.", "حدّد النقاط.") : undefined} hint={t(`${who} asked for ${ask.asked ?? 0}.`, `الرقم المطلوب من ${who}: ${ask.asked ?? 0}.`)}>{(id, note) => <input id={id} aria-describedby={note} className="input num ask-points" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value.replace(/\D/g, ""))} />}</Field>
            <p className="hint ask-none">{t("Below this come the task, its dates, who accepts the work and the task's rules, as in the publish form.", "تليها تفاصيل المهمة ومواعيدها ومن يقبل العمل وقواعد المهمة، كما في نموذج النشر.")}</p>
            <div className="row ask-row"><Button kind="solid" onClick={() => { setTried(true); if (text) end(Number(text) === ask.asked ? { state: "agreed" } : { points: Number(text), state: "offered" }, t("Answer sent", "أُرسل الرد")); }}>{t("Send the answer", "أرسل الرد")}</Button><Button kind="quiet" onClick={() => start(null)}>{t("Go back", "رجوع")}</Button></div>
          </> : <>
            {ask.state === "offered" ? <Changed ask={ask} /> : <p className="offer-sum"><Count value={ask.points ?? 0} /><span>{ask.state === "waiting" ? t("points asked for", "نقطة مطلوبة") : t("points", "نقطة")}</span></p>}
            {doing === "decline" ? <div className="offer-no">
              <Field label={t("Why do you decline? (required)", "لماذا ترفض؟ (إلزامي)")} error={tried && !text.trim() ? t("Write the reason. The employee sees it.", "اكتب السبب، فهو يظهر للموظف.") : undefined}>{(id, note) => <textarea id={id} aria-describedby={note} className="input" rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />}</Field>
              <div className="row ask-row"><Button kind="danger" onClick={() => { setTried(true); if (text.trim()) end({ state: "declined", note: T(text.trim(), text.trim()) }, t("Request declined", "رُفض الطلب")); }}>{t("Decline the request", "ارفض الطلب")}</Button><Button kind="quiet" onClick={() => start(null)}>{t("Go back", "رجوع")}</Button></div></div>
            : (ask.state === "waiting" || ask.state === "offered") ? <div className="row ask-row">
              {ask.state === "waiting" && <Button kind="solid" icon={<Check size={17} />} onClick={() => end({ state: "agreed" }, t("Request agreed", "تم الاتفاق على الطلب"))}>{t("Agree as asked", "وافق كما هو")}</Button>}
              <Button icon={<Pencil size={16} />} onClick={() => start("change", String(ask.points ?? ""))}>{t("Change something", "عدّل شيئًا")}</Button><Button kind="danger" icon={<X size={16} />} onClick={() => start("decline")}>{t("Decline", "ارفض")}</Button></div>
            : <p className="offer-done"><Clock3 size={18} />{l(STATES[ask.state].name)}</p>}
          </>}
        </article>
      </div>}
    </div>
  );
}

/** On My work: the way in. */
export function RequestLinks() {
  const { t } = useText();
  const { go, viewer } = useStore();
  const open = useAsks().filter((one) => one.who === viewer && one.state === "offered").length;
  return <div className="row ask-row"><Button icon={<Send size={16} />} onClick={() => go("ask")}>{t("Ask to do a task", "اطلب تنفيذ مهمة")}</Button><Button kind="quiet" onClick={() => go("requests")}>{t("My requests", "طلباتي")}{open > 0 && <span className="nav-count num">{open}</span>}</Button></div>;
}
