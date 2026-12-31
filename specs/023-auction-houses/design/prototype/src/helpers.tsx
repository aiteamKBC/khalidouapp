import { useId, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Clock3, HeartHandshake, Minus, Plus, Search, Undo2, X } from "lucide-react";
import { CATALOGUE } from "./catalogue";
import { PEOPLE, TEAMS, at, house, person, type HouseId, type Task } from "./data";
import { Bar, Count } from "./hero";
import { useText } from "./i18n";
import { Badge, Button, Crest, Empty, Face, Field, usePersonFill, type Tone } from "./kit";
import { useStore, type Share } from "./store";

/** Exactly what will be posted: a share is cut to the cent, and every leftover cent stays with the winner. */
export const pointsOf = (total: number, percent: number) => Math.floor((Math.round(total * 100) * percent) / 100) / 100;
export const restOf = (total: number, parts: number[]) => (Math.round(total * 100) - parts.reduce((n, one) => n + Math.round(one * 100), 0)) / 100;
export const kept = (crew: Share[]) => 100 - crew.reduce((n, one) => n + one.percent, 0);
export const joined = (crew: Share[] = []) => crew.filter((one) => one.state === "accepted");

export function useRule() {
  const { saved } = useStore();
  return (home: HouseId, key: string) => saved[home]?.[key] ?? saved.company?.[key] ?? CATALOGUE.find((one) => one.key === key)?.value;
}

/* ---------- the pennons: one task's points, hung from one rail ---------- */

/**
 * Each pennon is as wide as its share. An answered share hangs full length under a seal; one still
 * waiting is short and pale, so an open question is visible without reading. The words are in the list.
 */
export function Pennons({ owner, total, crew, me, low }: { owner: string; total: number; crew: Share[]; me?: string; low?: boolean }) {
  const { t, l, points } = useText();
  const fill = usePersonFill();
  const helpers = crew.map((one) => ({ ...one, points: pointsOf(total, one.percent) }));
  const rest = restOf(total, helpers.map((one) => one.points));
  const all: (Pick<Share, "who" | "percent" | "state"> & { points: number })[] = [{ who: owner, percent: kept(crew), state: "accepted", points: rest }, ...helpers];
  return (
    <div className={`pennons${low ? " is-low" : ""}`} role="img"
      aria-label={all.map((one) => `${l(person(one.who).name)}: ${one.percent}%, ${points(one.points)}`).join(t("; ", "؛ "))}>
      {all.map((one) => (
        <div key={one.who} className="pennon" data-state={one.state} data-me={one.who === me || undefined} style={{ flexGrow: one.percent }}>
          <div className="pennon-cloth cloth" style={{ "--p": fill(one.who) } as React.CSSProperties}>
            <Face id={one.who} size={low ? 26 : 34} />
            <strong className="num">{one.percent}%</strong>
            <span>{one.state === "declined" ? t("Declined", "مرفوضة") : points(one.points)}</span>
          </div>
          {one.who !== owner && one.state === "accepted" && <span className="pennon-seal"><Check size={15} strokeWidth={3.4} /></span>}
        </div>
      ))}
    </div>
  );
}

const useAnswer = () => {
  const { t } = useText();
  return (state: Share["state"]): { tone: Tone; name: string } => ({
    draft: { tone: "quiet" as const, name: t("Not sent yet", "لم تُرسل بعد") },
    waiting: { tone: "warn" as const, name: t("Waiting for an answer", "بانتظار الرد") },
    accepted: { tone: "good" as const, name: t("Accepted", "مقبولة") },
    declined: { tone: "bad" as const, name: t("Declined", "مرفوضة") },
    approval: { tone: "warn" as const, name: t("Waiting for the manager", "بانتظار المدير") },
  })[state];
};

/* ---------- the winner divides his points ---------- */

export function ShareWork() {
  const { t, l, points, count } = useText();
  const { tasks, taskId, crews, setCrew, go, notify, viewer } = useStore();
  const rule = useRule();
  const answer = useAnswer();
  const [find, setFind] = useState("");
  const task = tasks.find((one) => one.id === taskId && one.owner === viewer) ?? tasks.find((one) => one.id === "t14")!;
  const crew = crews[task.id] ?? [];
  const total = task.agreed ?? 0;
  const least = Number(rule(task.house, "helpers.keep_percent"));
  const most = rule(task.house, "helpers.max_people") as number | null;
  const mine = kept(crew);
  const drafts = crew.filter((one) => one.state === "draft");
  const open = crew.filter((one) => one.state !== "accepted");
  const declined = crew.filter((one) => one.state === "declined");
  const edit = (who: string, patch: Partial<Share>) => setCrew(task.id, crew.map((one) => (one.who === who ? { ...one, ...patch } : one)));
  const drop = (who: string) => setCrew(task.id, crew.filter((one) => one.who !== who));
  const full = most !== null && crew.length >= most;
  const room = mine - least;
  const people = PEOPLE.filter((one) => house(task.house).teams.includes(one.team) && one.id !== viewer && !crew.some((it) => it.who === one.id)
    && (!find.trim() || `${one.name.en} ${one.name.ar}`.toLowerCase().includes(find.trim().toLowerCase())));
  const send = () => {
    setCrew(task.id, crew.map((one) => (one.state === "draft" ? { ...one, state: "waiting" } : one)));
    notify(t("Shares offered", "أُرسلت الحصص"), t("Each helper has been asked. The house manager can see the shares too.", "وصل الطلب إلى كل مساعد، ويرى مدير الدار الحصص أيضًا."), house(task.house).teams);
  };
  return (
    <div className="page">
      <Bar crest={house(task.house).teams} title={t("Share this work", "شارك هذا العمل")} fact={l(task.title)}
        back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("board")}><span>{t("My work", "أعمالي")}</span></Button>} />
      <div className="share-layout">
        <div className="pane share-pane">
          <header className="share-head">
            <p className="share-total"><Count value={total} /><span>{t("points to share", "نقطة للتقاسم")}</span></p>
            <Pennons owner={viewer} total={total} crew={crew} me={viewer} />
          </header>
          {declined.length > 0 && (
            <p className="share-alert" role="status">{t(`${declined.map((one) => person(one.who).name.en).join(" and ")} declined. Set the shares again: offer that part to someone else, or keep it.`, `رُفضت حصة ${declined.map((one) => person(one.who).name.ar).join(" وحصة ")}. حدّد الحصص من جديد: اعرض هذا الجزء على شخص آخر أو احتفظ به.`)}</p>
          )}
          <ul className="shares">
            {[...drafts].reverse().concat(crew.filter((one) => one.state !== "draft")).map((one) => (
              <ShareRow key={one.who} share={one} total={total} max={one.percent + room} status={<Badge tone={answer(one.state).tone}>{answer(one.state).name}</Badge>}
                onChange={(patch) => edit(one.who, patch)} onDrop={() => drop(one.who)} />
            ))}
            <li className="share-row is-owner">
              <Face id={viewer} size={40} />
              <div className="share-who"><strong>{t("You", "أنت")}</strong><small>{crew.length ? t("You keep whatever you don't share.", "يبقى لك كل ما لا تشاركه.") : t("The whole task is yours until you add a helper.", "المهمة كلها لك حتى تضيف مساعدًا.")}</small></div>
              <Figure percent={mine} value={restOf(total, crew.map((one) => pointsOf(total, one.percent)))} />
            </li>
          </ul>
          <footer className="pane-foot share-foot">
            {drafts.length > 0
              ? <Button kind="solid" onClick={send}>{t(drafts.length === 1 ? "Send the offer" : `Send ${drafts.length} offers`, drafts.length === 1 ? "أرسل العرض" : `أرسل ${count(drafts.length, ["", ""], ["", "العرضين", "عروض", "عرضًا"])}`)}</Button>
              : open.length === 0 && crew.length > 0 && <Badge tone="good" icon={<Check size={14} />}>{t("Every share is accepted", "كل الحصص مقبولة")}</Badge>}
            <p className="hint">{open.length > 0
              ? t("You can work now. To hand in the work, every share must be accepted or taken back.", "يمكنك العمل الآن. ولتسليم العمل يجب قبول كل حصة أو سحبها.")
              : crew.length > 0 ? t(`When the work is accepted, ${points(total)} and any bonus are divided this way.`, `عند قبول العمل تُقسَّم ${points(total)} وأي مكافأة بهذه النسب.`)
              : t("Helpers join from this house and answer before they start.", "ينضم المساعدون من هذه الدار، ويردّون قبل أن يبدؤوا.")}</p>
          </footer>
        </div>
        <aside className="pane share-add" aria-labelledby="add-helper">
          <h2 id="add-helper">{t("Add a helper", "أضف مساعدًا")}</h2>
          {full || room < 1 ? <p className="hint">{full ? t(`This house allows ${count(most!, ["helper", "helpers"], ["", "", "", ""])} on a task.`, `تسمح هذه الدار بعدد محدد من المساعدين في المهمة: ${most}.`) : t(`You must keep at least ${least}%. Lower a share to add someone.`, `يجب أن تحتفظ بنسبة ${least}% على الأقل. خفّض حصة لإضافة شخص.`)}</p> : <>
            <label className="search"><Search size={17} aria-hidden="true" /><span className="sr">{t("Find someone in this house", "ابحث عن شخص في الدار")}</span><input type="search" dir="auto" value={find} placeholder={t("Name", "الاسم")} onChange={(e) => setFind(e.target.value)} /></label>
            <ul className="pick-people">{people.map((one) => (
              <li key={one.id}><button type="button" onClick={() => { setCrew(task.id, [...crew, { who: one.id, percent: Math.min(20, room), state: "draft" }]); setFind(""); }}>
                <Face id={one.id} size={34} /><span><strong>{l(one.name)}</strong><small>{l(TEAMS[one.team].name)}</small></span><Plus size={18} aria-hidden="true" /><span className="sr">{t("Add", "أضف")}</span></button></li>
            ))}</ul>
            {people.length === 0 && <p className="hint">{find ? t("Nobody in this house has that name.", "لا يوجد في هذه الدار من يحمل هذا الاسم.") : t("Everyone in this house is already helping.", "كل من في هذه الدار يساعدون بالفعل.")}</p>}
          </>}
        </aside>
      </div>
    </div>
  );
}

const Figure = ({ percent, value }: { percent: number; value: number }) => {
  const { points } = useText();
  return <p className="share-figure"><b className="num">{percent}%</b><small>{points(value)}</small></p>;
};

function ShareRow({ share, total, max, status, onChange, onDrop }: { share: Share; total: number; max: number; status: ReactNode; onChange: (patch: Partial<Share>) => void; onDrop: () => void }) {
  const { t, l } = useText();
  const id = useId();
  const name = person(share.who).name;
  const draft = share.state === "draft";
  const set = (value: number) => onChange({ percent: Math.max(1, Math.min(max, value)) });
  return (
    <li className="share-row" data-state={share.state}>
      <Face id={share.who} size={40} />
      <div className="share-who"><span className="share-name"><strong>{l(name)}</strong>{status}</span>{!draft && share.job && <small dir="auto">{l(share.job)}</small>}{share.state === "declined" && share.reason && <blockquote dir="auto">{l(share.reason)}</blockquote>}</div>
      <Figure percent={share.percent} value={pointsOf(total, share.percent)} />
      {draft ? (
        <div className="share-edit">
          <div className="share-slide">
            <button type="button" className="icon" aria-label={t(`One percent less for ${name.en}`, `أقل بواحد بالمئة لحصة ${name.ar}`)} disabled={share.percent <= 1} onClick={() => set(share.percent - 1)}><Minus size={17} /></button>
            <input type="range" min={1} max={max} value={share.percent} aria-label={t(`Share for ${name.en}`, `حصة ${name.ar}`)} aria-valuetext={`${share.percent}%`} onChange={(e) => set(Number(e.target.value))} />
            <button type="button" className="icon" aria-label={t(`One percent more for ${name.en}`, `أكثر بواحد بالمئة لحصة ${name.ar}`)} disabled={share.percent >= max} onClick={() => set(share.percent + 1)}><Plus size={17} /></button>
          </div>
          <div className="field"><label htmlFor={id}>{t("What they will do (optional)", "ما الذي سينفذه (اختياري)")}</label>
            <input id={id} className="input" dir="auto" value={share.job ? l(share.job) : ""} onChange={(e) => onChange({ job: { en: e.target.value, ar: e.target.value } })} /></div>
          <Button kind="quiet" icon={<X size={16} />} onClick={onDrop}>{t("Remove", "إزالة")}</Button>
        </div>
      ) : (
        <div className="share-do">
          {share.state === "waiting" && <Button icon={<Undo2 size={16} />} onClick={onDrop}>{t("Take back", "اسحب العرض")}</Button>}
          {share.state === "declined" && <><Button onClick={onDrop}>{t("Keep it myself", "أحتفظ به")}</Button><Button onClick={() => onChange({ state: "draft" })}>{t("Offer again", "اعرض من جديد")}</Button></>}
          {share.state === "accepted" && <Button onClick={() => onChange({ state: "draft" })}>{t("Change", "غيّر")}</Button>}
        </div>
      )}
    </li>
  );
}

/* ---------- the helper answers ---------- */

export type Offer = { task: Task; share: Share };
export function useOffers(): Offer[] {
  const { tasks, crews, viewer } = useStore();
  return tasks.flatMap((task) => (crews[task.id] ?? []).filter((one) => one.who === viewer).map((share) => ({ task, share })));
}

export function Offers() {
  const { t, l, date } = useText();
  const { crews, setCrew, viewer, go, notify, taskId } = useStore();
  const rule = useRule();
  const answer = useAnswer();
  const offers = useOffers();
  const [picked, setPicked] = useState(taskId);
  const [saying, setSaying] = useState(false);
  const [why, setWhy] = useState("");
  const waiting = offers.filter((one) => one.share.state === "waiting").length;
  const offer = offers.find((one) => one.task.id === picked) ?? offers[0];
  const head = <Bar icon={<HeartHandshake size={26} />} title={t("Shares offered to you", "حصص معروضة عليك")}
    fact={waiting ? t(`${waiting} waiting for your answer`, `بانتظار ردك: ${waiting}`) : t("Nothing to answer", "لا شيء بانتظار ردك")}
    back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("board")}><span>{t("My work", "أعمالي")}</span></Button>} />;
  if (!offer) return <div className="page">{head}<Empty art="banners" title={t("Nobody has asked for your help yet", "لم يطلب أحد مساعدتك بعد")} action={<Button onClick={() => go("auctions")}>{t("See open auctions", "المزادات المفتوحة")}</Button>}>{t("When someone in your house offers you part of their work, the share and its points appear here.", "عندما يعرض عليك شخص من دارك جزءًا من عمله ستظهر هنا الحصة ونقاطها.")}</Empty></div>;
  const { task, share } = offer;
  const total = task.agreed ?? 0;
  const from = person(task.owner!);
  const reply = (patch: Partial<Share>) => { setCrew(task.id, crews[task.id]!.map((one) => (one.who === viewer ? { ...one, ...patch } : one))); setSaying(false); setWhy(""); };
  const accept = () => {
    const ask = Boolean(rule(task.house, "helpers.manager_approves"));
    reply({ state: ask ? "approval" : "accepted" });
    notify(t("Share accepted", "قُبلت الحصة"), t(`${from.name.en} and the house manager have been told.`, `وصل الخبر إلى ${from.name.ar} ومدير الدار.`), house(task.house).teams);
  };
  const decline = () => {
    reply({ state: "declined", ...(why.trim() ? { reason: { en: why.trim(), ar: why.trim() } } : {}) });
    notify(t("Share declined", "رُفضت الحصة"), t(`${from.name.en} will set the shares again.`, `ستُحدَّد الحصص من جديد من جهة ${from.name.ar}.`), house(task.house).teams);
  };
  return (
    <div className="page">
      {head}
      <div className="split">
        <ul className="queue" aria-label={t("Offers", "العروض")}>{offers.map((one) => (
          <li key={one.task.id}><button type="button" aria-pressed={one.task.id === task.id} onClick={() => { setPicked(one.task.id); setSaying(false); }}>
            <Face id={one.task.owner!} size={34} /><span><strong>{l(one.task.title)}</strong><small>{l(person(one.task.owner!).name)}</small></span>
            <Badge tone={answer(one.share.state).tone}>{one.share.state === "waiting" ? t("Needs your answer", "بانتظار ردك") : answer(one.share.state).name}</Badge></button></li>
        ))}</ul>
        <article className="pane offer" key={task.id} data-state={share.state}>
          <header className="pane-head">
            <p className="offer-from"><Face id={from.id} size={30} />{t(`${from.name.en} is asking for your help`, `طلب مساعدتك: ${from.name.ar}`)}</p>
            <h2><Crest teams={house(task.house).teams} size={26} rim="transparent" />{l(task.title)}</h2>
            {share.job && <p className="lead" dir="auto">{l(share.job)}</p>}
          </header>
          <Pennons owner={from.id} total={total} crew={crews[task.id]!} me={viewer} />
          <div className="offer-answer">
          {!saying && share.state !== "declined" && <p className="offer-sum"><Count value={pointsOf(total, share.percent)} /><span>{t(`points for you, ${share.percent}% of ${total}`, `نقطة لك، وهي ${share.percent}% من ${total}`)}</span></p>}
            {share.state === "waiting" && !saying && <div className="row"><Button kind="solid" onClick={accept}>{t("Accept the share", "اقبل الحصة")}</Button><Button onClick={() => setSaying(true)}>{t("Decline", "ارفض")}</Button></div>}
            {share.state === "waiting" && saying && (
              <div className="offer-no">
                <Field label={t("Reason (optional)", "السبب (اختياري)")} hint={t(`${from.name.en} will see it.`, `سيظهر السبب لدى ${from.name.ar}.`)}>{(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
                <div className="row"><Button kind="danger" onClick={decline}>{t("Decline the share", "ارفض الحصة")}</Button><Button kind="quiet" onClick={() => setSaying(false)}>{t("Go back", "رجوع")}</Button></div>
              </div>
            )}
            {share.state === "approval" && <p className="offer-done"><Clock3 size={18} />{t("You accepted. The house manager still has to approve.", "قبلتَ الحصة، وتبقى موافقة مدير الدار.")}</p>}
            {share.state === "accepted" && <><p className="offer-done is-good"><Check size={18} />{t("You're in. This task is now in your work.", "انضممت إلى العمل، والمهمة الآن ضمن أعمالك.")}</p><Button kind="solid" onClick={() => go("board", { house: task.house })}>{t("Open my work", "افتح أعمالي")}</Button></>}
            {share.state === "declined" && <p className="offer-done">{t(`You declined. ${from.name.en} will set the shares again.`, `رفضتَ الحصة، وستُحدَّد الحصص من جديد من جهة ${from.name.ar}.`)}</p>}
          </div>
          <dl className="facts offer-facts">
            <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{date(at(task.deadline))}</dd></div>
            <div><dt>{t("House", "الدار")}</dt><dd>{l(house(task.house).name)}</dd></div>
            <div><dt>{t("Points are added", "تُضاف النقاط")}</dt><dd>{t("when the work is accepted", "عند قبول العمل")}</dd></div>
          </dl>
        </article>
      </div>
    </div>
  );
}

/** On My work: the one thing here that somebody else is waiting for. */
export function OfferStrip() {
  const { t, l, points } = useText();
  const { go } = useStore();
  const open = useOffers().filter((one) => one.share.state === "waiting");
  const first = open[0];
  if (!first) return null;
  const from = person(first.task.owner!);
  return (
    <div className="offer-strip"><Face id={from.id} size={38} />
      <p><strong>{open.length > 1 ? t(`${open.length} people are asking for your help`, `طلبات مساعدة بانتظارك: ${open.length}`) : t(`${from.name.en} is asking for your help`, `طلب مساعدتك: ${from.name.ar}`)}</strong>
        <span>{l(first.task.title)}{t(", ", "، ")}{points(pointsOf(first.task.agreed ?? 0, first.share.percent))}</span></p>
      <Button kind="solid" onClick={() => go("offers", { task: first.task.id })}>{t("See the offer", "افتح العرض")}</Button></div>
  );
}

/* ---------- the manager is told, and approves only if the house asks for it ---------- */

export function CrewCard({ task, manager }: { task: Task; manager: boolean }) {
  const { t, l } = useText();
  const { crews, setCrew, notify } = useStore();
  const answer = useAnswer();
  const everyone = crews[task.id] ?? [];
  /* A share being prepared is private until it is offered. */
  const crew = manager ? everyone.filter((one) => one.state !== "draft") : everyone;
  if (!crew.length) return null;
  const answerFor = (who: string, yes: boolean) => {
    setCrew(task.id, everyone.map((one) => (one.who === who ? { ...one, state: yes ? "accepted" : "declined" } : one)));
    notify(yes ? t("Helper approved", "تمت الموافقة على المساعد") : t("Helper refused", "رُفض المساعد"), l(person(who).name), house(task.house).teams);
  };
  return (
    <section className="crew"><h3>{t("Who shares the points", "كيف تُقسَّم النقاط")}</h3>
      <Pennons low owner={task.owner!} total={task.agreed ?? 0} crew={crew} />
      <ul>{crew.map((one) => (
        <li key={one.who}><Face id={one.who} size={30} /><strong>{l(person(one.who).name)}</strong><Badge tone={answer(one.state).tone}>{answer(one.state).name}</Badge>
          {manager && one.state === "approval" && <span className="row"><Button kind="solid" onClick={() => answerFor(one.who, true)}>{t("Approve", "وافق")}</Button><Button onClick={() => answerFor(one.who, false)}>{t("Refuse", "ارفض")}</Button></span>}</li>
      ))}</ul>
    </section>
  );
}
