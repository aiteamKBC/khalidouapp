import { useState, type DragEvent } from "react";
import { CalendarDays, CheckSquare, Flag, Lock, Paperclip, Plus, Settings2, Ticket as TicketIcon, X } from "lucide-react";
import { HOUSES, METRICS, PEOPLE, STAGES, START, TEAMS, at, house, person, type Stage, type Task, type TeamId } from "./data";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Countdown, Crest, Empty, Envelopes, Face, Field, PointsRange, Sheet, Switch, TeamNames, TimeLine, Who, useHouseFill } from "./kit";
import { CATALOGUE, OWN_MOVES, type Column, type Meaning } from "./catalogue";
import { LotCard } from "./auction";
import { useStore } from "./store";

/* ---------- the hall: every house hangs its banner ---------- */
export function Houses() {
  const { t, l, count } = useText();
  const houseFill = useHouseFill();
  const { go, viewer, admin } = useStore();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const list = HOUSES.filter((item) => scope === "all" || item.managers.includes(viewer));
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>{t("Auction houses", "دور المزادات")}</h1>
          <p>{t("Each crest carries the arms of the teams inside the house.", "يحمل شعار كل دار شارات الفرق المشاركة فيها.")}</p></div>
        <div className="row">
          {admin && <Button icon={<Plus size={16} />} onClick={() => go("house")}>{t("New house", "دار جديدة")}</Button>}
          <Choice label={t("Show", "عرض")} value={scope} onChange={setScope}
            options={[{ value: "all", label: t("All houses", "كل الدور") }, { value: "mine", label: t("I manage", "التي أديرها") }]} />
        </div>
      </header>
      <ul className="hall">
        {list.map((item, i) => (
          <li key={item.id} style={{ "--i": i } as React.CSSProperties}>
            <button type="button" className="banner" onClick={() => go("board", { house: item.id })}
              aria-label={t(`Open the ${item.name.en} house`, `افتح دار ${item.name.ar}`)}>
              <span className="banner-cloth" style={{ background: houseFill(item.teams, "105deg") }}>
                <Crest teams={item.teams} size={92} rim="#fff" />
                <span className="banner-name">{l(item.name)}</span>
                <span className="banner-live">
                  {item.live
                    ? <><b className="num">{item.live}</b>{item.live === 1 ? t("open auction", "مزاد مفتوح") : t("open auctions", "مزادات مفتوحة")}</>
                    : t("No open auctions", "لا توجد مزادات مفتوحة")}
                </span>
              </span>
            </button>
            <dl className="banner-facts">
              <div><dt>{t("Next to close", "الأقرب إغلاقًا")}</dt><dd>{item.nextClose ? <Countdown to={START + item.nextClose} /> : t("Nothing scheduled", "لا يوجد")}</dd></div>
              <div><dt>{t("Teams", "الفرق")}</dt><dd><TeamNames teams={item.teams} /></dd></div>
              <div><dt>{item.managers.length > 1 ? t("Managers", "المديرون") : t("Manager", "المدير")}</dt><dd>{item.managers.map((id) => l(person(id).name)).join(t(", ", "، "))}</dd></div>
              <div><dt>{t("Work underway", "أعمال جارية")}</dt><dd>{count(item.stages[1] + item.stages[2] + item.stages[3] + item.stages[4], ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"])}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- house board ---------- */
export function HouseHead({ children }: { children?: React.ReactNode }) {
  const { l, t } = useText();
  const { houseId, setHouse, surface, setScope, go, admin, viewer } = useStore();
  const item = house(houseId);
  const mine = surface === "dashboard" ? HOUSES : HOUSES.filter((h) => h.teams.includes("design"));
  return (
    <header className="house-head">
      <Crest teams={item.teams} size={56} rim="var(--ah-surface)" />
      <div className="house-title">
        <h1>{l(item.name)}</h1>
        <p><TeamNames teams={item.teams} />{t(". Managed by ", ". يديرها ")}{item.managers.map((id) => l(person(id).name)).join(t(" and ", " و"))}</p>
      </div>
      <nav className="house-switch" aria-label={t("Switch house", "تبديل الدار")}>
        {mine.map((h) => (
          <button key={h.id} type="button" aria-pressed={h.id === houseId} title={l(h.name)} aria-label={l(h.name)} onClick={() => setHouse(h.id)}>
            <Crest teams={h.teams} size={26} rim="transparent" />
          </button>
        ))}
      </nav>
      {surface === "dashboard" && (admin || item.managers.includes(viewer)) && <Button icon={<Settings2 size={16} />} onClick={() => { setScope(houseId); go("settings"); }}>{t("Settings", "الإعدادات")}</Button>}
      {children}
    </header>
  );
}

const STAGE_MEANING: Record<Stage, Meaning> = { available: "auction", taken: "held", progress: "working", submitted: "submitted", review: "review", done: "done" };
const DECIDES: Partial<Record<Meaning | "owner", Text>> = {
  owner: { en: "Only the person doing the work moves it.", ar: "لا ينقل البطاقة إلا من ينفّذ المهمة." },
  auction: { en: "Returning work to the auction is done from the task, so the reason is recorded.", ar: "تُعاد المهمة إلى المزاد من داخلها حتى يُسجَّل السبب." },
  submitted: { en: "Only the person doing the work can submit it.", ar: "لا يسلّم العمل إلا من ينفذه." },
  review: { en: "Review starts when the work is submitted.", ar: "تبدأ المراجعة بعد تسليم العمل." },
  done: { en: "Work is done when every acceptor has accepted it.", ar: "تكتمل المهمة بعد قبول جميع المراجعين." },
};

export function Board() {
  const { t, l } = useText();
  const store = useStore();
  const { houseId, tasks, surface, go, moveTask, notify, viewer, saved } = store;
  const manager = surface === "dashboard";
  const [open, setOpen] = useState<Task | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [columnOf, setColumnOf] = useState<Record<string, string>>({});
  const item = house(houseId);
  const visible = tasks.filter((task) => task.house === houseId &&
    (manager || task.owner === viewer || task.helpers?.includes(viewer)));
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
      </HouseHead>
      {visible.length === 0 ? (
        <Empty teams={item.teams} title={manager ? t("Nothing on this board yet", "لا توجد مهام على هذه اللوحة بعد") : t("You hold no work in this house", "ليس لديك عمل في هذه الدار")}
          action={<Button kind="solid" onClick={() => go(manager ? "publish" : "auctions")}>{manager ? t("Publish the first task", "انشر أول مهمة") : t("See open auctions", "المزادات المفتوحة")}</Button>}>
          {manager ? t("Published tasks appear here and move across as people take and deliver them.", "تظهر المهام المنشورة هنا وتنتقل بين الأعمدة مع إسنادها وتسليمها.") : t("Win an auction, or ask a manager for a task, and it will appear here.", "اربح مزادًا أو اطلب مهمة من المدير وستظهر هنا.")}
        </Empty>
      ) : (
        <div className="board" tabIndex={0} role="region" aria-label={t("Task board", "لوحة المهام")}>
          {columns.map((column) => {
            const cards = visible.filter((task) => columnFor(task)?.id === column.id);
            const known = STAGES.find((one) => one.name.en === column.name);
            return (
              <section key={column.id} className={`column${over === column.id ? " is-over" : ""}`}
                onDragOver={(event) => { event.preventDefault(); if (over !== column.id) setOver(column.id); }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
                onDrop={(event) => drop(event, column)}>
                <h2>{known ? l(known.name) : column.name}<span className="num">{cards.length}</span></h2>
                {cards.length ? cards.map((task) => <Card key={task.id} task={task} onOpen={() => setOpen(task)} drag={mayDrag(task)} />)
                  : <p className="column-empty">{t("Empty", "لا شيء هنا")}</p>}
              </section>
            );
          })}
        </div>
      )}
      {open && <TaskSheet task={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Card({ task, onOpen, drag }: { task: Task; onOpen: () => void; drag: boolean }) {
  const { t, l, date, points } = useText();
  const houseFill = useHouseFill();
  const teams = house(task.house).teams;
  const auction = task.stage === "available" && task.closes !== undefined;
  const late = task.deadline < 3 * 86_400_000 && !["available", "done"].includes(task.stage);
  return (
    <button type="button" className={`card${auction ? " card-lot" : ""}`} onClick={onOpen} draggable={drag}
      onDragStart={(event) => event.dataTransfer.setData("text/plain", task.id)}>
      {auction && <TimeLine from={START + (task.opened ?? 0)} to={START + task.closes!} fill={houseFill(teams, "to right")} />}
      <span className="card-title">{task.priority && <Flag size={13} className="ink-bad" aria-label={t("High priority", "أولوية عالية")} />}{l(task.title)}</span>
      {auction ? (
        <><PointsRange min={task.min} max={task.max} /><Envelopes count={task.bidders} /><Countdown to={START + task.closes!} /></>
      ) : (
        <>
          <span className="card-meta">
            {task.blocked && <Badge tone="bad" icon={<Lock size={12} />}>{t("Blocked", "متوقفة")}</Badge>}
            {Boolean(task.tickets) && <Badge tone="warn" icon={<TicketIcon size={12} />}>{task.tickets}</Badge>}
            {task.checklist && <span><CheckSquare size={13} /><bdi className="num">{task.checklist[0]}/{task.checklist[1]}</bdi></span>}
            {task.stage !== "done" && <span className={late ? "ink-warn" : ""}><CalendarDays size={13} />{date(at(task.deadline))}</span>}
          </span>
          <span className="card-foot">
            <span className="faces">{[task.owner!, ...(task.helpers ?? [])].map((id) => <Face key={id} id={id} size={26} />)}</span>
            <strong>{points(task.agreed ?? 0)}</strong>
          </span>
        </>
      )}
    </button>
  );
}

function TaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const { t, l, date, points } = useText();
  const { go, surface, viewer, moveTask } = useStore();
  const manager = surface === "dashboard";
  const jump = (...args: Parameters<typeof go>) => { onClose(); go(...args); };
  return (
    <Sheet title={l(task.title)} onClose={onClose}>
      <p className="lead">{l(task.detail)}</p>
      <dl className="facts">
        <div><dt>{t("Stage", "المرحلة")}</dt><dd>{l(STAGES.find((s) => s.id === task.stage)!.name)}</dd></div>
        <div><dt>{t("Points", "النقاط")}</dt><dd>{task.agreed ? points(task.agreed) : <PointsRange min={task.min} max={task.max} />}</dd></div>
        <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{date(at(task.deadline))}{task.negotiable && t(", negotiable", "، قابل للتفاوض")}</dd></div>
        {task.owner && <div><dt>{t("Held by", "المنفّذ")}</dt><dd><Who id={task.owner} /></dd></div>}
      </dl>
      {task.stage === "available" && <Envelopes count={task.bidders} />}
      <div className="row">
        {task.stage === "taken" && task.owner === viewer && <Button kind="solid" onClick={() => { moveTask(task.id, "progress"); onClose(); }}>{t("Start work", "ابدأ العمل")}</Button>}
        {task.stage === "available" && !manager && <Button kind="solid" onClick={() => jump("bid", { task: task.id })}>{t("Prepare a bid", "جهّز عرضك")}</Button>}
        {task.stage === "available" && manager && <p className="hint">{t("Bids open for you when the auction closes. A closed example is under Compare bids.", "تُفتح لك العروض عند إغلاق المزاد. يوجد مثال مغلق في شاشة مقارنة العروض.")}</p>}
        {task.stage === "available" && manager && <Button kind="solid" onClick={() => jump("compare")}>{t("See the closed example", "افتح المثال المغلق")}</Button>}
        {(task.stage === "submitted" || task.stage === "review") && manager && <Button kind="solid" onClick={() => jump("review")}>{t("Open the review queue", "افتح قائمة المراجعة")}</Button>}
        {Boolean(task.tickets) && <Button kind="solid" onClick={() => jump("ticket")}>{t("Open tickets", "افتح التذاكر")}</Button>}
      </div>
    </Sheet>
  );
}

/* ---------- publish ---------- */
const DEFAULTS = { hours: "24", negotiable: true, audience: "house", tester: true };

export function Publish() {
  const { t, l, count } = useText();
  const { houseId, addTask, go, notify } = useStore();
  const item = house(houseId);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [min, setMin] = useState(30);
  const [max, setMax] = useState(70);
  const [days, setDays] = useState(7);
  const [scores, setScores] = useState([5, 5, 5, 5]);
  const [set, setSet] = useState(DEFAULTS);
  const [teams, setTeams] = useState<TeamId[]>(item.teams.slice(0, 1));
  const [photos, setPhotos] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const noTitle = tried && !title.trim();
  const badRange = !(min > 0) || max < min;
  const change = <K extends keyof typeof DEFAULTS>(key: K, value: (typeof DEFAULTS)[K]) => setSet((all) => ({ ...all, [key]: value }));
  const audience = PEOPLE.filter((p) => (set.audience === "teams" ? teams : item.teams).includes(p.team)).length;
  const draft: Task = {
    id: `new-${title.length}-${Date.now()}`, house: houseId, stage: "available", min, max, bidders: 0, opened: Date.now() - START,
    closes: Date.now() - START + Number(set.hours) * 3_600_000, deadline: days * 86_400_000, negotiable: set.negotiable,
    title: { en: title || t("Your task title", "عنوان المهمة"), ar: title || t("Your task title", "عنوان المهمة") },
    detail: { en: detail, ar: detail }, metrics: METRICS.map((name, i) => ({ name, score: scores[i]! })),
  };
  const publish = () => {
    setTried(true);
    if (!title.trim() || badRange) return;
    addTask(draft);
    notify(t("Published", "نُشرت المهمة"), t(`${title} is open for bids.`, `المزاد مفتوح الآن على: ${title}`), item.teams);
    go("board");
  };
  return (
    <div className="page">
      <HouseHead />
      <div className="publish">
        <form className="publish-form" noValidate onSubmit={(event) => { event.preventDefault(); publish(); }}>
          <h2>{t("Publish a task", "انشر مهمة")}</h2>
          <Field label={t("Title", "العنوان")} error={noTitle ? t("Give the task a title. It is the only required field.", "اكتب عنوانًا للمهمة. هو الحقل الإلزامي الوحيد.") : undefined} hint={t("The only required field.", "الحقل الإلزامي الوحيد.")}>
            {(id, note) => <input id={id} aria-describedby={note} aria-invalid={noTitle} className="input input-title" dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label={t("Description", "الوصف")}>
            {(id) => <textarea id={id} className="input" rows={3} dir="auto" value={detail} onChange={(e) => setDetail(e.target.value)} />}
          </Field>
          <div className="row">
            <label className="btn btn-plain file"><Paperclip size={16} />{t("Add photos or files", "أضف صورًا أو ملفات")}
              <input type="file" multiple onChange={(e) => setPhotos([...(e.target.files ?? [])].map((f) => f.name))} /></label>
            {photos.map((name) => <span key={name} className="hint" dir="auto">{name}</span>)}
          </div>

          <h3>{t("Points", "النقاط")}</h3>
          <div className="pair">
            <Field label={t("Minimum", "الحد الأدنى")} error={badRange ? t("The minimum must be above zero and no higher than the maximum.", "يجب أن يكون الحد الأدنى أكبر من صفر ولا يتجاوز الأقصى.") : undefined}>
              {(id, note) => <input id={id} aria-describedby={note} aria-invalid={badRange} className="input num" type="number" min={1} value={min} onChange={(e) => setMin(Number(e.target.value))} />}
            </Field>
            <Field label={t("Maximum", "الحد الأقصى")}>{(id) => <input id={id} className="input num" type="number" min={1} value={max} onChange={(e) => setMax(Number(e.target.value))} />}</Field>
          </div>

          <h3>{t("Metrics for bidders", "مقاييس يراها المتقدمون")}</h3>
          <div className="scores">
            {METRICS.map((name, i) => (
              <label key={name.en}><span>{l(name)}</span>
                <input type="range" min={0} max={10} value={scores[i]} onChange={(e) => setScores(scores.map((s, j) => (j === i ? Number(e.target.value) : s)))} />
                <output className="num">{scores[i]}</output></label>
            ))}
          </div>

          <h3>{t("Deadline", "موعد التسليم")}</h3>
          <div className="pair">
            <Field label={t("Days to deliver", "أيام التنفيذ")}>{(id) => <input id={id} className="input num" type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} />}</Field>
            <div className="field"><span className="label-gap" /><Switch on={set.negotiable} onChange={(on) => change("negotiable", on)} label={t("Bidders may propose another date", "يمكن للمتقدمين اقتراح موعد آخر")} /></div>
          </div>
          <Layer changed={set.negotiable !== DEFAULTS.negotiable} onUndo={() => change("negotiable", DEFAULTS.negotiable)} />

          <h3>{t("Auction", "المزاد")}</h3>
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

          <h3>{t("Who accepts the work", "من يقبل العمل")}</h3>
          <ol className="chain">
            {set.tester && <li><Who id="nour" sub={t("Tests first", "يختبر أولًا")} /><Button kind="quiet" aria-label={t("Remove the tester", "أزل المختبِر")} onClick={() => change("tester", false)}><X size={16} /></Button></li>}
            <li><Who id={item.managers[0]!} sub={t("House manager, always last", "مدير الدار، دائمًا في النهاية")} /></li>
          </ol>
          {!set.tester && <Button kind="plain" icon={<Plus size={16} />} onClick={() => change("tester", true)}>{t("Add an acceptor", "أضف مراجعًا")}</Button>}
          <Layer changed={set.tester !== DEFAULTS.tester} onUndo={() => change("tester", DEFAULTS.tester)} />

          <div className="row form-end">
            <Button kind="solid" type="submit">{t("Publish the auction", "انشر المزاد")}</Button>
            <Button kind="quiet" onClick={() => go("board")}>{t("Back to the board", "العودة إلى اللوحة")}</Button>
          </div>
        </form>
        <aside className="publish-preview" aria-label={t("Preview", "معاينة")}>
          <h3>{t("What bidders will see", "ما سيراه المتقدمون")}</h3>
          <LotCard task={draft} preview />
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
