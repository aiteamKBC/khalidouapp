import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, BarChart3, CalendarCheck2, ClipboardCheck, Clock, Coins, Gavel, Landmark, LayoutDashboard, LayoutGrid, Moon, Send, ShieldAlert, SlidersHorizontal, Sun, Trophy, UserRound, Users, type LucideIcon } from "lucide-react";
import { appearanceVariables } from "../../../../../frontend/shared/appearance-palettes";
import { Auctions, BidScreen, Compare } from "./auction";
import { Components } from "./components";
import { Review, TicketScreen } from "./delivery";
import { Offers, ShareWork, useOffers } from "./helpers";
import { Board, Houses, Publish } from "./houses";
import { BulkAward, PartsAward } from "./kinds";
import { LangContext, useText, type Lang, type Text } from "./i18n";
import { Button, Face, Toasts } from "./kit";
import { Accounts } from "./people";
import { person } from "./data";
import { Balance, Leaderboard, Statistics } from "./points";
import { AskScreen, ManageRequests, MyRequests } from "./requests";
import { RoutinePage, Routines } from "./routines";
import { HouseEditor, Settings, TeamArms } from "./settings";
import { Strikes } from "./strikes";
import { CREW_STATES, StoreProvider, useStore, type Screen, type Surface } from "./store";

const T = (en: string, ar: string): Text => ({ en, ar });
const SCREENS: Record<Screen, { name: Text; on: Surface[]; view: () => React.ReactNode }> = {
  houses: { name: T("House list", "قائمة الدور"), on: ["dashboard"], view: () => <Houses /> },
  board: { name: T("House board", "لوحة الدار"), on: ["dashboard", "portal", "desktop"], view: () => <Board /> },
  publish: { name: T("Publish a task", "نشر مهمة"), on: ["dashboard"], view: () => <Publish /> },
  compare: { name: T("Compare bids", "مقارنة العروض"), on: ["dashboard"], view: () => <Compare /> },
  bulkaward: { name: T("Award a quantity", "ترسية كمية"), on: ["dashboard"], view: () => <BulkAward /> },
  partsaward: { name: T("Award parts", "ترسية الأجزاء"), on: ["dashboard"], view: () => <PartsAward /> },
  routines: { name: T("Routine tasks", "المهام المتكررة"), on: ["dashboard"], view: () => <Routines /> },
  routine: { name: T("One routine task", "مهمة متكررة واحدة"), on: ["dashboard"], view: () => <RoutinePage /> },
  strikes: { name: T("Strikes and bans", "الإنذارات والحظر"), on: ["dashboard"], view: () => <Strikes /> },
  auctions: { name: T("Open auctions", "المزادات المفتوحة"), on: ["portal", "desktop"], view: () => <Auctions /> },
  bid: { name: T("Bid form", "نموذج العرض"), on: ["portal", "desktop"], view: () => <BidScreen /> },
  review: { name: T("Review queue", "قائمة المراجعة"), on: ["dashboard", "portal", "desktop"], view: () => <Review /> },
  ticket: { name: T("Ticket thread", "محادثة التذكرة"), on: ["dashboard", "portal", "desktop"], view: () => <TicketScreen /> },
  helpers: { name: T("Share the work with helpers", "تقاسم العمل مع مساعدين"), on: ["portal", "desktop"], view: () => <ShareWork /> },
  offers: { name: T("A share offered to me", "حصة معروضة عليّ"), on: ["portal", "desktop"], view: () => <Offers /> },
  ask: { name: T("Ask to do a task", "اطلب تنفيذ مهمة"), on: ["portal", "desktop"], view: () => <AskScreen /> },
  requests: { name: T("My requests", "طلباتي"), on: ["portal", "desktop"], view: () => <MyRequests /> },
  answer: { name: T("Requests from employees", "طلبات الموظفين"), on: ["dashboard"], view: () => <ManageRequests /> },
  balance: { name: T("My points", "نقاطي"), on: ["portal", "desktop"], view: () => <Balance /> },
  leaderboard: { name: T("Leaderboard", "لوحة الصدارة"), on: ["dashboard", "portal", "desktop"], view: () => <Leaderboard /> },
  settings: { name: T("Settings: rules", "الإعدادات: القواعد"), on: ["dashboard"], view: () => <Settings /> },
  teams: { name: T("Settings: team crests", "الإعدادات: شارات الفرق"), on: ["dashboard"], view: () => <TeamArms /> },
  house: { name: T("Settings: houses", "الإعدادات: الدور"), on: ["dashboard"], view: () => <HouseEditor /> },
  accounts: { name: T("Settings: accounts", "الإعدادات: الحسابات"), on: ["dashboard"], view: () => <Accounts /> },
  statistics: { name: T("Statistics", "الإحصائيات"), on: ["dashboard", "portal", "desktop"], view: () => <Statistics /> },
  components: { name: T("Components", "المكونات"), on: ["dashboard", "portal", "desktop"], view: () => <Components /> },
};
const SURFACES: { id: Surface; name: Text }[] = [
  { id: "dashboard", name: T("Dashboard", "لوحة التحكم") }, { id: "portal", name: T("Employee portal", "بوابة الموظف") }, { id: "desktop", name: T("Desktop app", "تطبيق الكمبيوتر") },
];
/** Only a company admin opens these. */
const ADMIN: Screen[] = ["teams", "house", "accounts"];
type Skin = "orbit" | "ember" | "forest";

function App({ lang, setLang }: { lang: Lang; setLang: (lang: Lang) => void }) {
  const { t, l } = useText();
  const store = useStore();
  const { surface, screen, go, setSurface, admin, setAdmin, setScope, slim, leads, setLeads, manage } = store;
  const place = slim ? "manage" : surface;
  const query = new URLSearchParams(location.hash.slice(1));
  const [dark, setDark] = useState(query.get("theme") === "dark");
  const [skin, setSkin] = useState<Skin>((query.get("skin") as Skin) || "orbit");
  const [stateId, setStateId] = useState("draft");
  const show = (id: string) => { setStateId(id); store.setCrew("t14", CREW_STATES[id] ?? []); };
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const first = query.get("surface") as Surface | "manage" | null;
    const page = query.get("screen") as Screen | null;
    if (first === "manage") manage(true);
    if (query.get("leads")) setLeads(true);
    if (first && first !== "manage" && SURFACES.some((one) => one.id === first)) setSurface(first);
    if (page && page in SCREENS) go(page, { ...(query.get("task") ? { task: query.get("task")! } : {}), ...(query.get("routine") ? { routine: query.get("routine")! } : {}), ...(query.get("again") ? { again: query.get("again")! } : {}) });
    if (query.get("strikes")) store.myStrikes(Number(query.get("strikes")));
    if (query.get("state")) show(query.get("state")!);
    setReady(true);
    // Read the deep link once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = lang;
    if (ready) history.replaceState(null, "", `#${new URLSearchParams({ surface: place, screen, theme: dark ? "dark" : "light", lang, skin, ...(leads && !slim ? { leads: "1" } : {}) })}`);
  }, [lang, place, screen, dark, skin, leads, slim, ready]);
  const step = (id: string) => ({ none: t("No helpers yet", "بلا مساعدين"), draft: t("Setting a share", "تحديد حصة"), waiting: t("Waiting for an answer", "بانتظار الرد"), declined: t("One declined", "رُفضت حصة"), accepted: t("All accepted", "قُبلت كلها") })[id] ?? id;
  const change = (next: Surface | "manage") => { if (next === "manage") return manage(true); if (slim) manage(false); setSurface(next); if (slim || !SCREENS[screen].on.includes(next)) go(next === "dashboard" ? "houses" : "auctions"); };
  const vars = place === "dashboard" ? {} : (appearanceVariables({ skin, mode: dark ? "dark" : "light" }) as React.CSSProperties);
  return (
    <div className={`ah ah-${slim ? "portal" : surface}${dark ? " is-dark" : ""}`} style={vars}>
      <div className="review-bar">
        <strong>{t("Auction houses design", "تصميم دور المزادات")}</strong>
        <label>{t("Surface", "الواجهة")}<select value={place} onChange={(e) => change(e.target.value as Surface | "manage")}>{SURFACES.map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}<option value="manage">{t("Manage houses, from the portal", "إدارة الدور، من البوابة")}</option></select></label>
        <label>{t("Screen", "الشاشة")}<select value={screen} onChange={(e) => go(e.target.value as Screen)}>{(Object.keys(SCREENS) as Screen[]).filter((id) => SCREENS[id].on.includes(surface) && (admin || !ADMIN.includes(id))).map((id) => <option key={id} value={id}>{l(SCREENS[id].name)}</option>)}</select></label>
        {surface === "portal" && <label>{t("Signed in as", "الدخول بصفة")}<select value={leads ? "leads" : "employee"} onChange={(e) => setLeads(e.target.value === "leads")}><option value="employee">{t("Employee", "موظف")}</option><option value="leads">{t("House manager, no dashboard account", "مدير دار بلا حساب لوحة تحكم")}</option></select></label>}
        {place === "dashboard" && <label>{t("Signed in as", "الدخول بصفة")}<select value={admin ? "admin" : "manager"} onChange={(e) => { const next = e.target.value === "admin"; setAdmin(next); setScope(next ? "company" : "studio"); if (!next && ADMIN.includes(screen)) go("settings"); }}><option value="admin">{t("Admin", "مسؤول")}</option><option value="manager">{t("House manager", "مدير دار")}</option></select></label>}
        {place !== "dashboard" && <label>{t("Palette", "الألوان")}<select value={skin} onChange={(e) => setSkin(e.target.value as Skin)}><option value="orbit">Orbit</option><option value="ember">Ember</option><option value="forest">Forest</option></select></label>}
        {screen === "bid" && <label>{t("Task", "المهمة")}<select value={store.taskId} onChange={(e) => go("bid", { task: e.target.value })}><option value="t1">{t("One task", "مهمة واحدة")}</option><option value="t15">{t("A quantity", "كمية")}</option><option value="t16">{t("In parts", "على أجزاء")}</option><option value="t19">{t("A routine", "متكررة")}</option></select></label>}
        {surface !== "dashboard" && <label>{t("Strikes", "الإنذارات")}<select value={store.strikes.filter((one) => one.who === "nour").length} onChange={(e) => store.myStrikes(Number(e.target.value))}>{[0, 1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>}
        {screen === "helpers" && <label>{t("Show", "الحالة")}<select value={stateId} onChange={(e) => show(e.target.value)}>{Object.keys(CREW_STATES).map((id) => <option key={id} value={id}>{step(id)}</option>)}</select></label>}
        <button type="button" onClick={() => setDark(!dark)}>{dark ? <Sun size={15} /> : <Moon size={15} />}{dark ? t("Light", "فاتح") : t("Dark", "داكن")}</button>
        <button type="button" onClick={() => setLang(lang === "en" ? "ar" : "en")} lang={lang === "en" ? "ar" : "en"}>{lang === "en" ? "العربية" : "English"}</button>
        <span>{t("Sample data", "بيانات تجريبية")}</span>
      </div>
      <Shell><main className="stage" key={`${place}-${screen}-${store.again ?? ""}`}>{SCREENS[screen].view()}</main></Shell>
      <Toasts items={store.notices} onDismiss={store.dismiss} />
    </div>
  );
}

const GROUP: Partial<Record<Screen, Screen>> = { bid: "auctions", publish: "houses", compare: "houses", bulkaward: "houses", partsaward: "houses", routines: "houses", routine: "houses", ticket: "review", teams: "settings", house: "settings", accounts: "settings" };
/** An employee reaches tickets from the work he holds; a manager from the review queue. */
const activeTab = (surface: Surface, screen: Screen): Screen =>
  surface === "dashboard" ? (screen === "board" ? "houses" : GROUP[screen] ?? screen) : screen === "ticket" || screen === "helpers" || screen === "offers" || screen === "ask" || screen === "requests" ? "board" : GROUP[screen] ?? screen;
function Shell({ children }: { children: React.ReactNode }) {
  const { t, l } = useText();
  const { surface, screen, go, reviews, viewer, admin, slim, leads, manage } = useStore();
  const offers = useOffers().filter((one) => one.share.state === "waiting").length;
  const waiting = reviews.filter((item) => item.chain[item.step] === viewer).length;
  const link = (id: Screen, name: Text, Icon: LucideIcon) => (
    <button key={id} type="button" aria-current={activeTab(surface, screen) === id ? "page" : undefined} onClick={() => go(id)}>
      <Icon size={18} />{l(name)}{id === "review" && waiting > 0 && <span className="nav-count num">{waiting}</span>}{id === "board" && surface !== "dashboard" && offers > 0 && <span className="nav-count num">{offers}</span>}</button>
  );
  const views = <>{link("houses", T("Houses", "الدور"), Landmark)}{link("answer", T("Requests", "الطلبات"), Send)}{link("review", T("To review", "للمراجعة"), ClipboardCheck)}{link("strikes", T("Strikes", "الإنذارات"), ShieldAlert)}{link("leaderboard", T("Leaderboard", "لوحة الصدارة"), Trophy)}{link("statistics", T("Statistics", "الإحصائيات"), BarChart3)}{link("settings", T("Settings", "الإعدادات"), SlidersHorizontal)}</>;
  useEffect(() => { document.querySelector(".slim-views [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [slim, screen]);
  if (slim) return (
    <div className="slim">
      <header className="slim-top"><div className="brand"><span className="brand-logo" /><span>Khaliduo</span></div>
        <strong className="slim-title">{t("Manage houses", "إدارة الدور")}</strong>
        <span className="slim-who"><Face id={viewer} /><span>{l(person(viewer).name)}</span></span>
        <Button className="back" icon={<ArrowLeft size={16} />} onClick={() => manage(false)}>{t("Back to my portal", "العودة إلى بوابتي")}</Button></header>
      <nav className="tabs slim-views" aria-label={t("Manage houses", "إدارة الدور")}>{views}</nav>
      {children}
    </div>
  );
  if (surface === "dashboard") return (
    <div className="dash">
      <nav className="dash-nav" aria-label={t("Main", "الرئيسية")}>
        <div className="brand"><span className="brand-logo" /><span>Khaliduo</span></div>
        <p>{t("Existing pages", "الصفحات الحالية")}</p>
        {([[LayoutDashboard, T("Overview", "نظرة عامة")], [CalendarCheck2, T("Attendance", "الحضور")], [Users, T("Teams", "الفرق")]] as [LucideIcon, Text][]).map(([Icon, name]) => <span key={name.en} className="nav-idle"><Icon size={18} />{l(name)}</span>)}
        <p>{t("Auctions", "المزادات")}</p>
        {views}
        <div className="dash-user"><Face id={viewer} /><span>{t("Dalia Nassar", "داليا نصار")}<small>{admin ? t("Admin", "مسؤول") : t("House manager", "مدير دار")}</small></span></div>
      </nav>
      <div className="dash-main">{children}</div>
    </div>
  );
  const tabs = <nav className="tabs" aria-label={t("Auctions", "المزادات")}>{link("auctions", T("Auctions", "المزادات"), Gavel)}{link("board", T("My work", "أعمالي"), Landmark)}{link("review", T("To review", "للمراجعة"), ClipboardCheck)}{link("balance", T("My points", "نقاطي"), Coins)}{link("statistics", T("My statistics", "إحصائياتي"), BarChart3)}{link("leaderboard", T("Leaderboard", "لوحة الصدارة"), Trophy)}</nav>;
  if (surface === "portal") return <div className="portal"><header><div className="brand"><span className="brand-logo" /><span>Khaliduo</span></div>{tabs}{leads && <Button className="portal-manage" icon={<LayoutGrid size={16} />} onClick={() => manage(true)}>{t("Manage houses", "إدارة الدور")}</Button>}<Face id={viewer} /></header>{children}</div>;
  return (
    <div className="desk"><div className="window">
      <header className="titlebar"><div className="brand"><span className="brand-logo" /></div>
        <div className="desk-nav"><span><Clock size={16} />{t("Tracker", "التتبع")}</span><span className="is-active"><Gavel size={16} />{t("Tasks", "المهام")}</span><span><UserRound size={16} />{t("Profile", "الملف")}</span></div>
        <WorkingOn /><span className="window-dots" aria-hidden="true"><i>–</i><i>□</i><i>×</i></span></header>
      {tabs}<div className="window-body">{children}</div>
    </div></div>
  );
}

/** Tracking never needs a task: "No task selected" is a normal, complete state (spec 10). */
function WorkingOn() {
  const { t, l } = useText();
  const { tasks, viewer, moveTask } = useStore();
  const [value, setValue] = useState("");
  const held = tasks.filter((task) => task.owner === viewer && (task.stage === "taken" || task.stage === "progress"));
  const pick = (id: string) => { setValue(id); if (held.find((task) => task.id === id)?.stage === "taken") moveTask(id, "progress"); };
  return (
    <label className="working"><i aria-hidden="true" /><span className="num">3:42</span>
      <select aria-label={t("Working on this now", "أعمل عليها الآن")} value={value} onChange={(e) => pick(e.target.value)}>
        <option value="">{t("No task selected", "بدون مهمة")}</option>{held.map((task) => <option key={task.id} value={task.id}>{l(task.title)}</option>)}
      </select></label>
  );
}

function Root() {
  const [lang, setLang] = useState<Lang>(new URLSearchParams(location.hash.slice(1)).get("lang") === "ar" ? "ar" : "en");
  return <LangContext.Provider value={lang}><StoreProvider><App lang={lang} setLang={setLang} /></StoreProvider></LangContext.Provider>;
}
createRoot(document.getElementById("root")!).render(<Root />);
