import { useState } from "react";
import { START, TEAMS, TEAM_IDS, TASKS, type TeamId } from "./data";
import { useText } from "./i18n";
import { Badge, Button, Countdown, Crest, Empty, Envelopes, Face, Field, MetricBars, PointsRange, Skeleton, TeamNames, useHouseFill } from "./kit";
import { LotCard } from "./auction";
import { Art, Medal, type ArtName } from "./art";
import { Delta, Tile, Bar } from "./hero";
import { Coins, Gavel } from "lucide-react";
import { useStore } from "./store";

const ARTS: ArtName[] = ["gavel", "scroll", "envelope", "lens", "laurel", "anvil", "flag", "coins", "banners", "keys", "ticket", "torn"];

export function Components() {
  const { t, l } = useText();
  const houseFill = useHouseFill();
  const { notify, go } = useStore();
  const [teams, setTeams] = useState<TeamId[]>(["ai", "design"]);
  const [state, setState] = useState<"error" | "loading">("error");
  const load = () => { setState("loading"); setTimeout(() => setState("error"), 2200); };
  return (
    <div className="page sheet-page">
      <Bar icon={<Gavel size={24} />} title={t("Shared components", "المكونات المشتركة")} fact={t("One set for the dashboard, the portal and the desktop app.", "مجموعة واحدة للوحة التحكم والبوابة وتطبيق الكمبيوتر.")} />
      <section><h2>{t("Drawings", "الرسومات")}</h2><div className="samples art-samples">{ARTS.map((name) => <Art key={name} name={name} size={132} />)}</div></section>
      <section><h2>{t("Medals and tiles", "الميداليات والبطاقات")}</h2><div className="samples"><Medal place={1} /><Medal place={2} /><Medal place={3} /><Tile icon={<Coins size={20} />} label={t("Points posted", "نقاط مضافة")} value={318}><Delta by={24} than={t("from Nov", "عن نوفمبر")} /></Tile></div></section>
      <section className="crest-lab">
        <div className="crest-stage" style={{ background: houseFill(teams, "105deg") }}><Crest teams={teams} size={150} rim="#fff" label={t("House crest", "شعار الدار")} /></div>
        <div><h2>{t("A crest is made from its teams", "يتكوّن الشعار من الفرق")}</h2><p>{t("Tick the teams in a house. Nobody has to draw or upload anything.", "حدّد فرق الدار. لا حاجة إلى رسم شعار أو رفع صورة.")}</p>
          <div className="row">{TEAM_IDS.map((team) => <label key={team} className="check"><input type="checkbox" checked={teams.includes(team)} onChange={() => setTeams(TEAM_IDS.filter((id) => (id === team ? !teams.includes(id) : teams.includes(id))))} /><Crest teams={[team]} size={20} rim="transparent" />{l(TEAMS[team].name)}</label>)}</div>
          <p className="hint">{teams.length === 0 || teams.length > 4 ? t("Five teams or more carry the company arms.", "خمسة فرق أو أكثر تحمل شعار الشركة.") : <TeamNames teams={teams} />}</p></div>
      </section>
      <section><h2>{t("Countdowns", "العد التنازلي")}</h2><div className="samples"><Countdown to={START + 2.4 * 86_400_000} /><Countdown to={START + 4.2 * 3_600_000} /><Countdown to={START + 26 * 60_000} /><Countdown to={START - 1} /></div></section>
      <section><h2>{t("Sealed bids and points", "العروض المغلقة والنقاط")}</h2><div className="samples"><Envelopes count={0} /><Envelopes count={2} /><Envelopes count={4} mine /><PointsRange min={40} max={90} /></div></section>
      <section><h2>{t("Badges and people", "الشارات والأشخاص")}</h2><div className="samples"><Badge tone="good">{t("Accepted", "مقبول")}</Badge><Badge tone="warn">{t("Ticket open", "تذكرة مفتوحة")}</Badge><Badge tone="bad">{t("Blocked", "متوقفة")}</Badge><Badge tone="info">{t("Lowest", "الأقل")}</Badge><Badge>{t("On average", "عند المتوسط")}</Badge><Face id="nour" /><Face id="tarek" /><Face id="hana" /></div></section>
      <section><h2>{t("Buttons and fields", "الأزرار والحقول")}</h2><div className="samples"><Button kind="solid">{t("Award the task", "أرسِ المهمة")}</Button><Button>{t("Open a ticket", "افتح تذكرة")}</Button><Button kind="quiet">{t("Keep editing", "متابعة التعديل")}</Button><Button kind="danger">{t("Withdraw my bid", "اسحب عرضي")}</Button><Button kind="solid" disabled>{t("Not available", "غير متاح")}</Button></div>
        <div className="pair"><Field label={t("Reason", "السبب")} hint={t("Kept with the award.", "يُحفظ مع الترسية.")}>{(id) => <input id={id} className="input" />}</Field><Field label={t("Points", "النقاط")} error={t("Enter a whole number from 40 to 90.", "أدخل رقمًا صحيحًا من 40 إلى 90.")}>{(id) => <input id={id} className="input num" aria-invalid defaultValue="12" />}</Field></div></section>
      <section><h2>{t("Metrics", "المقاييس")}</h2><MetricBars metrics={TASKS[0]!.metrics!} /></section>
      <section><h2>{t("Notifications", "الإشعارات")}</h2><div className="row">
        <Button onClick={() => notify(t("New auction in Design", "مزاد جديد في دار التصميم"), t("Poster series for the open day, 30 to 75 points.", "سلسلة ملصقات لليوم المفتوح، من 30 إلى 75 نقطة."), ["design"], () => go("bid", { task: "t12" }))}>{t("New auction", "مزاد جديد")}</Button>
        <Button onClick={() => notify(t("You won the auction", "فزت بالمزاد"), t("Course page header and hero is yours for 62 points.", "أُسندت إليك مهمة رأس صفحة الدورة مقابل 62 نقطة."), ["ai", "design"], () => go("board", { house: "studio" }))}>{t("Result", "النتيجة")}</Button>
        <Button onClick={() => notify(t("Work is waiting for you", "عمل بانتظارك"), t("Voice-over cleanup tool was submitted.", "سُلّمت أداة تنقية التعليق الصوتي."), ["ai", "design"], () => go("review"))}>{t("Review needed", "مراجعة مطلوبة")}</Button></div>
        <p className="hint">{t("Opening one goes straight to its screen.", "يفتح الإشعار شاشته مباشرة.")}</p></section>
      <section><h2>{t("Empty, loading and error", "الفراغ والتحميل والخطأ")}</h2><div className="lots">
        <Empty art="gavel" title={t("No open auctions here", "لا توجد مزادات مفتوحة هنا")}>{t("You will get a notification when this house publishes a task.", "سيصلك إشعار عندما تنشر هذه الدار مهمة.")}</Empty>
        <div className="lot lot-skeleton" aria-busy="true" aria-label={t("Loading", "جارٍ التحميل")}><Skeleton style={{ width: "30%" }} /><Skeleton style={{ width: "80%", height: 22 }} /><Skeleton style={{ width: "45%" }} /><Skeleton style={{ width: "100%", height: 40 }} /></div>
        {state === "loading" ? <div className="lot lot-skeleton" aria-busy="true"><Skeleton style={{ width: "50%" }} /><Skeleton style={{ width: "90%" }} /><Skeleton style={{ width: "40%" }} /></div>
          : <Empty art="torn" title={t("The auctions did not load", "تعذّر تحميل المزادات")} action={<Button onClick={load}>{t("Try again", "حاول مرة أخرى")}</Button>}>{t("Check your connection. Your sealed bids are safe.", "تحقق من اتصالك. عروضك المغلقة محفوظة.")}</Empty>}
      </div></section>
      <section><h2>{t("Auction card", "بطاقة المزاد")}</h2><div className="lots"><LotCard task={TASKS[0]!} /></div></section>
    </div>
  );
}
