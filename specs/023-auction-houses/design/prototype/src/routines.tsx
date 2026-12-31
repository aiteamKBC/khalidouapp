import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, CalendarDays, Plus, Repeat2, TriangleAlert, Undo2 } from "lucide-react";
import { MEANING_LOOK } from "./houses";
import { START, house, person, sum, type HouseId, type Task } from "./data";
import { useRule } from "./helpers";
import { Bar, Count } from "./hero";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Empty, Face, NameInputs, said, type Name } from "./kit";
import { ROUTINES, type Routine, type Version } from "./routine-data";
import { useStore } from "./store";

export { ROUTINES, type Routine, type Version };
const T = (en: string, ar: string): Text => ({ en, ar });
const DAY = 86_400_000;
const figure = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
const mean = (list: number[]) => (list.length ? Math.round((sum(list) / list.length) * 100) / 100 : 0);
export const finished = (routine: Routine) => routine.versions.filter((one) => one.state === "done");
export const newest = (routine: Routine) => routine.versions.at(-1)!;

type Measure = "points" | "each" | "bids" | "days" | "hours";
const MEASURES: { id: Measure; name: Text; bulk?: boolean }[] = [
  { id: "points", name: T("Points", "النقاط") }, { id: "each", name: T("Points each", "نقاط الوحدة"), bulk: true }, { id: "bids", name: T("Bids", "العروض") },
  { id: "days", name: T("Days to finish", "أيام الإنجاز") }, { id: "hours", name: T("Hours tracked", "الساعات المسجلة") },
];
const valueOf = (one: Version, measure: Measure) => one[measure] ?? 0;
export function useVersion() { const { t } = useText(); return (n: number) => t(`Version ${n}`, `النسخة ${n}`); }

/* ---------- the standard: one pennant per version, all from the same gold seam ---------- */

export function Line({ routine, measure = "points", picked, onPick, low, next }: {
  routine: Routine; measure?: Measure; picked?: number; onPick?: (n: number) => void; low?: boolean; next?: () => void;
}) {
  const { t, l, date } = useText();
  const version = useVersion();
  const box = useRef<HTMLDivElement>(null);
  const done = finished(routine);
  const top = Math.max(...done.map((one) => valueOf(one, measure)), 0) || 1;
  const average = mean(done.map((one) => valueOf(one, measure)));
  /* Newest at the end of the line, so a long history opens on it. */
  useEffect(() => { const el = box.current; if (el) el.scrollLeft = (document.documentElement.dir === "rtl" ? -1 : 1) * el.scrollWidth; }, [routine.versions.length]);
  const name = l(MEASURES.find((one) => one.id === measure)!.name);
  return (
    <div className={`standard${low ? " is-low" : ""}`} ref={box} {...(low ? {} : { tabIndex: 0, role: "region", "aria-label": t("Versions in order", "النسخ بالترتيب") })}>
      <ol>
        {!low && done.length > 1 && <li className="standard-average" style={{ "--v": average / top } as CSSProperties} aria-hidden="true"><span>{t("Average", "المتوسط")} <b className="num">{figure(average)}</b></span></li>}
        {routine.versions.map((one, i) => {
          const over = one.state === "done";
          const Icon = MEANING_LOOK[one.state].icon;
          const inside = <>
            <span className="pennant-collar"><b className="num">{one.n}</b>{!low && <small>{date(new Date(START - one.ago * DAY)).replace(/^[^ ]+ /, "")}</small>}</span>
            <span className="pennant-tail">{over ? <i style={{ "--v": valueOf(one, measure) / top, "--i": i } as CSSProperties} /> : <i className="is-open" data-meaning={one.state}><Icon size={low ? 14 : 20} /></i>}
              {!low && (over ? <><b className="num">{figure(valueOf(one, measure))}</b><span className="faces">{one.who.slice(0, 3).map((id) => <Face key={id} id={id} size={28} />)}</span></> : <small>{l(STATE[one.state])}</small>)}</span></>;
          const label = over ? t(`${version(one.n)}: ${name} ${figure(valueOf(one, measure))}, ${one.who.map((id) => person(id).name.en).join(" and ")}`, `${version(one.n)}: ${name} ${figure(valueOf(one, measure))}، ${one.who.map((id) => person(id).name.ar).join(" و")}`) : `${version(one.n)}: ${l(STATE[one.state])}`;
          return <li key={one.n} className="pennant">{onPick ? <button type="button" aria-pressed={picked === one.n} aria-label={label} onClick={() => onPick(one.n)}>{inside}</button> : <span role="img" aria-label={label}>{inside}</span>}</li>;
        })}
        {next && <li className="pennant is-next"><button type="button" onClick={next}><span className="pennant-collar"><Plus size={22} /></span><span className="pennant-tail"><span>{t(`Publish version ${newest(routine).n + 1}`, `انشر النسخة ${newest(routine).n + 1}`)}</span></span></button></li>}
      </ol>
    </div>
  );
}
const STATE: Record<Version["state"], Text> = {
  auction: T("In auction", "في المزاد"), held: T("Given out", "مُسندة"), working: T("Being worked on", "قيد التنفيذ"),
  submitted: T("Handed in", "مُسلَّمة"), review: T("In review", "قيد المراجعة"), done: T("Accepted", "مقبولة"),
};

/** On a card, an auction or a task: which version this is. */
export const VersionMark = ({ task }: { task: Task }) => { const version = useVersion(); return task.version ? <span className="version-mark"><Repeat2 size={15} aria-hidden="true" />{version(task.version.n)}</span> : null; };

const Back = ({ to, children }: { to: "board" | "routines"; children: ReactNode }) => { const { go } = useStore(); return <Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go(to)}><span>{children}</span></Button>; };
const useAgo = () => { const { t, count } = useText(); return (n: number) => n === 0 ? t("today", "اليوم") : n === 1 ? t("yesterday", "أمس") : t(`${n} days ago`, `قبل ${count(n, ["", ""], ["يوم", "يومين", "أيام", "يومًا"])}`); };

/* ---------- every routine task of a house ---------- */

export function Routines() {
  const { t, l, lang, count } = useText();
  const { routines, houseId, go } = useStore();
  const ago = useAgo();
  const item = house(houseId);
  const list = routines.filter((one) => one.house === houseId);
  return (
    <div className="page">
      <Bar crest={item.teams} title={t("Routine tasks", "المهام المتكررة")} fact={l(item.name)} back={<Back to="board">{t("Board", "اللوحة")}</Back>} />
      {list.length === 0 ? (
        <Empty art="banners" title={t("No routine tasks yet", "لا توجد مهام متكررة بعد")} action={<Button kind="solid" onClick={() => go("publish")}>{t("Publish a routine task", "انشر مهمة متكررة")}</Button>}>
          {t("When the same task comes back every week or month, make it a routine. Each time you publish it again it becomes a new version, and its results stay together.", "إذا كانت المهمة تعود كل أسبوع أو شهر فاجعلها متكررة. كل نشر جديد يصبح نسخة، وتبقى نتائجها معًا.")}</Empty>
      ) : <ul className="routine-list">{list.map((one) => { const last = newest(one); const done = finished(one); return (
        <li key={one.id} className="raised">
          <button type="button" className="routine-open" onClick={() => go("routine", { routine: one.id })}>
            <h2 dir="auto">{said(one.name, lang)}</h2>
            <p>{last.state === "done" ? t(`Version ${last.n} was published ${ago(last.ago)}`, `نُشرت النسخة ${last.n} ${ago(last.ago)}`) : `${t("Version", "النسخة")} ${last.n}: ${l(STATE[last.state])}`}</p>
          </button>
          <Line low routine={one} />
          <dl className="routine-facts"><div><dt>{t("Versions", "النسخ")}</dt><dd className="num">{one.versions.length}</dd></div>
            <div><dt>{one.unit ? t("Average points each", "متوسط نقاط الوحدة") : t("Average points", "متوسط النقاط")}</dt><dd className="num">{done.length ? figure(mean(done.map((it) => (one.unit ? it.each! : it.points)))) : "–"}</dd></div>
            <div><dt>{t("On time", "في الموعد")}</dt><dd className="num">{done.length ? t(`${done.filter((it) => it.late === 0).length} of ${done.length}`, `${done.filter((it) => it.late === 0).length} من ${done.length}`) : "–"}</dd></div></dl>
          <div className="row">{one.stopped ? <Badge>{t("Stopped", "متوقفة")}</Badge> : <Button kind="solid" icon={<Repeat2 size={17} />} onClick={() => go("publish", { again: one.id })}>{t(`Publish version ${last.n + 1}`, `انشر النسخة ${last.n + 1}`)}</Button>}
            <Button onClick={() => go("routine", { routine: one.id })}>{t("See results", "اعرض النتائج")}</Button></div>
        </li>); })}</ul>}
      {list.length > 0 && <p className="hint mid">{count(list.length, ["routine task in this house", "routine tasks in this house"], ["مهمة متكررة واحدة في هذه الدار", "مهمتان متكررتان في هذه الدار", "مهام متكررة في هذه الدار", "مهمة متكررة في هذه الدار"])}</p>}
    </div>
  );
}

/* ---------- one routine task: its versions, each and together ---------- */

export function RoutinePage() {
  const { t, l, lang, date, count } = useText();
  const { routines, routineId, setRoutines, go, notify } = useStore();
  const version = useVersion();
  const routine = routines.find((one) => one.id === routineId) ?? routines[0]!;
  const home = house(routine.house);
  const done = finished(routine);
  const [measure, setMeasure] = useState<Measure>(routine.unit ? "each" : "points");
  const [picked, setPicked] = useState((done.at(-1) ?? newest(routine)).n);
  const [asking, setAsking] = useState(false);
  const one = routine.versions.find((it) => it.n === picked) ?? newest(routine);
  const before = routine.versions.find((it) => it.n === one.n - 1);
  const patch = (next: Partial<Routine>) => setRoutines(routines.map((it) => (it.id === routine.id ? { ...it, ...next } : it)));
  const measures = MEASURES.filter((it) => !it.bulk || routine.unit);
  const people = [...new Set(done.flatMap((it) => it.who))].map((id) => ({ id, n: done.filter((it) => it.who.includes(id)).length })).sort((a, b) => b.n - a.n);
  const onTime = done.filter((it) => it.late === 0).length;
  const days = (n: number) => count(n, ["day", "days"], ["يوم", "يومان", "أيام", "يومًا"]);
  const rows: [string, string, string][] = [
    ...measures.map((it): [string, string, string] => [l(it.name), one.state === "done" || it.id === "bids" ? figure(valueOf(one, it.id)) : "–", figure(mean(done.map((v) => valueOf(v, it.id))))]),
    [t("Sent back", "أُعيدت"), one.state === "done" ? figure(one.back) : "–", figure(mean(done.map((v) => v.back)))],
    [t("Tickets", "التذاكر"), one.state === "done" ? figure(one.tickets) : "–", figure(mean(done.map((v) => v.tickets)))],
  ];
  return (
    <div className="page">
      <Bar crest={home.teams} title={said(routine.name, lang)} back={<Back to="routines">{t("Routine tasks", "المهام المتكررة")}</Back>}
        fact={count(routine.versions.length, ["version", "versions"], ["نسخة واحدة", "نسختان", "نسخ", "نسخة"])} />
      <section className="raised standard-stage">
        <div className="routine-head"><Choice label={t("Length shows", "الطول يمثل")} value={measure} onChange={setMeasure} options={measures.map((it) => ({ value: it.id, label: l(it.name) }))} />
          {routine.stopped && <Badge>{t("Stopped", "متوقفة")}</Badge>}</div>
        <Line routine={routine} measure={measure} picked={one.n} onPick={setPicked} {...(routine.stopped ? {} : { next: () => go("publish", { again: routine.id }) })} />
      </section>
      <div className="routine-pair">
        <section className="raised" aria-live="polite">
          <header className="routine-side"><h2>{version(one.n)}</h2><Badge tone={one.state === "done" ? "good" : "info"}>{l(STATE[one.state])}</Badge>
            <p>{t("Published ", "نُشرت ")}{date(new Date(START - one.ago * DAY))}{one.state === "done" && (one.late ? t(`, ${days(one.late)} late`, `، متأخرة ${days(one.late)}`) : t(", on time", "، في الموعد"))}</p>
            {one.who.length > 0 && <ul className="routine-who">{one.who.map((id) => <li key={id}><Face id={id} size={30} />{l(person(id).name)}</li>)}</ul>}</header>
          <table className="table versus"><thead><tr><th><span className="sr">{t("Measure", "المقياس")}</span></th><th className="n">{version(one.n)}</th><th className="n">{t("Average", "المتوسط")}</th></tr></thead>
            <tbody>{rows.map(([name, mine, all]) => <tr key={name}><th scope="row">{name}</th><td className="n num"><strong>{mine}</strong></td><td className="n num">{done.length ? all : "–"}</td></tr>)}</tbody></table>
          {before && <div className="changed"><h3>{t(`What changed from version ${before.n}`, `ما تغيّر عن النسخة ${before.n}`)}</h3>
            {one.changes.length ? <ul>{one.changes.map((it) => <li key={it.name.en}><span>{l(it.name)}</span><span><s>{l(it.from)}</s> <strong>{l(it.to)}</strong></span></li>)}</ul> : <p className="hint">{t("Nothing. It was published exactly as before.", "لا شيء. نُشرت كما كانت.")}</p>}</div>}
        </section>
        <section className="raised"><header className="routine-side"><h2>{t("All versions together", "كل النسخ معًا")}</h2>
          <p>{t(`${count(done.length, ["finished version", "finished versions"], ["", "", "", ""])}. A version counts once it is accepted.`, `${count(done.length, ["", ""], ["نسخة مكتملة واحدة", "نسختان مكتملتان", "نسخ مكتملة", "نسخة مكتملة"])}. تُحسب النسخة بعد قبولها.`)}</p></header>
          <p className="together"><b><Count value={sum(done.map((it) => Math.round(it.points * 100))) / 100} /></b>{t("points posted", "نقطة مضافة")}</p>
          <dl className="routine-facts"><div><dt>{t("On time", "في الموعد")}</dt><dd className="num">{t(`${onTime} of ${done.length}`, `${onTime} من ${done.length}`)}</dd></div>
            <div><dt>{t("Hours tracked", "الساعات المسجلة")}</dt><dd className="num">{figure(sum(done.map((it) => it.hours)))}</dd></div>
            <div><dt>{t("Bids", "العروض")}</dt><dd className="num">{sum(done.map((it) => it.bids))}</dd></div></dl>
          {people.length > 0 && <><h3 className="mid">{t("Who did it", "من نفّذها")}</h3><ol className="did">{people.map((it) => <li key={it.id}><Face id={it.id} size={34} /><span>{l(person(it.id).name)}</span><span className="did-bar" aria-hidden="true"><i style={{ width: `${(it.n / people[0]!.n) * 100}%` }} /></span><b>{count(it.n, ["time", "times"], ["مرة", "مرتان", "مرات", "مرة"])}</b></li>)}</ol></>}
        </section>
      </div>
      <section className="raised"><h2 className="mid">{t("Every version", "كل نسخة")}</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Every version", "كل نسخة")}><table className="table table-pick">
          <thead><tr><th>{t("Version", "النسخة")}</th><th>{t("Done by", "المنفّذ")}</th>{measures.map((it) => <th key={it.id} className="n">{l(it.name)}</th>)}<th className="n">{t("On time", "في الموعد")}</th><th className="n">{t("Sent back", "أُعيدت")}</th><th className="n">{t("Tickets", "التذاكر")}</th></tr></thead>
          <tbody>{[...routine.versions].reverse().map((it) => { const over = it.state === "done"; const cell = (value: ReactNode) => (over ? value : "–"); return (
            <tr key={it.n} data-picked={it.n === one.n || undefined}><th scope="row"><button type="button" onClick={() => setPicked(it.n)}>{version(it.n)}</button></th>
              <td>{over ? <span className="routine-by"><span className="faces">{it.who.map((id) => <Face key={id} id={id} size={26} />)}</span>{it.who.length === 1 ? l(person(it.who[0]!).name) : count(it.who.length, ["person", "people"], ["شخص", "شخصان", "أشخاص", "شخصًا"])}</span> : <Badge tone="info">{l(STATE[it.state])}</Badge>}</td>
              {measures.map((m) => <td key={m.id} className="n num">{m.id === "bids" ? it.bids : cell(figure(valueOf(it, m.id)))}</td>)}
              <td className="n">{cell(it.late ? <span className="ink-warn">{t(`${days(it.late)} late`, `متأخرة ${days(it.late)}`)}</span> : t("Yes", "نعم"))}</td><td className="n num">{cell(it.back)}</td><td className="n num">{cell(it.tickets)}</td></tr>); })}</tbody>
          {done.length > 0 && <tfoot><tr><th scope="row" colSpan={2}>{t("Average of finished versions", "متوسط النسخ المكتملة")}</th>{measures.map((m) => <td key={m.id} className="n num">{figure(mean(done.map((it) => valueOf(it, m.id))))}</td>)}<td className="n num">{Math.round((onTime / done.length) * 100)}%</td><td className="n num">{figure(mean(done.map((it) => it.back)))}</td><td className="n num">{figure(mean(done.map((it) => it.tickets)))}</td></tr></tfoot>}
        </table></div>
      </section>
      <section className="routine-end">
        {routine.stopped ? <Button icon={<Repeat2 size={17} />} onClick={() => { patch({ stopped: false }); notify(t("Started again", "عادت للتكرار"), t("You can publish new versions.", "يمكنك نشر نسخ جديدة."), home.teams); }}>{t("Start repeating again", "استأنف التكرار")}</Button>
          : !asking ? <Button kind="quiet" onClick={() => setAsking(true)}>{t("Stop repeating this task", "أوقف تكرار هذه المهمة")}</Button>
          : <div className="layer" role="alertdialog" aria-label={t("Stop repeating", "إيقاف التكرار")}><span>{t("No new versions can be published. Versions already published carry on, and all results stay here. You can start again later.", "لن يمكن نشر نسخ جديدة. تستمر النسخ المنشورة وتبقى كل النتائج هنا، ويمكنك الاستئناف لاحقًا.")}</span>
            <Button kind="danger" onClick={() => { patch({ stopped: true }); setAsking(false); }}>{t("Stop repeating", "أوقف التكرار")}</Button><Button kind="quiet" onClick={() => setAsking(false)}>{t("Keep repeating", "أبقِ التكرار")}</Button></div>}
      </section>
    </div>
  );
}

/* ---------- making a task routine ---------- */

/** In the publish form, and in the panel of a task that is already published. */
export function RoutineName({ value, onChange }: { value: Name; onChange: (value: Name) => void }) {
  const { t } = useText();
  return <div className="field"><span className="label">{t("Name of the routine", "اسم المهمة المتكررة")}</span><NameInputs label={t("Name of the routine", "اسم المهمة المتكررة")} value={value} onChange={onChange} />
    <p className="field-hint">{t("It stays the same for every version. Leave it empty to use the task's title.", "يبقى نفسه لكل النسخ. اتركه فارغًا لاستخدام عنوان المهمة.")}</p></div>;
}
export function MakeRoutine({ task, onDone }: { task: Task; onDone: (id: string) => void }) {
  const { t } = useText();
  const { makeRoutine, notify } = useStore();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState<Name>({ en: task.title.en, ar: task.title.ar });
  if (!open) return <Button icon={<Repeat2 size={17} />} onClick={() => setOpen(true)}>{t("Make it a routine", "اجعلها متكررة")}</Button>;
  return (
    <section className="make-routine">
      <h3><Repeat2 size={18} aria-hidden="true" />{t("Make it a routine", "اجعلها متكررة")}</h3>
      <p>{t("This task becomes version 1 and carries on as it is. You can then publish it again whenever you need it.", "تصبح هذه المهمة النسخة 1 وتستمر كما هي. ثم يمكنك نشرها من جديد كلما احتجت إليها.")}</p>
      <RoutineName value={name} onChange={setName} />
      <div className="row"><Button kind="solid" onClick={() => { const id = makeRoutine(task, name.en.trim() || name.ar.trim() ? name : task.title); notify(t("Now a routine", "أصبحت متكررة"), t("This task is version 1.", "هذه المهمة هي النسخة 1."), house(task.house).teams); onDone(id); }}>{t("Make it a routine", "اجعلها متكررة")}</Button>
        <Button kind="quiet" onClick={() => setOpen(false)}>{t("Cancel", "إلغاء")}</Button></div>
    </section>
  );
}

/* ---------- publishing it again ---------- */

export type Edited = { key: string; name: Text; from: string; to: string; undo: () => void };
/** Above the form: where the values came from, and what is different this time. */
export function Copied({ routine, edited }: { routine: Routine; edited: Edited[] }) {
  const { t, l } = useText();
  const { rule } = { rule: useRule() };
  const last = newest(routine);
  const blocked = last.state !== "done" && rule(routine.house, "routine.overlap") === "block";
  return (
    <section className="copied" aria-live="polite">
      <Repeat2 size={24} aria-hidden="true" />
      <div><strong>{t(`Copied from version ${last.n}`, `منسوخة من النسخة ${last.n}`)}</strong>
        <p>{edited.length ? t("Different this time:", "المختلف هذه المرة:") : t("Publish it as it is, or change anything below. Earlier versions keep their own settings.", "انشرها كما هي أو عدّل ما تشاء أدناه. تحتفظ النسخ السابقة بإعداداتها.")}</p>
        {edited.length > 0 && <ul>{edited.map((one) => <li key={one.key}><span>{l(one.name)}</span><span dir="auto"><s>{one.from}</s> <strong>{one.to}</strong></span><button type="button" onClick={one.undo} aria-label={t(`Put back: ${one.name.en}`, `أعد: ${one.name.ar}`)}><Undo2 size={15} />{t("Put back", "أعدها")}</button></li>)}</ul>}
        {last.state !== "done" && <p className={blocked ? "ink-bad" : "ink-warn"}><TriangleAlert size={16} aria-hidden="true" /> {blocked ? t(`Version ${last.n} is not finished. This house publishes the next one after the last is accepted.`, `لم تكتمل النسخة ${last.n}. لا تنشر هذه الدار نسخة جديدة قبل قبول السابقة.`) : t(`Version ${last.n} is not finished yet. You can still publish the next one.`, `لم تكتمل النسخة ${last.n} بعد. يمكنك نشر التالية رغم ذلك.`)}</p>}
      </div>
    </section>
  );
}
/** Beside the points: what earlier versions really cost, so the range can be set with open eyes. */
export function LastTimes({ routine }: { routine: Routine }) {
  const { t, l } = useText();
  const version = useVersion();
  const list = finished(routine).slice(-3).reverse();
  if (!list.length) return null;
  return (
    <aside className="last-times"><h4>{t("What it cost before", "كم كلّفت من قبل")}</h4><ul>{list.map((one) => (
      <li key={one.n}><span>{version(one.n)}</span><b className="num">{figure(routine.unit ? one.each! : one.points)}</b><span>{routine.unit ? t("points each", "نقطة للوحدة") : t("points", "نقطة")}</span><span className="faces">{one.who.slice(0, 3).map((id) => <Face key={id} id={id} size={24} />)}</span><span>{one.late ? <span className="ink-warn">{t("Late", "متأخرة")}</span> : t("On time", "في الموعد")}</span></li>))}</ul>
      <p className="sr">{list.map((one) => one.who.map((id) => l(person(id).name)).join(", ")).join("; ")}</p></aside>
  );
}

/* ---------- the employee: only the versions he did himself ---------- */

export function MyVersions({ task }: { task: Task }) {
  const { t, date } = useText();
  const { routines, viewer } = useStore();
  const version = useVersion();
  const routine = routines.find((one) => one.id === task.version?.routine);
  if (!routine) return null;
  const mine = finished(routine).filter((one) => one.who.includes(viewer)).reverse();
  return (
    <section className="my-versions"><h3><Repeat2 size={18} aria-hidden="true" />{mine.length ? t("You did this task before", "سبق أن نفّذت هذه المهمة") : t("This task repeats", "هذه المهمة متكررة")}</h3>
      {mine.length ? <ul>{mine.map((one) => <li key={one.n}><strong>{version(one.n)}</strong><small><CalendarDays size={14} aria-hidden="true" />{date(new Date(START - one.ago * DAY))}</small><b className="num">{figure(one.points)}</b><span>{t("your points", "نقاطك")}</span><span>{one.late ? <span className="ink-warn">{t("Late", "متأخرة")}</span> : t("On time", "في الموعد")}</span></li>)}</ul>
        : <p>{t("You have not done it yet. It comes back regularly, so you can also bid next time.", "لم تنفّذها بعد. تعود هذه المهمة من وقت لآخر، ويمكنك التقديم في المرة القادمة أيضًا.")}</p>}
      {mine.length > 0 && <p className="hint">{t("Only you see this. Results of other people are never shown.", "لا يرى هذا غيرك، ولا تُعرض نتائج الآخرين أبدًا.")}</p>}</section>
  );
}
export type { HouseId };
