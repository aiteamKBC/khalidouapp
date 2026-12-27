import { useState } from "react";
import { CalendarDays, ChevronLeft, FileText, Link2, Paperclip, TriangleAlert, X, Gavel } from "lucide-react";
import { CLOSED_LOT, HOUSES, START, at, house, person, type HouseId, type Task } from "./data";
import { useText } from "./i18n";
import { Badge, Button, Choice, Countdown, Crest, Empty, Envelope, Envelopes, Face, Field, MetricBars, PointsRange, TimeLine, useHouseFill } from "./kit";
import { Count, Bar } from "./hero";
import { BulkBid, KindLine, PartsBid, useUnits } from "./kinds";
import { MyVersions, VersionMark } from "./routines";
import { BannedBadge, Standing, useBanned } from "./strikes";
import { useStore } from "./store";

/* ---------- auction card: a small banner with its own clock ---------- */
export function LotCard({ task, preview }: { task: Task; preview?: boolean }) {
  const { t, l, date } = useText();
  const houseFill = useHouseFill();
  const { go, bids, withdrawn } = useStore();
  const home = house(task.house);
  const mine = Boolean(bids[task.id]);
  return (
    <article className="lot">
      <div className="lot-cloth cloth" style={{ background: houseFill(home.teams, "105deg") }}><Crest teams={home.teams} size={46} rim="#fff" /><span>{l(home.name)}</span></div>
      <Countdown to={START + (task.closes ?? 0)} plate />
      <h3 dir="auto">{l(task.title)}</h3>
      <VersionMark task={task} /><KindLine task={task} />
      <PointsRange min={task.min} max={task.max} each={Boolean(task.units)} />
      <Envelopes count={task.bidders} mine={mine} />
      <p className="lot-due"><CalendarDays size={15} />{t("Due ", "التسليم ")}{date(at(task.deadline))}{task.negotiable && t(", negotiable", "، قابل للتفاوض")}</p>
      {!preview && (withdrawn.includes(task.id)
        ? <Badge>{t("You withdrew", "سحبت عرضك")}</Badge>
        : <Button kind={mine ? "plain" : "solid"} className="btn-wide" onClick={() => go("bid", { task: task.id })}>{mine ? t("View your bid", "اعرض عرضك") : t("Prepare a bid", "جهّز عرضك")}</Button>)}
      <TimeLine from={START + (task.opened ?? 0)} to={START + (task.closes ?? 0)} fill={houseFill(home.teams, "to right")} />
    </article>
  );
}

export function Auctions() {
  const { t, l } = useText();
  const { tasks, bids } = useStore();
  const [filter, setFilter] = useState<HouseId | "all">("all");
  const mine = HOUSES.filter((h) => h.teams.includes("design"));
  const open = tasks.filter((task) => task.stage === "available" && mine.some((h) => h.id === task.house)).sort((a, b) => (a.closes ?? 0) - (b.closes ?? 0));
  const lots = open.filter((task) => filter === "all" || task.house === filter);
  return (
    <div className="page">
      <Bar icon={<Gavel size={24} />} title={t("Open auctions", "المزادات المفتوحة")} fact={t(`${open.length} open for you, ${open.filter((task) => (task.closes ?? 0) < 6 * 3_600_000).length} closing within 6 hours, ${Object.keys(bids).length} sealed`, `${open.length} مفتوحة لك، ${open.filter((task) => (task.closes ?? 0) < 6 * 3_600_000).length} تُغلق خلال 6 ساعات، ${Object.keys(bids).length} مغلقة`)}>
        <Choice label={t("House", "الدار")} value={filter} onChange={setFilter}
          options={[{ value: "all" as const, label: t("All my houses", "كل دوري") }, ...mine.map((h) => ({ value: h.id, label: <><Crest teams={h.teams} size={16} rim="transparent" />{l(h.name)}</> }))]} />
      </Bar>
      <Standing compact />
      {lots.length ? <div className="lots">{lots.map((task) => <LotCard key={task.id} task={task} />)}</div>
        : <Empty art="gavel" title={t("No open auctions here", "لا توجد مزادات مفتوحة هنا")} action={<Button onClick={() => setFilter("all")}>{t("Show all my houses", "اعرض كل دوري")}</Button>}>{t("You will get a notification when this house publishes a task.", "سيصلك إشعار عندما تنشر هذه الدار مهمة.")}</Empty>}
    </div>
  );
}

/* ---------- bid slip ---------- */
export function BidScreen() {
  const { tasks, taskId } = useStore();
  const task = tasks.find((one) => one.id === taskId);
  return task?.stage === "available" && task.units ? <BulkBid key={task.id} task={task} /> : task?.stage === "available" && task.parts ? <PartsBid key={task.id} task={task} /> : <OneBid />;
}
function OneBid() {
  const { t, l, date } = useText();
  const { tasks, taskId, bids, withdrawn, go } = useStore();
  const task = tasks.find((one) => one.id === taskId && one.closes !== undefined) ?? tasks.find((one) => one.id === "t1")!;
  const home = house(task.house);
  const bid = bids[task.id];
  const { viewer } = useStore();
  const banned = useBanned()(viewer);
  return (
    <div className="page">
      <Bar crest={home.teams} title={l(task.title)} fact={<Countdown to={START + (task.closes ?? 0)} />}
        back={<Button kind="quiet" className="back" icon={<ChevronLeft size={17} />} onClick={() => go("auctions")}><span>{t("Open auctions", "المزادات المفتوحة")}</span></Button>}>
        <Envelopes count={task.bidders} mine={Boolean(bid)} onRostrum />
      </Bar>
      <div className="bid-layout">
        <div className="bid-brief raised">
          <p className="lead" dir="auto">{l(task.detail)}</p>
          <dl className="facts">
            <div><dt>{t("Points range", "نطاق النقاط")}</dt><dd><PointsRange min={task.min} max={task.max} /></dd></div>
            <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{date(at(task.deadline))}<small>{task.negotiable ? t("You may propose another date", "يمكنك اقتراح موعد آخر") : t("Fixed", "ثابت")}</small></dd></div>
          </dl>
          {task.metrics && <><h3>{t("How the manager describes it", "وصف المدير للمهمة")}</h3><MetricBars metrics={task.metrics} /></>}
          <MyVersions task={task} />
          <p className="hint">{t("You see how many people are bidding, never who they are or what they offered. They see the same about you.", "ترى عدد المتقدمين فقط، ولا ترى أسماءهم أو عروضهم. وهم لا يرون عنك أكثر من ذلك.")}</p>
        </div>
        {bid ? <Sealed task={task} /> : banned ? <Standing /> : withdrawn.includes(task.id) ? (
          <div className="slip"><h2>{t("You withdrew from this auction", "انسحبت من هذا المزاد")}</h2><p>{t("A withdrawn bid cannot be replaced. You can still bid on other tasks.", "لا يمكن استبدال عرض بعد سحبه. ما زال بإمكانك التقديم على مهام أخرى.")}</p><Button kind="solid" onClick={() => go("auctions")}>{t("See other auctions", "مزادات أخرى")}</Button></div>
        ) : <Slip key={task.id} task={task} />}
      </div>
    </div>
  );
}

export function Attach({ files, setFiles }: { files: string[]; setFiles: (files: string[]) => void }) {
  const { t } = useText();
  const [fileNote, setFileNote] = useState("");
  const addFiles = (picked: File[]) => {
    const big = picked.filter((one) => one.size > 20 * 1024 * 1024);
    const room = [...files, ...picked.filter((one) => !big.includes(one)).map((one) => one.name)];
    setFileNote(big.length ? t(`${big[0]!.name} is over 20 MB and was not added.`, `حجم ${big[0]!.name} يتجاوز 20 ميجابايت ولم يُضف.`) : room.length > 5 ? t("A bid holds 5 files. The extra ones were not added.", "يتسع العرض لخمسة ملفات. لم تُضف الملفات الزائدة.") : "");
    setFiles(room.slice(0, 5));
  };
  return (
    <div className="files"><label className="btn btn-plain file"><Paperclip size={16} />{t("Attach files", "أرفق ملفات")}<input type="file" multiple onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>
        <span className={fileNote ? "field-error" : "hint"} role={fileNote ? "alert" : undefined}>{fileNote || t("Up to 5 files, 20 MB each.", "حتى 5 ملفات، 20 ميجابايت لكل ملف.")}</span>
        {files.length > 0 && <ul>{files.map((name, i) => <li key={`${name}-${i}`}><FileText size={15} /><bdi>{name}</bdi><button type="button" className="icon" aria-label={t(`Remove ${name}`, `أزل ${name}`)} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={15} /></button></li>)}</ul>}</div>
  );
}

function Slip({ task }: { task: Task }) {
  const { t, date } = useText();
  const { sealBid } = useStore();
  const base = Math.round(task.deadline / 86_400_000);
  const [points, setPoints] = useState(Math.round((task.min + task.max) / 2));
  const [days, setDays] = useState(base);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const bad = points < task.min || points > task.max || !Number.isInteger(points);
  const set = (value: number) => { setPoints(value); setAsking(false); };
  return (
    <form className="slip" noValidate onSubmit={(event) => { event.preventDefault(); if (!bad) setAsking(true); }}>
      <h2>{t("Your bid", "عرضك")}</h2>
      <div className="bid-points">
        <label htmlFor="bid-points">{t("I will do it for", "سأنفذها مقابل")}</label>
        <div className="stepper">
          <button type="button" aria-label={t("One point less", "نقطة أقل")} disabled={points <= task.min} onClick={() => set(points - 1)}>−</button>
          <input id="bid-points" className="num" inputMode="numeric" value={points} aria-invalid={bad} aria-describedby="bid-points-note"
            onChange={(e) => set(Number(e.target.value.replace(/\D/g, "")))} />
          <button type="button" aria-label={t("One point more", "نقطة أكثر")} disabled={points >= task.max} onClick={() => set(points + 1)}>+</button>
        </div>
        <input type="range" aria-label={t("Points", "النقاط")} min={task.min} max={task.max} value={Math.min(task.max, Math.max(task.min, points))} onChange={(e) => set(Number(e.target.value))} />
        <p id="bid-points-note" className={bad ? "field-error" : "range-ends"} role={bad ? "alert" : undefined}>
          {bad ? t(`Enter a whole number from ${task.min} to ${task.max}.`, `أدخل رقمًا صحيحًا من ${task.min} إلى ${task.max}.`) : <><span>{t(`Lowest ${task.min}`, `الأدنى ${task.min}`)}</span><span>{t(`Highest ${task.max}`, `الأقصى ${task.max}`)}</span></>}
        </p>
      </div>
      {task.negotiable && (
        <Field label={t("I will deliver by", "سأسلّم في")} hint={days === base ? t("The manager's date.", "الموعد الذي حدده المدير.") : t("Explain the new date in your proposal.", "اشرح سبب الموعد الجديد في عرضك.")}>
          {(id, note) => <div className="stepper stepper-small" id={id} role="group" aria-describedby={note} aria-label={t("Delivery date", "موعد التسليم")}>
            <button type="button" aria-label={t("One day earlier", "أبكر بيوم")} disabled={days <= 1} onClick={() => setDays(days - 1)}>−</button>
            <output>{date(at(days * 86_400_000))}</output>
            <button type="button" aria-label={t("One day later", "أبعد بيوم")} onClick={() => setDays(days + 1)}>+</button></div>}
        </Field>
      )}
      <Field label={t("Why you", "لماذا أنت")} hint={t("The manager reads this next to your points.", "يقرأ المدير هذا النص بجانب نقاطك.")}>
        {(id, note) => <textarea id={id} aria-describedby={note} className="input" rows={4} dir="auto" value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <Field label={t("Link to similar work", "رابط لعمل مشابه")}>{(id) => <input id={id} className="input" dir="ltr" type="url" value={link} onChange={(e) => setLink(e.target.value)} />}</Field>
      <Attach files={files} setFiles={setFiles} />
      {asking ? (
        <div className="confirm" role="alert">
          <p>{t("A sealed bid is final. You can withdraw it, but you cannot change it or bid again.", "العرض المغلق نهائي. يمكنك سحبه، لكن لا يمكنك تعديله أو التقديم مرة أخرى.")}</p>
          <div className="row"><Button kind="solid" autoFocus onClick={() => sealBid(task.id, { points, days: task.negotiable ? days : null, text, link, files })}>{t(`Seal my bid of ${points}`, `أغلق عرضي بقيمة ${points}`)}</Button>
            <Button kind="quiet" onClick={() => setAsking(false)}>{t("Keep editing", "متابعة التعديل")}</Button></div>
        </div>
      ) : <Button kind="solid" type="submit" className="btn-wide">{t("Review and seal", "راجع وأغلق العرض")}</Button>}
    </form>
  );
}

export function Sealed({ task }: { task: Task }) {
  const { t, l, points, date, dateTime } = useText();
  const { bids, withdraw } = useStore();
  const [asking, setAsking] = useState(false);
  const bid = bids[task.id]!;
  const say = useUnits();
  return (
    <div className="slip slip-sealed">
      <div className="seal-scene" aria-hidden="true">
        <span className="seal-paper"><span className="num">{bid.points}</span></span>
        <Envelope mine className="seal-envelope" />
      </div>
      <h2>{t("Your bid is sealed", "أُغلق عرضك")}</h2>
      <p>{t("Only the house managers and admins can open it. You will be told the result either way.", "لا يفتحه إلا مديرو الدار ومسؤولو الشركة. ستصلك النتيجة في كل الأحوال.")}</p>
      <dl className="facts">
        <div><dt>{t("You asked for", "طلبت")}</dt><dd>{points(bid.points)}</dd></div>
        {bid.units && <div><dt>{t("For", "مقابل")}</dt><dd>{say(bid.units, task.unit!)}<small>{t(`${bid.price!.toFixed(2)} each`, `${bid.price!.toFixed(2)} للوحدة`)}</small></dd></div>}
        {task.parts && <div><dt>{t("For", "مقابل")}</dt><dd>{bid.picks ? task.parts.filter((one) => one.id in bid.picks!).map((one) => <span key={one.id}>{l(one.title)}, {bid.picks![one.id]}</span>) : t("The whole task", "المهمة كاملة")}</dd></div>}
        <div><dt>{t("You deliver by", "ستسلّم في")}</dt><dd>{date(at(bid.days === null ? task.deadline : bid.days * 86_400_000))}</dd></div>
        <div><dt>{t("Auction closes", "يُغلق المزاد")}</dt><dd>{dateTime(at(task.closes ?? 0))}</dd></div>
      </dl>
      {bid.text && <blockquote dir="auto">{bid.text}</blockquote>}
      {asking ? (
        <div className="confirm" role="alert"><p>{t("Withdraw this bid? You will not be able to bid on this task again.", "هل تريد سحب العرض؟ لن يمكنك التقديم على هذه المهمة مرة أخرى.")}</p>
          <div className="row"><Button kind="danger" onClick={() => withdraw(task.id)}>{t("Withdraw my bid", "اسحب عرضي")}</Button><Button kind="quiet" onClick={() => setAsking(false)}>{t("Keep my bid", "أبقِ عرضي")}</Button></div></div>
      ) : <Button kind="quiet" onClick={() => setAsking(true)}>{t("Withdraw", "سحب العرض")}</Button>}
    </div>
  );
}

/* ---------- manager compares opened bids ---------- */
export function Compare() {
  const { t, l, date, points } = useText();
  const { award, setAward, notify, saved, go } = useStore();
  const limit = (saved.studio?.["work.max_open_tasks"] ?? saved.company?.["work.max_open_tasks"] ?? null) as number | null;
  const blocks = (saved.studio?.["work.limit_action"] ?? saved.company?.["work.limit_action"] ?? "warn") === "block";
  const full = (open: number) => limit !== null && open >= limit;
  const banned = useBanned();
  const [chosen, setChosen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const lot = CLOSED_LOT;
  const home = house(lot.house);
  const bids = [...lot.bids].sort((a, b) => a.points - b.points);
  const low = bids[0]!.points;
  const pick = bids.find((bid) => bid.who === chosen);
  const notLowest = Boolean(pick && pick.points > low);
  const overLimit = Boolean(pick && full(pick.open));
  const needsReason = notLowest || overLimit;
  const place = (value: number) => `${((value - lot.min) / (lot.max - lot.min)) * 100}%`;
  const confirm = () => {
    setTried(true);
    if (!pick || (needsReason && !reason.trim())) return;
    setAward({ who: pick.who, reason });
    notify(t("Awarded", "تمت الترسية"), t(`${person(pick.who).name.en} won. All bidders have been told.`, `فاز ${person(pick.who).name.ar} بالمهمة، وأُبلغ جميع المتقدمين.`), home.teams);
  };
  return (
    <div className="page">
      <Bar crest={home.teams} title={l(lot.title)} back={<Button kind="quiet" className="back" icon={<ChevronLeft size={17} />} onClick={() => go("board")}><span>{t("Board", "اللوحة")}</span></Button>} fact={award ? t(`Awarded to ${person(award.who).name.en}`, `رست على ${person(award.who).name.ar}`) : t("Closed, 3 bids", "أُغلق، 3 عروض")} />
        <div className="axis is-strip" role="img" aria-label={t(`Bids from ${low} to ${bids.at(-1)!.points}, inside the range ${lot.min} to ${lot.max}`, `العروض من ${low} إلى ${bids.at(-1)!.points} ضمن النطاق ${lot.min} إلى ${lot.max}`)}>
          <span className="axis-end num">{lot.min}</span>
          <div className="axis-line">{bids.map((bid) => (
            <span key={bid.who} className={`axis-mark${chosen === bid.who || award?.who === bid.who ? " is-chosen" : ""}`} style={{ insetInlineStart: place(bid.points) }}><Face id={bid.who} size={40} /><b className="num">{bid.points}</b></span>))}</div>
          <span className="axis-end num">{lot.max}</span>
        </div>

      <div className="bids">
        {bids.map((bid) => {
          const shift = bid.deadline === undefined ? 0 : Math.round((bid.deadline - lot.deadline) / 86_400_000);
          const won = award?.who === bid.who;
          return (
            <article key={bid.who} className={`bid${chosen === bid.who || won ? " is-chosen" : ""}${award && !won ? " is-lost" : ""}`}>
              <header><Face id={bid.who} size={58} /><h2>{l(person(bid.who).name)}</h2><small>{l({ en: `${bid.done} tasks done`, ar: `أنجز ${bid.done} مهمة` })}</small>{bid.points === low && <Badge tone="info">{t("Lowest", "الأقل")}</Badge>}</header>
              <p className="bid-price"><Count value={bid.points} /><small>{t("points", "نقطة")}</small></p>
              <p className="bid-date">{date(at(bid.deadline ?? lot.deadline))}
                <span className={shift > 0 ? "ink-warn" : shift < 0 ? "ink-good" : ""}>{shift === 0 ? t("Your date", "الموعد الذي حددته") : shift < 0 ? t(`${-shift} days earlier`, `أبكر بـ ${-shift} أيام`) : t(`${shift} days later`, `متأخر ${shift} أيام`)}</span></p>
              <p className="bid-text">{l(bid.proposal)}</p>
              <ul className="bid-links">
                {bid.link && <li><Link2 size={15} /><bdi>{bid.link}</bdi></li>}
                {bid.file && <li><FileText size={15} /><bdi>{bid.file}</bdi></li>}
                {!bid.link && !bid.file && <li>{t("No link or file", "لا يوجد رابط أو ملف")}</li>}
              </ul>
              <dl className="bid-record"><div><dt>{t("Open tasks", "مهام مفتوحة")}</dt><dd className={full(bid.open) ? "ink-warn" : ""}><span className="num">{bid.open}</span>{full(bid.open) && t(`House limit is ${limit}`, `حد الدار ${limit}`)}</dd></div><div><dt>{t("On time", "في الموعد")}</dt><dd><span className="num">{bid.onTime}%</span></dd></div></dl>
              {!award && full(bid.open) && <p className="limit-note"><TriangleAlert size={16} />{blocks ? t("Cannot be chosen until one of these tasks is finished.", "لا يمكن اختياره حتى تكتمل إحدى هذه المهام.") : t("Already at the house limit. You can still choose this bid with a written reason.", "بلغ حد الدار بالفعل. ما زال بإمكانك اختيار هذا العرض مع كتابة السبب.")}</p>}
              {banned(bid.who) && <p className="limit-note is-banned"><BannedBadge who={bid.who} />{t("This bid is set aside. It counts again if an admin lifts the ban before you choose.", "وُضع هذا العرض جانبًا، ويعود إن رفع مسؤول الحظر قبل اختيارك.")}</p>}
              {!award && !banned(bid.who) && !(blocks && full(bid.open)) && <Button kind={chosen === bid.who ? "solid" : "plain"} aria-pressed={chosen === bid.who} onClick={() => { setChosen(bid.who); setTried(false); }}>{chosen === bid.who ? t("Chosen", "تم الاختيار") : t("Choose this bid", "اختر هذا العرض")}</Button>}
              {won && <Badge tone="good">{t("Won", "فائز")}</Badge>}
            </article>
          );
        })}
      </div>

      {pick && !award && (
        <div className="award-bar">
          <div><strong>{t(`Award to ${person(pick.who).name.en} for ${points(pick.points)}`, `الترسية على ${person(pick.who).name.ar} مقابل ${points(pick.points)}`)}</strong>
            {!needsReason && <p>{t("This is the lowest bid, so no reason is needed.", "هذا أقل عرض، فلا حاجة إلى ذكر السبب.")}</p>}</div>
          {needsReason && <Field label={overLimit
            ? notLowest ? t(`Why ${person(pick.who).name.en}, who is at the limit of ${limit} tasks and is not the lowest?`, `لماذا اخترت ${person(pick.who).name.ar} مع بلوغ حد ${limit} مهام وعدم كون العرض الأقل؟`) : t(`Why ${person(pick.who).name.en}, who is at the limit of ${limit} tasks?`, `لماذا اخترت ${person(pick.who).name.ar} مع بلوغ حد ${limit} مهام؟`)
            : t(`Why not the lowest bid of ${low}?`, `لماذا لم تختر أقل عرض (${low})؟`)} error={tried && !reason.trim() ? t("Write a reason before you award this bid.", "اكتب السبب قبل ترسية هذا العرض.") : undefined} hint={t("Kept with the award. Bidders do not see it.", "يُحفظ مع قرار الترسية ولا يراه المتقدمون.")}>
            {(id, note) => <input id={id} aria-describedby={note} className="input" dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>}
          <Button kind="solid" onClick={confirm}>{t("Award the task", "أرسِ المهمة")}</Button>
        </div>
      )}
      {award && <div className="award-bar"><div><strong>{t("The winner and the other bidders have been told.", "أُبلغ الفائز وبقية المتقدمين.")}</strong>{award.reason && <p dir="auto">{award.reason}</p>}</div><Button onClick={() => { setAward(null); setChosen(null); setReason(""); }}>{t("Reset this example", "أعد المثال")}</Button></div>}
    </div>
  );
}
