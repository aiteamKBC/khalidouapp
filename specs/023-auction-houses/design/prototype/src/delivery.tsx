import { useState } from "react";
import { Check, Circle, Clock, FileText } from "lucide-react";
import { at, house, person, type ReviewItem } from "./data";
import { useText } from "./i18n";
import { Badge, Button, Crest, Empty, Face, Field, Who } from "./kit";
import { Count, Hero, HeroStats } from "./hero";
import { pointsOf, restOf } from "./helpers";
import { useStore, type Ticket } from "./store";

/** The sample submissions and the board tasks they belong to. */
const TASK_OF: Record<string, string> = { r1: "t9", r2: "t8", r3: "t6" };
const openTickets = (tickets: Ticket[]) => tickets.filter((ticket) => ticket.state !== "closed").length;

export function Chain({ item }: { item: ReviewItem }) {
  const { t, l } = useText();
  return (
    <ol className="chain chain-row">
      {item.chain.map((id, i) => (
        <li key={id} className={i < item.step ? "is-done" : i === item.step ? "is-now" : ""}>
          <span className="chain-dot">{i < item.step ? <Check size={14} /> : <Circle size={8} fill="currentColor" />}</span>
          <span><strong>{l(person(id).name)}</strong><small>{i < item.step ? t("Accepted", "قَبِل العمل") : i === item.step ? t("Reviewing now", "يراجع الآن") : t("Next", "التالي")}</small></span>
        </li>
      ))}
    </ol>
  );
}

const SHOTS = [["9:12", 0], ["10:47", 1], ["11:30", 2], ["13:05", 0], ["14:22", 1], ["15:40", 2]] as const;
function Shots() {
  const { t } = useText();
  return (
    <figure className="shots">
      <figcaption>{t("Screenshots taken while this task was selected (sample frames)", "لقطات أُخذت أثناء اختيار هذه المهمة (نماذج)")}</figcaption>
      <div>{SHOTS.map(([time, kind]) => (
        <span key={time} className={`shot shot-${kind}`}><span aria-hidden="true"><i /><i /><i /></span><small className="num">{time}</small></span>
      ))}</div>
    </figure>
  );
}

export function Review() {
  const { t, l, dateTime, points } = useText();
  const { reviews, setReviews, viewer, tickets, go, notify, crews } = useStore();
  const queue = reviews.filter((item) => item.chain[item.step] === viewer).sort((a, b) => a.submitted - b.submitted);
  const [picked, setPicked] = useState("");
  const [bonus, setBonus] = useState(0);
  const [why, setWhy] = useState("");
  const [tried, setTried] = useState(false);
  const item = queue.find((one) => one.id === picked) ?? queue[0];
  const head = (
    <Hero art="lens" title={t("Waiting for my review", "بانتظار مراجعتي")} sub={t("Oldest work first. Points stay pending until the last person accepts.", "الأقدم أولًا. تبقى النقاط معلّقة حتى يقبل آخر مراجع.")}>
      <HeroStats items={[{ label: t("Waiting for you", "بانتظارك"), value: queue.length, live: queue.length > 0 }, { label: t("Points pending", "نقاط معلّقة"), value: queue.reduce((n, one) => n + one.points, 0) }]} /></Hero>
  );
  if (!item) return <div className="page">{head}<Empty art="laurel" title={t("Nothing is waiting for you", "لا يوجد عمل بانتظارك")} action={<Button onClick={() => go("leaderboard")}>{t("See the leaderboard", "افتح لوحة الصدارة")}</Button>}>{t("When someone submits work and it is your turn to accept it, it appears here.", "عندما يُسلَّم عمل ويأتي دورك في القبول سيظهر هنا.")}</Empty></div>;
  const last = item.step === item.chain.length - 1;
  const blocking = item.id === "r3" ? openTickets(tickets) : 0;
  const total = Math.floor((Math.round(item.points * 100) * (100 + bonus) + 50) / 100) / 100;
  const crew = crews[TASK_OF[item.id]!] ?? [];
  const parts = crew.map((one) => ({ who: one.who, percent: one.percent, points: pointsOf(total, one.percent) }));
  const split = [{ who: item.who, percent: 100 - parts.reduce((n, one) => n + one.percent, 0), points: restOf(total, parts.map((one) => one.points)) }, ...parts];
  const accept = () => {
    setTried(true);
    if (bonus > 0 && !why.trim()) return;
    setReviews(reviews.flatMap((one) => (one.id !== item.id ? [one] : last ? [] : [{ ...one, step: one.step + 1 }])));
    notify(t("Accepted", "قُبل العمل"), last ? t(`${total} points posted to ${split.map((one) => person(one.who).name.en).join(" and ")}.`, `أُضيفت ${points(total)} إلى: ${split.map((one) => person(one.who).name.ar).join("، ")}.`) : t(`Passed to ${person(item.chain[item.step + 1]!).name.en}.`, `انتقل العمل إلى ${person(item.chain[item.step + 1]!).name.ar}.`), house(item.house).teams);
    setBonus(0); setWhy(""); setTried(false);
  };
  return (
    <div className="page">
      {head}
      <div className="split">
        <ul className="queue" aria-label={t("Work waiting", "أعمال بانتظارك")}>
          {queue.map((one) => (
            <li key={one.id}><button type="button" aria-pressed={one.id === item.id} onClick={() => { setPicked(one.id); setBonus(0); }}>
              <Face id={one.who} size={34} />
              <span><strong>{l(one.title)}</strong><small>{l(person(one.who).name)}</small><small>{dateTime(at(one.submitted))}</small></span>
              {one.id === "r3" && openTickets(tickets) > 0 && <Badge tone="warn">{t("Tickets", "تذاكر")} <span className="num">{openTickets(tickets)}</span></Badge>}
            </button></li>
          ))}
        </ul>
        <article className="pane">
          <header className="pane-head">
            <Crest teams={house(item.house).teams} size={52} rim="transparent" /><h2>{l(item.title)}</h2>
            <p className="bid-price"><Count value={item.points} /><small>{t("points pending", "نقطة معلّقة")}</small></p>
          </header>
          <Chain item={item} />
          <section><h3>{t(`Submission ${item.revision}`, `التسليم ${item.revision}`)}</h3><Who id={item.who} sub={dateTime(at(item.submitted))} />
            <p className="lead">{l(item.note)}</p>
            <ul className="bid-links"><li><FileText size={15} /><bdi>read-me.pdf</bdi></li><li><FileText size={15} /><bdi>deliverables.zip</bdi></li></ul></section>
          <section><h3>{t("Time and evidence", "الوقت والأدلة")}</h3>
            <p className="tracked"><Clock size={18} /><span className="num">{item.tracked}</span> {t("tracked on this task", "ساعة مسجّلة على هذه المهمة")}</p><Shots /></section>
          {last && blocking === 0 && (
            <section className="bonus"><h3>{t("Bonus", "المكافأة")}</h3>
              <label className="bonus-row"><span>{t("Extra, up to 20%", "إضافة حتى 20%")}</span><input type="range" min={0} max={20} value={bonus} onChange={(e) => setBonus(Number(e.target.value))} /><output className="num">{bonus}%</output></label>
              {bonus > 0 && <Field label={t("Reason for the bonus", "سبب المكافأة")} error={tried && !why.trim() ? t("Write why this work earned a bonus.", "اكتب سبب استحقاق هذا العمل للمكافأة.") : undefined}>{(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>}
            </section>
          )}
          {crew.length > 0 && <section><h3>{t("Who receives the points", "من يحصل على النقاط")}</h3>
            <ul className="payout">{split.map((one) => <li key={one.who}><Face id={one.who} size={36} /><span><strong>{l(person(one.who).name)}</strong><span><Count value={one.points} /> <small>{t(`points, ${one.percent}%`, `نقطة، ${one.percent}%`)}</small></span></span></li>)}</ul></section>}
          <footer className="pane-foot">
            {blocking > 0 && <p className="ink-warn">{t("Close every ticket before you accept this work.", "أغلق جميع التذاكر قبل قبول العمل.")}</p>}
            <Button kind="solid" disabled={blocking > 0} onClick={accept}>{last ? t(`Accept and post ${total} points`, `اقبل وأضف ${points(total)}`) : t("Accept and pass on", "اقبل ومرّر العمل")}</Button>
            <Button onClick={() => go("ticket")}>{blocking ? t("Go to the tickets", "انتقل إلى التذاكر") : t("Open a ticket", "افتح تذكرة")}</Button>
          </footer>
        </article>
      </div>
    </div>
  );
}

export function TicketScreen() {
  const { t, l, dateTime, count } = useText();
  const { tickets, setTickets, viewer, notify } = useStore();
  const [picked, setPicked] = useState(3);
  const [draft, setDraft] = useState("");
  const ticket = tickets.find((one) => one.id === picked) ?? tickets[0]!;
  const left = openTickets(tickets);
  const owner = viewer === "nour";
  const state = {
    open: { tone: "warn" as const, name: t("Open", "مفتوحة") },
    fixed: { tone: "info" as const, name: t("Marked fixed", "أُصلحت") },
    closed: { tone: "good" as const, name: t("Closed", "مغلقة") },
  };
  const update = (patch: Partial<Ticket>) => setTickets(tickets.map((one) => (one.id === ticket.id ? { ...one, ...patch } : one)));
  const send = (extra: Partial<Ticket> = {}) => {
    const text = draft.trim();
    update({ ...extra, ...(text ? { messages: [...ticket.messages, { by: viewer, hours: 0, text: { en: text, ar: text } }] } : {}) });
    setDraft("");
  };
  return (
    <div className="page">
      <Hero art="ticket" title={t("Course page header and hero", "رأس صفحة الدورة والواجهة الرئيسية")} sub={<>{left ? t(`${count(left, ["ticket", "tickets"], ["", "", "", ""])} to settle before this work can be accepted.`, `المتبقي قبل قبول العمل: ${count(left, ["", ""], ["تذكرة واحدة", "تذكرتان", "تذاكر", "تذكرة"])}.`) : t("Every ticket is closed. The work can be accepted.", "أُغلقت جميع التذاكر، ويمكن قبول العمل.")}</>}>
        <ol className="settled" aria-label={t("Tickets settled", "التذاكر المنتهية")}>{[...tickets].reverse().map((one) => <li key={one.id} data-state={one.state}>{one.state === "closed" ? <Check size={16} /> : <span className="num">{one.id}</span>}<span className="sr">{state[one.state].name}</span></li>)}</ol>
        {owner && <Button kind="solid" disabled={tickets.some((one) => one.state === "open")} onClick={() => notify(t("Resubmitted", "أُعيد التسليم"), t("Dalia Nassar will review it again.", "ستراجعه داليا نصار مرة أخرى."), ["ai", "design"])}>{t("Resubmit the work", "أعد تسليم العمل")}</Button>}
      </Hero>
      <div className="split">
        <ul className="queue" aria-label={t("Tickets", "التذاكر")}>
          {tickets.map((one) => (
            <li key={one.id}><button type="button" aria-pressed={one.id === ticket.id} onClick={() => setPicked(one.id)}>
              <span className="ticket-no num">{one.id}</span><span><strong>{l(one.title)}</strong><small>{l(person(one.by).name)}</small></span><Badge tone={state[one.state].tone}>{state[one.state].name}</Badge></button></li>
          ))}
        </ul>
        <article className="pane">
          <header className="pane-head"><h2>{l(ticket.title)}</h2><Badge tone={state[ticket.state].tone}>{state[ticket.state].name}</Badge></header>
          <ol className="thread">
            {ticket.messages.map((message, i) => (
              <li key={i} className={message.by === viewer ? "is-me" : ""}><Face id={message.by} size={32} />
                <div><p><strong>{l(person(message.by).name)}</strong><small>{dateTime(at(-message.hours * 3_600_000))}</small></p><p dir="auto">{l(message.text)}</p></div></li>
            ))}
          </ol>
          {ticket.state === "closed" ? <p className="hint">{t(`Closed by ${person(ticket.by).name.en}.`, `أغلقها ${person(ticket.by).name.ar}.`)}</p> : (
            <div className="composer">
              <Field label={t("Reply", "رد")}>{(id) => <textarea id={id} className="input" rows={3} dir="auto" value={draft} onChange={(e) => setDraft(e.target.value)} />}</Field>
              <div className="row">
                <Button onClick={() => send()} disabled={!draft.trim()}>{t("Send reply", "أرسل الرد")}</Button>
                {owner && ticket.state === "open" && <Button kind="solid" onClick={() => send({ state: "fixed" })}>{t("Mark fixed", "تم الإصلاح")}</Button>}
                {!owner && ticket.by === viewer && <Button kind="solid" onClick={() => send({ state: "closed" })}>{t("Close ticket", "أغلق التذكرة")}</Button>}
                {!owner && ticket.by === viewer && ticket.state === "fixed" && <Button onClick={() => send({ state: "open" })}>{t("Still broken", "لم تُحل بعد")}</Button>}
              </div>
              <p className="hint">{ticket.by === viewer ? t("You opened this ticket, so only you can close it.", "أنت من فتح التذكرة، فلا يغلقها غيرك.") : t(`Only ${person(ticket.by).name.en} can close this ticket.`, `لا يغلق هذه التذكرة إلا ${person(ticket.by).name.ar}.`)}</p>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
