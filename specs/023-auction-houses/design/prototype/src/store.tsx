import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { REVIEWS, TASKS, type HouseId, type ReviewItem, type Task, type TeamId } from "./data";
import type { Text } from "./i18n";
import { ArmsContext, type ArmsMap, type Notice } from "./kit";
import { TEAM_IDS } from "./data";
import { defaultArms } from "./arms";
import type { Value } from "./catalogue";
import { ACCOUNTS } from "./staff";
import { ROUTINES, type Routine, type Version } from "./routine-data";

export type Surface = "dashboard" | "portal" | "desktop";
export type Screen =
  | "houses" | "board" | "publish" | "compare" | "auctions" | "bid"
  | "review" | "ticket" | "balance" | "leaderboard" | "statistics" | "components"
  | "settings" | "teams" | "house" | "accounts" | "helpers" | "offers" | "bulkaward" | "partsaward" | "routines" | "routine" | "strikes" | "ask" | "requests" | "answer";
export type Scope = "company" | HouseId | "task";
type Change = { who: string; where: Scope; key: string; from: string; to: string; when: number };
const SAVED: Partial<Record<Scope, Record<string, Value>>> = {
  studio: { "acceptance.steps": ["nour"], "auction.length_hours": 48, "work.max_open_tasks": 3, "bulk.relist_lot": 100, "board.columns": [
    { id: "c1", name: { en: "Available", ar: "متاحة" }, meaning: "auction" }, { id: "c2", name: { en: "Taken", ar: "مُسندة" }, meaning: "held" }, { id: "c3", name: { en: "In progress", ar: "قيد التنفيذ" }, meaning: "working" }, { id: "c7", name: { en: "Waiting for client", ar: "بانتظار العميل" }, meaning: "working" },
    { id: "c4", name: { en: "Submitted", ar: "مُسلَّمة" }, meaning: "submitted" }, { id: "c5", name: { en: "Under review", ar: "قيد المراجعة" }, meaning: "review" }, { id: "c6", name: { en: "Done", ar: "مكتملة" }, meaning: "done" }] },
  design: { "creativity.mode": "required", "bonus.max_percent": 30 },
  task: { "auction.length_hours": 72 },
};

export type Ticket = {
  id: number; by: string; state: "open" | "fixed" | "closed"; title: Text; openedHours: number;
  messages: { by: string; hours: number; text: Text }[];
};
const TICKETS: Ticket[] = [
  { id: 3, by: "dalia", state: "open", openedHours: 6, title: { en: "Header jumps when it becomes sticky", ar: "الرأس يقفز عند التثبيت" }, messages: [
    { by: "dalia", hours: 6, text: { en: "Scroll slowly on the course page. The header drops about 8 pixels at the moment it sticks. It is easiest to see at 1280 wide.", ar: "مرّر الصفحة ببطء. ينزل الرأس نحو 8 بكسل لحظة التثبيت، ويظهر ذلك بوضوح على عرض 1280." } },
    { by: "nour", hours: 3, text: { en: "Reproduced it. The shadow adds height, so I am moving it to a pseudo-element.", ar: "ظهرت المشكلة عندي. الظل يزيد الارتفاع، وسأنقله إلى عنصر زائف." } },
  ] },
  { id: 2, by: "dalia", state: "fixed", openedHours: 28, title: { en: "Arabic title wraps under the logo", ar: "العنوان العربي ينزل تحت الشعار" }, messages: [
    { by: "dalia", hours: 28, text: { en: "Long Arabic course names run under the logo on mobile.", ar: "أسماء الدورات العربية الطويلة تدخل تحت الشعار على الهاتف." } },
    { by: "nour", hours: 9, text: { en: "Fixed: the title now has its own row below 480.", ar: "تم الإصلاح: أصبح للعنوان سطر مستقل تحت عرض 480." } },
  ] },
  { id: 1, by: "ziad", state: "closed", openedHours: 40, title: { en: "Hero image is not compressed", ar: "صورة الواجهة غير مضغوطة" }, messages: [
    { by: "ziad", hours: 40, text: { en: "The hero is 3.1 MB. Please export it under 300 KB.", ar: "حجم الصورة 3.1 ميجابايت. يُرجى تصديرها بأقل من 300 كيلوبايت." } },
  ] },
];

/** One helper's part of a task. The person who won the task keeps the rest. */
export type Share = { who: string; percent: number; state: "draft" | "waiting" | "approval" | "accepted" | "declined"; job?: Text; reason?: Text };
const LINA: Share = { who: "lina", percent: 25, state: "accepted", job: { en: "Ink and colour the eight badges", ar: "تحبير الأوسمة الثمانية وتلوينها" } };
const TAREK: Share = { who: "tarek", percent: 15, state: "waiting", job: { en: "Generate the pattern behind each badge", ar: "توليد النقش خلف كل وسام" } };
/** Review-bar shortcuts to each state of the two helper screens. */
export const CREW_STATES: Record<string, Share[]> = {
  none: [], draft: [LINA, { ...TAREK, state: "draft" }], waiting: [LINA, TAREK],
  declined: [LINA, { ...TAREK, state: "declined", reason: { en: "I'm on the support classifier until Thursday, so I would hold you up.", ar: "أعمل على تصنيف الدعم حتى الخميس وسأؤخرك." } }],
  accepted: [LINA, { ...TAREK, state: "accepted" }],
};
const CREWS: Record<string, Share[]> = {
  t14: CREW_STATES.draft!,
  t6: [{ who: "lina", percent: 30, state: "accepted" }],
  t4: [{ who: "nour", percent: 30, state: "waiting", job: { en: "Draw the eight icons for the language courses. I will do the other sixteen and the export.", ar: "رسم ثماني أيقونات لدورات اللغات. سأرسم الست عشرة الأخرى وأجهز الملفات." } }],
  t5: [{ who: "nour", percent: 20, state: "waiting" }, { who: "rami", percent: 25, state: "accepted" }],
  t8: [{ who: "yusuf", percent: 25, state: "accepted" }],
};

export type Strike = { id: number; who: string; by: string; house: HouseId; days: number; reason: Text; task?: Text; gone?: boolean };
const K = (id: number, who: string, by: string, house: HouseId, days: number, en: string, ar: string): Strike => ({ id, who, by, house, days, reason: { en, ar } });
const STRIKES: Strike[] = [
  K(1, "yusuf", "salma", "design", 52, "Took the event photos and did not deliver any of them.", "أخذ صور الفعالية ولم يسلّم أيًا منها."),
  K(2, "yusuf", "dalia", "studio", 23, "Stopped answering for six days while the client waited.", "لم يرد ستة أيام والعميل ينتظر."),
  K(3, "yusuf", "dalia", "studio", 3, "Handed in the same draft three times after the tickets were explained.", "سلّم المسودة نفسها ثلاث مرات بعد شرح التذاكر."),
  K(4, "ziad", "dalia", "ai", 12, "Passed the work to someone outside the company without asking.", "أعطى العمل لشخص خارج الشركة دون استئذان."),
];
const MINE = (n: number): Strike[] => [K(11, "nour", "salma", "design", 30, "The workshop signs were not ready on the morning of the workshop.", "لم تكن لافتات الورشة جاهزة صباح يوم الورشة."), K(12, "nour", "dalia", "studio", 14, "Left the badge set without telling anyone.", "تُركت مجموعة الأوسمة دون إبلاغ أحد."), K(13, "nour", "hana", "general", 1, "Did not come to two agreed handovers.", "لم يحضر موعدي تسليم متفق عليهما.")].slice(0, n);

export type MyBid = { points: number; days: number | null; text: string; link: string; files: string[]; units?: number; price?: number; fewer?: boolean; picks?: Record<string, number> };

function useStoreValue() {
  const [surface, setSurface] = useState<Surface>("dashboard");
  const [screen, setScreen] = useState<Screen>("houses");
  const [houseId, setHouse] = useState<HouseId>("studio");
  const [taskId, setTask] = useState("t1");
  const [tasks, setTasks] = useState<Task[]>(TASKS);
  const [bids, setBids] = useState<Record<string, MyBid>>({});
  const [withdrawn, setWithdrawn] = useState<string[]>([]);
  const [crews, setCrews] = useState(CREWS);
  const [strikes, setStrikes] = useState(STRIKES);
  const [routines, setRoutines] = useState<Routine[]>(ROUTINES);
  const [routineId, setRoutine] = useState("news");
  const [again, setAgain] = useState<string | null>(null);
  const [award, setAward] = useState<{ who: string; reason: string } | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>(REVIEWS);
  const [tickets, setTickets] = useState<Ticket[]>(TICKETS);
  const [arms, setArms] = useState<ArmsMap>(() => Object.fromEntries(TEAM_IDS.map((id, n) => [id, defaultArms(n)])) as ArmsMap);
  const [asAdmin, setAdmin] = useState(true);
  /** A house manager without a dashboard account: the portal shows "Manage houses", which opens the manager screens in a slim frame. */
  const [leads, setLeads] = useState(false);
  const [slim, setSlim] = useState(false);
  const [accounts, setAccounts] = useState(ACCOUNTS);
  const admin = asAdmin && !slim;
  const [scope, setScope] = useState<Scope>("company");
  const [saved, setSaved] = useState(SAVED);
  const [log, setLog] = useState<Change[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  return useMemo(() => {
    const go = (next: Screen, options: { house?: HouseId; task?: string; routine?: string; again?: string } = {}) => {
      if (options.routine) setRoutine(options.routine);
      setAgain(options.again ?? null);
      if (options.house) setHouse(options.house);
      if (options.task) setTask(options.task);
      setScreen(next);
      window.scrollTo({ top: 0 });
      document.querySelector(".window-body")?.scrollTo({ top: 0 });
    };
    const adjust = (id: string, by: number) =>
      setTasks((all) => all.map((task) => (task.id === id ? { ...task, bidders: task.bidders + by } : task)));
    const fresh = (n: number): Version => ({ n, state: "auction", ago: 0, points: 0, bids: 0, days: 0, hours: 0, late: 0, back: 0, tickets: 0, who: [], changes: [] });
    return {
      routines, setRoutines, routineId, again, strikes, setStrikes,
      myStrikes: (n: number) => setStrikes([...STRIKES, ...MINE(n)]),
      takeBack: (id: string, reason: Text) => setTasks((all) => all.map((task) => { if (task.id !== id) return task; const { owner, agreed, closes: _closes, ...rest } = task; return { ...rest, stage: "available", bidders: 0, back: { who: owner!, reason, bids: [{ who: owner!, points: agreed ?? 40, deadline: 86_400_000 * 5 }, ...["lina", "tarek", "yusuf"].filter((who) => who !== owner).map((who, i) => ({ who, points: (agreed ?? 40) + 4.5 * (i + 1), deadline: 86_400_000 * (6 + i) }))] } }; })),
      giveTo: (id: string, who: string, points: number) => setTasks((all) => all.map((task) => { if (task.id !== id) return task; const { back: _back, ...rest } = task; return { ...rest, stage: "taken", owner: who, agreed: points }; })),
      /** The task becomes version 1 of a new routine. */
      makeRoutine: (task: Task, name: Text) => {
        const id = `r${Date.now()}`;
        const last = { title: task.title, detail: task.detail, min: task.min, max: task.max, days: Math.max(1, Math.round(task.deadline / 86_400_000)), hours: "24", scores: task.metrics?.map((one) => one.score) ?? [5, 5, 5, 5], files: [], ...(task.units ? { units: task.units, unit: task.unit!, least: task.least ?? 1, most: task.most ?? task.units } : {}) };
        const state = ({ available: "auction", taken: "held", progress: "working", submitted: "submitted", review: "review", done: "done" } as const)[task.stage];
        const one = { ...fresh(1), state, bids: task.bidders, who: task.owner ? [task.owner] : [], ...(state === "done" ? { points: task.agreed ?? 0, days: 5, hours: 8, ago: 9 } : {}) };
        setRoutines((all) => [...all, { id, house: task.house, name, ...(task.unit ? { unit: task.unit } : {}), versions: [one], last }]);
        setTasks((all) => { const next = { ...task, version: { routine: id, n: 1 } }; return all.some((it) => it.id === task.id) ? all.map((it) => (it.id === task.id ? next : it)) : [next, ...all]; });
        setRoutine(id);
        return id;
      },
      addVersion: (id: string, last: Routine["last"], changes: Version["changes"]) => setRoutines((all) => all.map((one) => (one.id === id ? { ...one, last, versions: [...one.versions, { ...fresh(one.versions.length + 1), changes }] } : one))),
      surface, setSurface, screen, go, houseId, setHouse, taskId, tasks, bids, withdrawn, award, setAward,
      reviews, setReviews, tickets, setTickets, notices, arms, setArms, admin, setAdmin, scope, setScope, saved, setSaved, log, setLog,
      crews, setCrew: (id: string, crew: Share[]) => setCrews((all) => ({ ...all, [id]: crew })),
      accounts, setAccounts, leads, setLeads, slim,
      manage: (on: boolean) => { setLeads(true); setSlim(on); setSurface(on ? "dashboard" : "portal"); if (on) { setHouse("design"); setScope("design"); } else setScope(asAdmin ? "company" : "studio"); go(on ? "houses" : "auctions"); },
      viewer: slim || (surface === "portal" && leads) ? "salma" : surface === "dashboard" ? "dalia" : "nour",
      addTask: (task: Task) => setTasks((all) => [task, ...all]),
      moveTask: (id: string, stage: Task["stage"]) =>
        setTasks((all) => all.map((task) => (task.id === id ? { ...task, stage } : task))),
      sealBid: (id: string, bid: MyBid) => { setBids((all) => ({ ...all, [id]: bid })); adjust(id, 1); },
      withdraw: (id: string) => {
        setBids(({ [id]: _gone, ...rest }) => rest);
        setWithdrawn((all) => [...all, id]);
        adjust(id, -1);
      },
      notify: (title: string, body: string, teams: TeamId[], goTo?: () => void) => {
        const id = Date.now() + Math.random();
        setNotices((all) => [...all.slice(-2), { id, title, body, teams, ...(goTo ? { go: goTo } : {}) }]);
        setTimeout(() => setNotices((all) => all.filter((item) => item.id !== id)), 9000);
      },
      dismiss: (id: number) => setNotices((all) => all.filter((item) => item.id !== id)),
    };
  }, [surface, screen, houseId, taskId, tasks, bids, withdrawn, award, crews, strikes, routines, routineId, again, reviews, tickets, notices, arms, asAdmin, admin, scope, saved, log, accounts, leads, slim]);
}
type Store = ReturnType<typeof useStoreValue>;
const StoreContext = createContext<Store | null>(null);
export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreValue();
  return <StoreContext.Provider value={store}><ArmsContext.Provider value={store.arms}>{children}</ArmsContext.Provider></StoreContext.Provider>;
}
export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error("StoreProvider is missing");
  return store;
}
