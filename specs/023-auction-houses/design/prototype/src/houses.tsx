import { useState, type DragEvent } from "react";
import { ArrowLeft, BadgeCheck, CalendarDays, CheckSquare, Coins, FileText, Flag as FlagIcon, Gauge, Gavel, Hammer, HeartHandshake, Lock, Paperclip, Plus, Repeat2, SearchCheck, Send, Settings2, Ticket as TicketIcon, X, type LucideIcon } from "lucide-react";
import type { ArtName } from "./art";
import { HOUSES, METRICS, PEOPLE, ROWS, STAGES, START, TEAMS, at, house, person, sum, type House, type Stage, type Task, type TeamId } from "./data";
import { Bar, Count, Hero, HeroStats } from "./hero";
import { Art } from "./art";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Countdown, Crest, Empty, Envelopes, Face, Field, PointsRange, Popup, Switch, TeamNames, Who, said, useHouseFill } from "./kit";
import { CATALOGUE, OWN_MOVES, type Column, type Meaning } from "./catalogue";
import { LotCard } from "./auction";
import { RequestLinks } from "./requests";
import { CrewCard, OfferStrip, joined, useRule } from "./helpers";
import { BulkFields, KindLine, KindPicker, Panel, Panels, PartsFields, Roll, badBulk, badPart, type BulkDraft, type Kind, type PartDraft } from "./kinds";
import { Copied, LastTimes, MakeRoutine, RoutineName, VersionMark, newest, type Edited } from "./routines";
import { CameBack, TakeBack } from "./strikes";
import { Undo2 } from "lucide-react";
import { useStore } from "./store";

/* ---------- the hall: one rich card per house, hung from its rail ---------- */
export function Houses() {
  const { t, l, count } = useText();
  const { go, viewer, admin, slim } = useStore();
  const [scope, setScope] = useState<"all" | "mine">(slim ? "mine" : "all");
  const list = HOUSES.filter((item) => scope === "all" || item.managers.includes(viewer));
  const month = sum(ROWS.map((row) => sum(list.map((item) => Math.round(row.months.at(-1)! * (row.houses[item.id] ?? 0))))));
  return (
    <div className="page">
      <Hero art="gavel" title={t("Auction houses", "دور المزادات")} sub={t("Each crest carries the colours of the teams inside the house.", "يحمل شعار كل دار ألوان الفرق المشاركة فيها.")}>
        <HeroStats items={[
          { label: t("Open auctions", "مزادات مفتوحة"), value: sum(list.map((item) => item.live)) },
          { label: t("Closing within 6 hours", "تُغلق خلال 6 ساعات"), value: list.filter((item) => item.nextClose !== null && item.nextClose < 6 * 3_600_000).length, live: true },
          { label: t("Points this month", "نقاط هذا الشهر"), value: month }]} />
        <div className="row">
          <Choice label={t("Show", "عرض")} value={scope} onChange={setScope}
            options={[{ value: "all", label: t("All houses", "كل الدور") }, { value: "mine", label: t("I manage", "التي أديرها") }]} />
          {admin && <Button kind="solid" icon={<Plus size={16} />} onClick={() => go("house")}>{t("New house", "دار جديدة")}</Button>}
        </div>
      </Hero>
      <ul className="hall">{list.map((item, i) => <HouseCard key={item.id} item={item} i={i} count={count} l={l} t={t} />)}</ul>
    </div>
  );
}

function HouseCard({ item, i, count, l, t }: { item: House; i: number } & Pick<ReturnType<typeof useText>, "count" | "l" | "t">) {
  const { go } = useStore();
  const houseFill = useHouseFill();
  const MEANING_ORDER: Meaning[] = ["auction", "held", "working", "submitted", "review", "done"];
  const all = sum(item.stages);
  const underway = item.stages[1] + item.stages[2];
  return (
    <li style={{ "--i": i } as React.CSSProperties}>
      <button type="button" className="house-card" onClick={() => go("board", { house: item.id })} aria-label={t(`Open the ${item.name.en} house`, `افتح دار ${item.name.ar}`)}>
        <span className="rail" aria-hidden="true" />
        <span className="banner-cloth cloth" style={{ background: houseFill(item.teams, "105deg") }}>
          <Crest teams={item.teams} size={86} rim="#fff" />
          <span className="banner-name">{l(item.name)}</span>
          {item.teams.length > 1 && <span className="banner-teams"><TeamNames teams={item.teams} /></span>}
        </span>
        <span className="house-clock">{item.nextClose ? <Countdown to={START + item.nextClose} plate /> : <span className="countdown is-plate is-quiet">{t("No auction is open", "لا يوجد مزاد مفتوح")}</span>}</span>
        <span className="house-figures">
          {([[item.live, t("open", "مفتوح")], [underway, t("underway", "جارٍ")], [item.stages[3] + item.stages[4], t("in review", "للمراجعة")]] as [number, string][]).map(([value, name]) => <span key={name}><b><Count value={value} /></b>{name}</span>)}
        </span>
        <span className="house-flow" role="img" aria-label={t(`${all} tasks: ${item.stages.join(", ")} by stage`, `${all} مهمة موزعة على المراحل: ${item.stages.join("، ")}`)}>
          {item.stages.map((n, k) => n > 0 && <i key={k} data-meaning={MEANING_ORDER[k]} style={{ flexGrow: n }} />)}</span>
        <span className="house-people"><span className="faces">{item.managers.map((id) => <Face key={id} id={id} size={30} />)}</span>
          <span><small>{item.managers.length > 1 ? t("Managers", "المديرون") : t("Manager", "المدير")}</small>{item.managers.map((id) => l(person(id).name)).join(t(", ", "، "))}</span></span>
        <span className="sr">{count(item.live, ["open auction", "open auctions"], ["مزاد مفتوح واحد", "مزادان مفتوحان", "مزادات مفتوحة", "مزادًا مفتوحًا"])}</span>
      </button>
    </li>
  );
}

/* ---------- house board ---------- */
export function HouseHead({ title, children }: { title?: string; children?: React.ReactNode }) {
  const { l, t } = useText();
  const { houseId, setHouse, surface, setScope, go, admin, viewer } = useStore();
  const item = house(houseId);
  const mine = surface === "dashboard" ? HOUSES : HOUSES.filter((h) => h.teams.includes("design"));
  return (
    <Bar crest={item.teams} title={title ?? l(item.name)}
      fact={title ? l(item.name) : <>{item.teams.length > 1 && <><TeamNames teams={item.teams} />{t(". ", ". ")}</>}{t("Managed by ", "يديرها ")}{item.managers.map((id) => l(person(id).name)).join(t(" and ", " و"))}</>}
      back={<nav className="house-switch is-start" aria-label={t("Switch house", "تبديل الدار")}>
        {mine.map((h) => (
          <button key={h.id} type="button" aria-pressed={h.id === houseId} title={l(h.name)} aria-label={l(h.name)} onClick={() => setHouse(h.id)}><Crest teams={h.teams} size={24} rim="#fff" /></button>
        ))}</nav>}>
      <div className="row">{children}
        {surface === "dashboard" && (admin || item.managers.includes(viewer)) && <Button icon={<Settings2 size={16} />} onClick={() => { setScope(houseId); go("settings"); }}>{t("Settings", "الإعدادات")}</Button>}</div>
    </Bar>
  );
}

/** What a column means gives it a colour, an icon and a drawing for when it is empty. */
export const MEANING_LOOK: Record<Meaning, { icon: LucideIcon; art: ArtName; empty: Text }> = {
  auction: { icon: Gavel, art: "gavel", empty: { en: "No auction is open", ar: "لا يوجد مزاد مفتوح" } },
  held: { icon: FlagIcon, art: "flag", empty: { en: "Everything has been started", ar: "بدأ العمل على كل شيء" } },
  working: { icon: Hammer, art: "anvil", empty: { en: "Nobody is working here now", ar: "لا أحد يعمل هنا الآن" } },
  submitted: { icon: Send, art: "envelope", empty: { en: "Nothing has been handed in", ar: "لم يُسلَّم أي عمل" } },
  review: { icon: SearchCheck, art: "lens", empty: { en: "Nothing to check", ar: "لا شيء للمراجعة" } },
  done: { icon: BadgeCheck, art: "laurel", empty: { en: "The first finished task lands here", ar: "هنا تصل أول مهمة مكتملة" } },
};

const STAGE_MEANING: Record<Stage, Meaning> = { available: "auction", taken: "held", progress: "working", submitted: "submitted", review: "review", done: "done" };
const DECIDES: Partial<Record<Meaning | "owner", Text>> = {
  owner: { en: "Only the person doing the work moves it.", ar: "لا ينقل البطاقة إلا من ينفّذ المهمة." },
  auction: { en: "Returning work to the auction is done from the task, so the reason is recorded.", ar: "تُعاد المهمة إلى المزاد من داخلها حتى يُسجَّل السبب." },
  submitted: { en: "Only the person doing the work can submit it.", ar: "لا يسلّم العمل إلا من ينفذه." },
  review: { en: "Review starts when the work is submitted.", ar: "تبدأ المراجعة بعد تسليم العمل." },
  done: { en: "Work is done when every acceptor has accepted it.", ar: "تكتمل المهمة بعد قبول جميع المراجعين." },
};

export function Board() {
  const { t, l, lang } = useText();
  const store = useStore();
  const { houseId, tasks, surface, go, moveTask, notify, viewer, saved, crews } = store;
  const manager = surface === "dashboard";
  const [open, setOpen] = useState<Task | null>(() => tasks.find((one) => one.id === new URLSearchParams(location.hash.slice(1)).get("task")) ?? null);
  const [over, setOver] = useState<string | null>(null);
  const [columnOf, setColumnOf] = useState<Record<string, string>>({});
  const item = house(houseId);
  const visible = tasks.filter((task) => task.house === houseId &&
    (manager || task.owner === viewer || joined(crews[task.id]).some((one) => one.who === viewer)));
  const columns = ((saved[houseId]?.["board.columns"] ?? saved.company?.["board.columns"] ?? CATALOGUE.find((one) => one.key === "board.columns")!.value) as Column[]).filter((one) => manager || one.meaning !== "auction");
  const meaningOf = (task: Task): Meaning => STAGE_MEANING[task.stage];
  const columnFor = (task: Task) => columns.find((one) => one.id === columnOf[task.id] && one.meaning === meaningOf(task)) ?? columns.find((one) => one.meaning === meaningOf(task));
  const mayDrag = (task: Task) => task.owner === viewer && !task.blocked && OWN_MOVES.includes(meaningOf(task));
  const drop = (event: DragEvent, column: Column) => {
    event.preventDefault();
    setOver(null);
    const task = tasks.find((one) => one.id === event.dataTransfer.getData("text/plain"));
    if (!task || columnFor(task)?.id === column.id) return;
    if (mayDrag(task) && OWN_MOVES.includes(column.meaning)) {
      setColumnOf((all) => ({ ...all, [task.id]: column.id }));
      return moveTask(task.id, column.meaning === "working" ? "progress" : "taken");
    }
    notify(t("The card stays where it is", "بقيت البطاقة في مكانها"), l(OWN_MOVES.includes(column.meaning) ? DECIDES.owner! : DECIDES[column.meaning]!), item.teams);
  };
  return (
    <div className="page page-board">
      <HouseHead>
        {manager
          ? <Button kind="solid" icon={<Plus size={17} />} onClick={() => go("publish")}>{t("Publish a task", "انشر مهمة")}</Button>
          : <Button kind="solid" onClick={() => go("auctions")}>{t("See open auctions", "المزادات المفتوحة")}</Button>}
        {manager && <Button icon={<Repeat2 size={17} />} onClick={() => go("routines")}>{t("Routine tasks", "المهام المتكررة")}</Button>}
      </HouseHead>
      {!manager && <><RequestLinks /><OfferStrip /></>}
      {visible.length === 0 ? (
        <Empty art={manager ? "scroll" : "flag"} title={manager ? t("Nothing on this board yet", "لا توجد مهام على هذه اللوحة بعد") : t("You hold no work in this house", "ليس لديك عمل في هذه الدار")}
          action={<Button kind="solid" onClick={() => go(manager ? "publish" : "auctions")}>{manager ? t("Publish the first task", "انشر أول مهمة") : t("See open auctions", "المزادات المفتوحة")}</Button>}>
          {manager ? t("Published tasks appear here and move across as people take and deliver them.", "تظهر المهام المنشورة هنا وتنتقل بين الأعمدة مع إسنادها وتسليمها.") : t("Win an auction, or ask a manager for a task, and it will appear here.", "اربح مزادًا أو اطلب مهمة من المدير وستظهر هنا.")}
        </Empty>
      ) : (
        <div className="board" tabIndex={0} role="region" aria-label={t("Task board", "لوحة المهام")}>
          {columns.map((column) => {
            const cards = visible.filter((task) => columnFor(task)?.id === column.id);
            const { icon: Icon, art, empty } = MEANING_LOOK[column.meaning];
            return (
              <section key={column.id} data-meaning={column.meaning} className={`column${cards.length ? "" : " is-empty"}${over === column.id ? " is-over" : ""}`}
                onDragOver={(event) => { event.preventDefault(); if (over !== column.id) setOver(column.id); }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
                onDrop={(event) => drop(event, column)}>
                <h2><span className="column-icon"><Icon size={15} /></span><span>{said(column.name, lang)}</span><span className="num">{cards.length}</span></h2>
                {cards.length ? cards.map((task) => <Card key={task.id} task={task} onOpen={() => setOpen(task)} drag={mayDrag(task)} />)
                  : <p className="column-empty"><Art name={art} size={108} />{l(empty)}</p>}
              </section>
            );
          })}
        </div>
      )}
      {open && <TaskPopup task={tasks.find((one) => one.id === open.id) ?? open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Card({ task, onOpen, drag }: { task: Task; onOpen: () => void; drag: boolean }) {
  const { t, l, date, count } = useText();
  const { crews } = useStore();
  const auction = task.stage === "available" && task.closes !== undefined;
  const days = Math.round(task.deadline / 86_400_000);
  const late = days < 3;
  const people = task.owner ? [task.owner, ...joined(crews[task.id]).map((one) => one.who)] : [];
  const live = task.closes !== undefined && START + task.closes - Date.now() < 3_600_000;
  return (
    <button type="button" className={`card${auction && live ? " is-live" : ""}`} onClick={onOpen} draggable={drag}
      onDragStart={(event) => event.dataTransfer.setData("text/plain", task.id)}>
      {(task.priority || task.blocked) && <span className="card-flags">
        {task.priority && <span className="card-flag"><FlagIcon size={12} fill="currentColor" />{t("High", "عالية")}</span>}
        {task.blocked && <span className="card-flag is-blocked"><Lock size={12} />{t("Blocked", "متوقفة")}</span>}</span>}
      <span className="card-title">{l(task.title)}</span><VersionMark task={task} />
      {auction ? (
        <><KindLine task={task} /><PointsRange min={task.min} max={task.max} each={Boolean(task.units)} /><Envelopes count={task.bidders} /><Countdown to={START + task.closes!} plate /></>
      ) : task.back ? (
        <span className="card-back"><Undo2 size={15} />{t("Came back to you", "عادت إليك")}</span>
      ) : (
        <>
          <KindLine task={task} />
          <span className="card-points"><b className="num">{task.agreed ?? 0}</b><small>{t("points", "نقطة")}</small></span>
          {task.checklist && <span className="card-progress"><span className="bar"><i style={{ width: `${(task.checklist[0] / task.checklist[1]) * 100}%` }} /></span><span><CheckSquare size={13} /><bdi className="num">{task.checklist[0]}/{task.checklist[1]}</bdi></span></span>}
          {Boolean(task.tickets) && <Badge tone="warn" icon={<TicketIcon size={12} />}>{count(task.tickets!, ["open ticket", "open tickets"], ["تذكرة مفتوحة", "تذكرتان مفتوحتان", "تذاكر مفتوحة", "تذكرة مفتوحة"])}</Badge>}
          <span className="card-people"><span className="faces">{people.map((id) => <Face key={id} id={id} size={28} />)}</span><span>{l(person(people[0]!).name)}</span></span>
          {task.stage !== "done" && <span className={`card-date${late ? " is-late" : ""}`} title={date(at(task.deadline))}><CalendarDays size={13} />{days <= 1 ? t("Due tomorrow", "التسليم غدًا") : t(`${days} days left`, `باقي ${count(days, ["", ""], ["يوم", "يومان", "أيام", "يومًا"])}`)}</span>}
        </>
      )}
    </button>
  );
}

function TaskPopup({ task, onClose }: { task: Task; onClose: () => void }) {
  const { t, l, date, points } = useText();
  const { go, surface, viewer, moveTask } = useStore();
  const manager = surface === "dashboard";
  const { crews } = useStore();
  const { routines } = useStore();
  const routine = routines.find((one) => one.id === task.version?.routine);
  const mine = task.owner === viewer && (task.stage === "taken" || task.stage === "progress");
  const jump = (...args: Parameters<typeof go>) => { onClose(); go(...args); };
  const [taking, setTaking] = useState(false);
  if (manager && task.back) return (
    <Popup teams={house(task.house).teams} title={l(task.title)} onClose={onClose}><p className="lead">{l(task.detail)}</p>
      <CameBack task={task} onEdit={() => jump("publish")} onAgain={() => jump("publish")} /></Popup>);
  return (
    <Popup teams={house(task.house).teams} title={l(task.title)} onClose={onClose}>
      <p className="lead">{l(task.detail)}</p>
      <dl className="facts">
        <div><dt>{t("Stage", "المرحلة")}</dt><dd>{l(STAGES.find((s) => s.id === task.stage)!.name)}</dd></div>
        <div><dt>{t("Points", "النقاط")}</dt><dd>{task.agreed ? points(task.agreed) : <PointsRange min={task.min} max={task.max} each={Boolean(task.units)} />}</dd></div>
        {routine && <div><dt>{t("Routine", "مهمة متكررة")}</dt><dd>{t(`Version ${task.version!.n} of ${routine.versions.length}`, `النسخة ${task.version!.n} من ${routine.versions.length}`)}</dd></div>}
        {task.from && <div><dt>{t("Part of", "جزء من")}</dt><dd>{l(task.from.title)}</dd></div>}
        <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{date(at(task.deadline))}{task.negotiable && t(", negotiable", "، قابل للتفاوض")}</dd></div>
        {task.owner && <div><dt>{t("Held by", "المنفّذ")}</dt><dd><Who id={task.owner} /></dd></div>}
      </dl>
      {task.stage === "available" && task.units && <Roll low total={task.units} unit={task.unit!} cuts={[]} />}
      {task.parts && <Panels>{task.parts.map((part, i) => <Panel key={part.id} n={i + 1} part={part} />)}</Panels>}
      {task.stage === "available" && <Envelopes count={task.bidders} />}
      <CrewCard task={task} manager={manager} />
      {taking && <TakeBack task={task} onDone={() => setTaking(false)} onCancel={() => setTaking(false)} />}
      {manager && !task.version && !task.from && <MakeRoutine task={task} onDone={(id) => jump("routine", { routine: id })} />}
      {manager && routine && <div className="row"><Button icon={<Repeat2 size={17} />} onClick={() => jump("routine", { routine: routine.id })}>{t("See all versions", "اعرض كل النسخ")}</Button></div>}
      <div className="row">
        {mine && !manager && <Button icon={<HeartHandshake size={17} />} onClick={() => jump("helpers", { task: task.id })}>{crews[task.id]?.length ? t("Change who helps", "عدّل المساعدين") : t("Share this work", "شارك هذا العمل")}</Button>}
        {task.stage === "taken" && task.owner === viewer && <Button kind="solid" onClick={() => { moveTask(task.id, "progress"); onClose(); }}>{t("Start work", "ابدأ العمل")}</Button>}
        {task.stage === "available" && !manager && <Button kind="solid" onClick={() => jump("bid", { task: task.id })}>{t("Prepare a bid", "جهّز عرضك")}</Button>}
        {task.stage === "available" && manager && <p className="hint">{t("Bids open for you when the auction closes. A closed example is under Compare bids.", "تُفتح لك العروض عند إغلاق المزاد. يوجد مثال مغلق في شاشة مقارنة العروض.")}</p>}
        {task.stage === "available" && manager && <Button kind="solid" onClick={() => jump(task.units ? "bulkaward" : task.parts ? "partsaward" : "compare")}>{t("See the closed example", "افتح المثال المغلق")}</Button>}
        {(task.stage === "submitted" || task.stage === "review") && manager && <Button kind="solid" onClick={() => jump("review")}>{t("Open the review queue", "افتح قائمة المراجعة")}</Button>}
        {manager && task.owner && task.owner !== viewer && task.stage !== "done" && !taking && <Button icon={<Undo2 size={17} />} onClick={() => setTaking(true)}>{t("Take the work back", "استرجع العمل")}</Button>}
        {Boolean(task.tickets) && <Button kind="solid" onClick={() => jump("ticket")}>{t("Open tickets", "افتح التذاكر")}</Button>}
      </div>
    </Popup>
  );
}

/* ---------- publish ---------- */
const DEFAULTS = { hours: "24", negotiable: true, audience: "house", tester: true };

export function Publish() {
  const { t, l, lang, count } = useText();
  const { houseId, addTask, go, notify, routines, again, addVersion, makeRoutine } = useStore();
  const item = house(houseId);
  const rule = useRule();
  const routine = routines.find((one) => one.id === again);
  const last = routine?.last;
  const words = last ? { title: l(last.title), detail: l(last.detail) } : { title: "", detail: "" };
  const [title, setTitle] = useState(words.title);
  const [detail, setDetail] = useState(words.detail);
  const [min, setMin] = useState(last?.min ?? 30);
  const [max, setMax] = useState(last?.max ?? 70);
  const [days, setDays] = useState(last?.days ?? 7);
  const [scores, setScores] = useState(last?.scores ?? [5, 5, 5, 5]);
  const [set, setSet] = useState({ ...DEFAULTS, ...(last ? { hours: last.hours } : {}) });
  const [repeats, setRepeats] = useState(false);
  const [called, setCalled] = useState({ en: "", ar: "" });
  const [teams, setTeams] = useState<TeamId[]>(item.teams.slice(0, 1));
  const [photos, setPhotos] = useState<string[]>(last?.files ?? []);
  const [tried, setTried] = useState(false);
  const [kind, setKind] = useState<Kind>((new URLSearchParams(location.hash.slice(1)).get("kind") as Kind) || (last?.units ? "bulk" : "one"));
  const [bulk, setBulk] = useState<BulkDraft>(last?.units ? { units: last.units, unit: last.unit!, min: last.min, max: last.max, least: last.least!, most: last.most ?? null } : { units: 1000, unit: { en: "photos", ar: "صورة" }, min: 0.1, max: 0.3, least: 50, most: 400 });
  const [parts, setParts] = useState<PartDraft[]>([{ id: "a", title: t("Header", "رأس الصفحة"), min: 20, max: 40, days: 6 }, { id: "b", title: t("Footer", "تذييل الصفحة"), min: 10, max: 20, days: 6 }, { id: "c", title: t("Page templates", "قوالب الصفحات"), min: 50, max: 90, days: null }]);
  const noTitle = tried && !title.trim();
  const badRange = !(min > 0) || max < min;
  const change = <K extends keyof typeof DEFAULTS>(key: K, value: (typeof DEFAULTS)[K]) => setSet((all) => ({ ...all, [key]: value }));
  const audience = PEOPLE.filter((p) => (set.audience === "teams" ? teams : item.teams).includes(p.team)).length;
  const draft: Task = {
    id: `new-${title.length}-${Date.now()}`, house: houseId, stage: "available", min, max, bidders: 0, opened: Date.now() - START,
    closes: Date.now() - START + Number(set.hours) * 3_600_000, deadline: days * 86_400_000, negotiable: set.negotiable,
    title: { en: title || t("Your task title", "عنوان المهمة"), ar: title || t("Your task title", "عنوان المهمة") },
    detail: { en: detail, ar: detail }, metrics: METRICS.map((name, i) => ({ name, score: scores[i]! })),
    ...(kind === "bulk" ? { units: bulk.units, unit: { en: bulk.unit.en || bulk.unit.ar, ar: bulk.unit.ar || bulk.unit.en }, min: bulk.min, max: bulk.max, least: bulk.least, ...(bulk.most ? { most: bulk.most } : {}) } : {}),
    ...(kind === "parts" ? { min: sum(parts.map((one) => one.min)), max: sum(parts.map((one) => one.max)), parts: parts.map((one) => ({ id: one.id, title: { en: one.title, ar: one.title }, min: one.min, max: one.max, deadline: (one.days ?? days) * 86_400_000 })) } : {}),
  };
  const publish = () => {
    setTried(true);
    if (!title.trim() || (kind === "one" ? badRange : kind === "bulk" ? badBulk(bulk) : parts.some(badPart))) return;
    if (waits) return;
    if (routine) {
      addTask({ ...draft, version: { routine: routine.id, n: number } });
      addVersion(routine.id, { ...last!, title: draft.title, detail: draft.detail, min: draft.min, max: draft.max, days, hours: set.hours, scores, files: photos, ...(kind === "bulk" ? { units: bulk.units, unit: draft.unit!, least: bulk.least, most: bulk.most ?? bulk.units } : {}) }, edited.map((one) => ({ name: one.name, from: { en: one.from, ar: one.from }, to: { en: one.to, ar: one.to } })));
    } else if (repeats) makeRoutine(draft, called.en.trim() || called.ar.trim() ? { en: called.en || called.ar, ar: called.ar || called.en } : draft.title);
    else addTask(draft);
    notify(t("Published", "نُشرت المهمة"), routine ? t(`Version ${number} is open for bids.`, `النسخة ${number} مفتوحة للعروض.`) : t(`${title} is open for bids.`, `المزاد مفتوح الآن على: ${title}`), item.teams);
    if (routine) go("routine", { routine: routine.id }); else go(repeats ? "routine" : "board");
  };
  const number = routine ? newest(routine).n + 1 : 1;
  const waits = Boolean(routine && newest(routine).state !== "done" && rule(houseId, "routine.overlap") === "block");
  const edited: Edited[] = [];
  if (last) {
    const see = (key: string, name: Text, from: string | number, to: string | number, undo: () => void) => { if (String(from) !== String(to)) edited.push({ key, name, from: String(from) || t("Empty", "فارغ"), to: String(to) || t("Empty", "فارغ"), undo }); };
    see("title", { en: "Title", ar: "العنوان" }, words.title, title, () => setTitle(words.title));
    if (words.detail !== detail) edited.push({ key: "detail", name: { en: "Description", ar: "الوصف" }, from: "", to: t("Rewritten", "أُعيدت كتابته"), undo: () => setDetail(words.detail) });
    see("files", { en: "Files", ar: "الملفات" }, last.files.join(", "), photos.join(", "), () => setPhotos(last.files));
    if (last.units) {
      see("units", { en: "Quantity", ar: "الكمية" }, last.units, bulk.units, () => setBulk({ ...bulk, units: last.units! }));
      see("min", { en: "Lowest points each", ar: "أقل نقاط للوحدة" }, last.min, bulk.min, () => setBulk({ ...bulk, min: last.min }));
      see("max", { en: "Highest points each", ar: "أعلى نقاط للوحدة" }, last.max, bulk.max, () => setBulk({ ...bulk, max: last.max }));
    } else {
      see("min", { en: "Lowest points", ar: "الحد الأدنى" }, last.min, min, () => setMin(last.min));
      see("max", { en: "Highest points", ar: "الحد الأقصى" }, last.max, max, () => setMax(last.max));
    }
    METRICS.forEach((name, i) => see(`m${i}`, name, last.scores[i]!, scores[i]!, () => setScores(scores.map((s, j) => (j === i ? last.scores[i]! : s)))));
    see("days", { en: "Days to deliver", ar: "أيام التنفيذ" }, last.days, days, () => setDays(last.days));
    see("hours", { en: "Auction length", ar: "مدة المزاد" }, t(`${last.hours} hours`, `${last.hours} ساعة`), t(`${set.hours} hours`, `${set.hours} ساعة`), () => change("hours", last.hours));
  }
  return (
    <div className="page">
      {routine ? <Bar crest={item.teams} title={t(`Publish version ${number}`, `انشر النسخة ${number}`)} fact={said(routine.name, lang)} back={<Button kind="quiet" className="back" icon={<ArrowLeft size={17} />} onClick={() => go("routine", { routine: routine.id })}><span>{t("Versions", "النسخ")}</span></Button>} />
        : <HouseHead title={t("Publish a task", "انشر مهمة")} />}
      <div className="publish">
        <form className="publish-form" noValidate onSubmit={(event) => { event.preventDefault(); publish(); }}>
          {routine && <Copied routine={routine} edited={edited} />}
          <KindPicker home={houseId} value={kind} onChange={setKind} />
          <section className="form-card">
          <h3><span className="section-icon"><FileText size={17} /></span>{t("The task", "المهمة")}</h3>
          <Field label={t("Title", "العنوان")} error={noTitle ? t("Give the task a title. It is the only required field.", "اكتب عنوانًا للمهمة. هو الحقل الإلزامي الوحيد.") : undefined} hint={t("The only required field.", "الحقل الإلزامي الوحيد.")}>
            {(id, note) => <input id={id} aria-describedby={note} aria-invalid={noTitle} className="input input-title" dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label={t("Description", "الوصف")}>
            {(id) => <textarea id={id} className="input" rows={3} dir="auto" value={detail} onChange={(e) => setDetail(e.target.value)} />}
          </Field>
          <div className="row">
            <label className="btn btn-plain file"><Paperclip size={16} />{t("Add photos or files", "أضف صورًا أو ملفات")}
              <input type="file" multiple onChange={(e) => setPhotos([...(e.target.files ?? [])].map((f) => f.name))} /></label>
            {photos.map((name) => <span key={name} className="hint" dir="auto">{name}<button type="button" className="icon" aria-label={t(`Remove ${name}`, `أزل ${name}`)} onClick={() => setPhotos(photos.filter((one) => one !== name))}><X size={15} /></button></span>)}
          </div>

          </section><section className="form-card">
          <h3><span className="section-icon"><Coins size={17} /></span>{kind === "bulk" ? t("Quantity and points", "الكمية والنقاط") : kind === "parts" ? t("Parts and points", "الأجزاء والنقاط") : t("Points", "النقاط")}</h3>
          {routine && <LastTimes routine={routine} />}
          {kind === "bulk" ? <BulkFields value={bulk} onChange={setBulk} /> : kind === "parts" ? <PartsFields value={parts} onChange={setParts} tried={tried} days={days} /> : <div className="pair">
            <Field label={t("Minimum", "الحد الأدنى")} error={badRange ? t("The minimum must be above zero and no higher than the maximum.", "يجب أن يكون الحد الأدنى أكبر من صفر ولا يتجاوز الأقصى.") : undefined}>
              {(id, note) => <input id={id} aria-describedby={note} aria-invalid={badRange} className="input num" type="number" min={1} value={min} onChange={(e) => setMin(Number(e.target.value))} />}
            </Field>
            <Field label={t("Maximum", "الحد الأقصى")}>{(id) => <input id={id} className="input num" type="number" min={1} value={max} onChange={(e) => setMax(Number(e.target.value))} />}</Field>
          </div>}

          </section><section className="form-card">
          <h3><span className="section-icon"><Gauge size={17} /></span>{t("Metrics for bidders", "مقاييس يراها المتقدمون")}</h3>
          <div className="scores">
            {METRICS.map((name, i) => (
              <label key={name.en}><span>{l(name)}</span>
                <input type="range" min={0} max={10} value={scores[i]} onChange={(e) => setScores(scores.map((s, j) => (j === i ? Number(e.target.value) : s)))} />
                <output className="num">{scores[i]}</output></label>
            ))}
          </div>

          </section><section className="form-card">
          <h3><span className="section-icon"><CalendarDays size={17} /></span>{t("Deadline", "موعد التسليم")}</h3>
          <div className="pair">
            <Field label={t("Days to deliver", "أيام التنفيذ")}>{(id) => <input id={id} className="input num" type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} />}</Field>
            <div className="field"><span className="label-gap" /><Switch on={set.negotiable} onChange={(on) => change("negotiable", on)} label={t("Bidders may propose another date", "يمكن للمتقدمين اقتراح موعد آخر")} /></div>
          </div>
          <Layer changed={set.negotiable !== DEFAULTS.negotiable} onUndo={() => change("negotiable", DEFAULTS.negotiable)} />

          </section><section className="form-card">
          <h3><span className="section-icon"><Gavel size={17} /></span>{t("Auction", "المزاد")}</h3>
          <Choice label={t("Auction length", "مدة المزاد")} value={set.hours} onChange={(v) => change("hours", v)}
            options={["12", "24", "48", "72"].map((v) => ({ value: v, label: t(`${v} hours`, `${v} ساعة`) }))} />
          <Layer changed={set.hours !== DEFAULTS.hours} onUndo={() => change("hours", DEFAULTS.hours)} />
          <Choice label={t("Who may bid", "من يحق له التقديم")} value={set.audience} onChange={(v) => change("audience", v)}
            options={[{ value: "house", label: t("Everyone in the house", "كل أعضاء الدار") }, { value: "teams", label: t("Chosen teams", "فرق محددة") }]} />
          {set.audience === "teams" && (
            <div className="row">{item.teams.map((team) => (
              <label key={team} className="check"><input type="checkbox" checked={teams.includes(team)} onChange={() => setTeams(teams.includes(team) ? teams.filter((x) => x !== team) : [...teams, team])} /><Crest teams={[team]} size={18} rim="transparent" />{l(TEAMS[team].name)}</label>
            ))}</div>
          )}
          <p className="hint">{count(audience, ["person in the sample can bid", "people in the sample can bid"], ["يمكن لشخص واحد التقديم", "يمكن لشخصين التقديم", "أشخاص يمكنهم التقديم", "شخصًا يمكنهم التقديم"])}</p>
          <Layer changed={set.audience !== DEFAULTS.audience} onUndo={() => change("audience", DEFAULTS.audience)} />

          </section><section className="form-card">
          <h3><span className="section-icon"><BadgeCheck size={17} /></span>{t("Who accepts the work", "من يقبل العمل")}</h3>
          <ol className="chain">
            {set.tester && <li><Who id="nour" sub={t("Tests first", "يختبر أولًا")} /><Button kind="quiet" aria-label={t("Remove the tester", "أزل المختبِر")} onClick={() => change("tester", false)}><X size={16} /></Button></li>}
            <li><Who id={item.managers[0]!} sub={t("House manager, always last", "مدير الدار، دائمًا في النهاية")} /></li>
          </ol>
          {!set.tester && <Button kind="plain" icon={<Plus size={16} />} onClick={() => change("tester", true)}>{t("Add an acceptor", "أضف مراجعًا")}</Button>}
          <Layer changed={set.tester !== DEFAULTS.tester} onUndo={() => change("tester", DEFAULTS.tester)} />

          </section>
          {!routine && rule(houseId, "routine.allowed") && <section className="form-card">
            <h3><span className="section-icon"><Repeat2 size={17} /></span>{t("Does it come back?", "هل تتكرر؟")}</h3>
            <Switch on={repeats} onChange={setRepeats} label={t("Make this a routine task", "اجعلها مهمة متكررة")} />
            <p className="hint">{t("You publish each new version yourself, whenever you need it. The settings are copied and the results of all versions stay together.", "تنشر كل نسخة جديدة بنفسك متى احتجت إليها. تُنسخ الإعدادات وتبقى نتائج كل النسخ معًا.")}</p>
            {repeats && <RoutineName value={called} onChange={setCalled} />}
          </section>}
          <div className="row form-end">
            <Button kind="solid" type="submit" disabled={waits}>{routine ? t(`Publish version ${number}`, `انشر النسخة ${number}`) : t("Publish the auction", "انشر المزاد")}</Button>
            <Button kind="quiet" onClick={() => go("board")}>{t("Back to the board", "العودة إلى اللوحة")}</Button>
          </div>
        </form>
        <aside className="publish-preview" aria-label={t("Preview", "معاينة")}>
          <h3>{t("What bidders will see", "ما سيراه المتقدمون")}</h3>
          <LotCard task={routine || repeats ? { ...draft, version: { routine: "", n: number } } : draft} preview />
        </aside>
      </div>
    </div>
  );
}

/** Appears only when a value differs from the house default (spec 1.2). */
function Layer({ changed, onUndo }: { changed: boolean; onUndo: () => void }) {
  const { t } = useText();
  const [scope, setScope] = useState<"task" | "house">("task");
  if (!changed) return null;
  return (
    <div className="layer">
      <span>{t("Changed from the house default. Use it for:", "يختلف عن إعداد الدار. طبّقه على:")}</span>
      <Choice small label={t("Apply the change to", "تطبيق التغيير على")} value={scope} onChange={setScope}
        options={[{ value: "task", label: t("This task only", "هذه المهمة فقط") }, { value: "house", label: t("Save as house default", "حفظ كإعداد للدار") }]} />
      <Button kind="quiet" onClick={onUndo}>{t("Undo", "تراجع")}</Button>
    </div>
  );
}
