import { useMemo, useState } from "react";
import { CalendarCheck2, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheckBig, Coins, Download, Equal, Hourglass, Minus, TrendingDown, TrendingUp, Trophy, Users, type LucideIcon } from "lucide-react";
import { Confetti, Crown, Medal, Wreath } from "./art";
import { Count, Delta, Hero, Tile, Bar } from "./hero";
import { HOUSES, LEDGER, ROWS, TEAMS, at, house, monthBack, monthly, person, sum, type HouseId, type Row } from "./data";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Crest, Face, Who, useHouseFill, useWidth, type Tone } from "./kit";
import { Standing } from "./strikes";
import { useStore } from "./store";

const LAST = 5;
function scoreOf(row: Row, month: number | "all", home: HouseId | "all") {
  const base = month === "all" ? sum(row.months) : row.months[month]!;
  return home === "all" ? base : Math.round(base * (row.houses[home] ?? 0));
}

/* ---------- balance ---------- */
export function Balance() {
  const { t, l, points, date, month } = useText();
  const houseFill = useHouseFill();
  const me = ROWS.find((row) => row.who === "nour")!;
  const total = sum(me.months);
  const parts = (Object.entries(me.houses) as [HouseId, number][]).map(([id, share]) => ({ id, value: Math.round(total * share) }));
  parts[parts.length - 1]!.value += total - sum(parts.map((part) => part.value));
  return (
    <div className="page">
      <Bar icon={<Coins size={24} />} title={t("My points", "نقاطي")} fact={t("Recognition only. Points never change attendance, hours or pay.", "تقدير فقط. لا تؤثر النقاط في الحضور أو الساعات أو الراتب.")} />
      <p className="balance"><Count value={total} /><span>{t("points in your balance", "نقطة في رصيدك")}</span></p>
      <Standing />
      <div className="tiles">
        <Tile icon={<CalendarDays size={20} />} label={month(monthBack(0))} value={me.months[LAST]!}><Delta by={me.months[LAST]! - me.months[LAST - 1]!} than={t(`from ${month(monthBack(1), "short")}`, `عن ${month(monthBack(1), "short")}`)} /></Tile>
        <Tile icon={<Hourglass size={20} />} label={t("Pending acceptance", "بانتظار القبول")} value={62}><span className="delta"><small>{t("Course page header and hero", "رأس صفحة الدورة والواجهة الرئيسية")}</small></span></Tile>
        <Tile icon={<Trophy size={20} />} label={t("Best month", "أفضل شهر")} value={Math.max(...me.months)}><span className="delta"><small>{month(monthBack(LAST - me.months.indexOf(Math.max(...me.months))))}</small></span></Tile>
      </div>
      <section className="raised centred">
        <h2>{t("By house", "حسب الدار")}</h2>
        <div className="segments" role="img" aria-label={parts.map((part) => `${l(house(part.id).name)} ${part.value}`).join(t(", ", "، "))}>
          {parts.map((part) => <span key={part.id} style={{ flexGrow: part.value, background: houseFill(house(part.id).teams, "105deg") }} title={`${l(house(part.id).name)}: ${part.value}`} />)}
        </div>
        <ul className="segment-key">{parts.map((part) => <li key={part.id}><Crest teams={house(part.id).teams} size={30} rim="transparent" /><span>{l(house(part.id).name)}<strong>{points(part.value)}</strong></span></li>)}</ul>
      </section>
      <section className="raised">
        <h2 className="mid">{t("Posted recently", "أُضيفت مؤخرًا")}</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Recent points", "آخر النقاط")}><table className="table">
          <thead><tr><th>{t("Task", "المهمة")}</th><th>{t("House", "الدار")}</th><th>{t("Accepted", "تاريخ القبول")}</th><th className="n">{t("My share", "حصتي")}</th><th className="n">{t("Bonus", "المكافأة")}</th><th className="n">{t("Points", "النقاط")}</th></tr></thead>
          <tbody>{LEDGER.map((entry) => <tr key={entry.title.en}><th scope="row">{l(entry.title)}</th><td><span className="inline"><Crest teams={house(entry.house).teams} size={18} rim="transparent" />{l(house(entry.house).name)}</span></td><td>{date(at(-entry.daysAgo * 86_400_000))}</td><td className="n num">{entry.share}%</td><td className="n num"><bdi dir="ltr">{entry.bonus ? `+${entry.bonus}` : "0"}</bdi></td><td className="n num"><strong>{entry.points}</strong></td></tr>)}</tbody>
        </table></div>
      </section>
    </div>
  );
}

/* ---------- period and house filters, shared by the two pages below ---------- */
function Filters({ month, setMonth, home, setHome, allTime }: {
  month: number | "all"; setMonth: (m: number | "all") => void; home: HouseId | "all"; setHome: (h: HouseId | "all") => void; allTime?: boolean;
}) {
  const { t, l, month: name, rtl } = useText();
  const Back = rtl ? ChevronRight : ChevronLeft;
  const Next = rtl ? ChevronLeft : ChevronRight;
  return (
    <div className="filters">
      <div className="month">
        <button type="button" aria-label={t("Previous month", "الشهر السابق")} disabled={month === "all" || month === 0} onClick={() => month !== "all" && setMonth(month - 1)}><Back size={18} /></button>
        <strong>{month === "all" ? t("All time", "كل الأوقات") : name(monthBack(LAST - month))}</strong>
        <button type="button" aria-label={t("Next month", "الشهر التالي")} disabled={month === "all" || month === LAST} onClick={() => month !== "all" && setMonth(month + 1)}><Next size={18} /></button>
      </div>
      {allTime && <Choice label={t("Period", "الفترة")} value={month === "all" ? "all" : "month"} onChange={(v) => setMonth(v === "all" ? "all" : LAST)} options={[{ value: "month", label: t("By month", "حسب الشهر") }, { value: "all", label: t("All time", "كل الأوقات") }]} />}
      <Choice label={t("House", "الدار")} value={home} onChange={setHome}
        options={[{ value: "all" as const, label: t("Company", "الشركة") }, ...HOUSES.map((h) => ({ value: h.id, label: <><Crest teams={h.teams} size={16} rim="transparent" />{l(h.name)}</> }))]} />
    </div>
  );
}

/* ---------- leaderboard ---------- */
export function Leaderboard() {
  const { t, l, month: name } = useText();
  const { viewer } = useStore();
  const [month, setMonth] = useState<number | "all">(LAST);
  const [home, setHome] = useState<HouseId | "all">("all");
  const ranked = ROWS.map((row) => ({ row, score: scoreOf(row, month, home) })).filter((one) => one.score > 0).sort((a, b) => b.score - a.score);
  const top = ranked[0]?.score ?? 1;
  const before = (who: string) => {
    if (month === "all" || month === 0) return null;
    return ROWS.map((row) => ({ who: row.who, score: scoreOf(row, month - 1, home) })).sort((a, b) => b.score - a.score).findIndex((one) => one.who === who);
  };
  const podium = [ranked[1], ranked[0], ranked[2]];
  const first = ranked[0];
  return (
    <div className="page">
      <Hero stage title={t("Leaderboard", "لوحة الصدارة")} sub={first && (month === "all" ? t(`${person(first.row.who).name.en} leads over the last six months.`, `الصدارة خلال آخر ستة أشهر: ${person(first.row.who).name.ar}.`) : t(`${person(first.row.who).name.en} leads ${name(monthBack(LAST - month))}.`, `صدارة ${name(monthBack(LAST - month))}: ${person(first.row.who).name.ar}.`))}>
        <Filters {...{ month, setMonth, home, setHome }} allTime />
        <div className="arena" key={`${month}-${home}`}>
          <Confetti />
          <ol className="podium" aria-label={t("Top three", "الثلاثة الأوائل")}>
            {podium.map((one, i) => { const place = ([2, 1, 3] as const)[i]!; return one && (
              <li key={one.row.who} className={`place-${place}`} style={{ "--h": one.score / top, "--i": [1, 2, 0][i] } as React.CSSProperties}>
                <span className="winner">{place === 1 && <><Crown /><Wreath /></>}<Face id={one.row.who} size={place === 1 ? 92 : 68} /></span>
                <strong>{l(person(one.row.who).name)}</strong>
                <div className="plinth"><Medal place={place} size={place === 1 ? 58 : 46} /><b><Count value={one.score} /></b><small>{t("points", "نقطة")}</small></div>
              </li>); })}
          </ol>
        </div>
      </Hero>
      <p className="hint mid">{t("Column height follows the points.", "ارتفاع العمود بحسب النقاط.")}</p>
      <ol className="ranking" aria-label={t("Full ranking", "الترتيب الكامل")}>
        {ranked.map(({ row, score }, i) => {
          const old = before(row.who);
          const moved = old === null || old < 0 ? 0 : old - i;
          const gain = month === "all" || month === 0 ? null : score - scoreOf(row, month - 1, home);
          return (
            <li key={row.who} data-place={i < 3 ? i + 1 : undefined} className={row.who === viewer ? "is-me" : ""}>
              <span className="rank num">{i + 1}</span>
              <span className={`moved ${moved > 0 ? "is-up" : moved < 0 ? "is-down" : ""}`} title={moved === 0 ? t("Same place", "المركز نفسه") : moved > 0 ? t(`Up ${moved}`, `صعد ${moved}`) : t(`Down ${-moved}`, `هبط ${-moved}`)}>
                {moved === 0 ? <Minus size={14} /> : moved > 0 ? <ChevronUp size={16} /> : <ChevronDown size={16} />}{moved !== 0 && <span className="num">{Math.abs(moved)}</span>}<span className="sr">{moved === 0 ? t("same place", "المركز نفسه") : moved > 0 ? t("places up", "مراكز صعودًا") : t("places down", "مراكز هبوطًا")}</span></span>
              <Who id={row.who} sub={row.who === viewer ? t("You", "أنت") : l(TEAMS[person(row.who).team].name)} />
              <Spark values={row.months.map((_, k) => scoreOf(row, k, home))} at={month === "all" ? LAST : month} />
              {gain !== null && <Delta by={gain} />}
              <strong className="rank-score"><Count value={score} /></strong>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Six months at a glance; the dot marks the month on screen. */
function Spark({ values, at: now }: { values: number[]; at: number }) {
  const { t, rtl } = useText();
  const W = 132, H = 36, max = Math.max(...values, 1), min = Math.min(...values);
  const x = (i: number) => { const v = 5 + (i / (values.length - 1)) * (W - 10); return rtl ? W - v : v; };
  const y = (v: number) => H - 5 - ((v - min) / Math.max(1, max - min)) * (H - 11);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join(" ");
  return (
    <svg className="spark" width={W} height={H} role="img" aria-label={t(`Last six months: ${values.join(", ")}`, `آخر ستة أشهر: ${values.join("، ")}`)}>
      <path d={`${line} L${x(values.length - 1)} ${H} L${x(0)} ${H}Z`} className="spark-area" /><path d={line} className="spark-line" /><circle cx={x(now)} cy={y(values[now]!)} r="4" className="spark-dot" /></svg>
  );
}

/* ---------- statistics ---------- */
type Band = "below" | "on" | "above" | "far";
type Group = "ahead" | "track" | "behind";
const BANDS: { id: Band; group: Group; name: Text; tone: Tone; from: number }[] = [
  { id: "far", group: "ahead", name: { en: "Far above average", ar: "أعلى بكثير من المتوسط" }, tone: "good", from: 1.5 },
  { id: "above", group: "ahead", name: { en: "Above average", ar: "أعلى من المتوسط" }, tone: "good", from: 1.15 },
  { id: "on", group: "track", name: { en: "On average", ar: "عند المتوسط" }, tone: "quiet", from: 0.85 },
  { id: "below", group: "behind", name: { en: "Below average", ar: "أقل من المتوسط" }, tone: "warn", from: 0 },
];
const GROUP_LOOK: Record<Group, { name: Text; rule: Text; icon: LucideIcon }> = {
  ahead: { name: { en: "Ahead", ar: "متقدمون" }, rule: { en: "115% of the average or more", ar: "115% من المتوسط أو أكثر" }, icon: TrendingUp },
  track: { name: { en: "On track", ar: "في المسار" }, rule: { en: "Between 85% and 115%", ar: "بين 85% و115%" }, icon: Equal },
  behind: { name: { en: "Behind", ar: "متأخرون" }, rule: { en: "Under 85% of the average", ar: "أقل من 85% من المتوسط" }, icon: TrendingDown },
};
const bandOf = (score: number, average: number) => BANDS.find((band) => score >= band.from * average)!;

export function Statistics() {
  const { t, l, points, month: monthName } = useText();
  const [month, setMonth] = useState<number | "all">(LAST);
  const { surface, viewer } = useStore();
  const own = surface !== "dashboard";
  const [home, setHome] = useState<HouseId | "all">("studio");
  const [who, setWho] = useState(own ? viewer : "ziad");
  const data = useMemo(() => ROWS.map((row) => ({ row, score: scoreOf(row, month, home) })).filter((one) => one.score > 0).sort((a, b) => b.score - a.score), [month, home]);
  const average = sum(data.map((one) => one.score)) / Math.max(1, data.length);
  const picked = data.find((one) => one.row.who === who) ?? (own ? { row: ROWS.find((row) => row.who === viewer)!, score: 0 } : data[0]!);
  const exportCsv = () => {
    const head = ["Employee", "Points", "Against average", "Bids", "Won", "Completed", "On time %", "Returns", "Tickets", "Strikes", "Hours on tasks"];
    const lines = data.map(({ row, score }) => [person(row.who).name.en, score, bandOf(score, average).name.en, row.bids, row.won, row.done, row.onTime, row.returns, row.tickets, row.strikes, row.hours].join(","));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`\ufeff${[head.join(","), ...lines].join("\n")}`], { type: "text/csv" }));
    link.download = "auction-statistics-sample.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const back = month === "all" || month === 0 ? null : month - 1;
  const than = back === null ? undefined : t(`from ${monthName(monthBack(LAST - back), "short")}`, `عن ${monthName(monthBack(LAST - back), "short")}`);
  const group = own ? [picked] : data;
  const total = (m: number | "all", of: "score" | "done" | "onTime") => {
    const values = group.map(({ row }) => (of === "score" ? scoreOf(row, m, home) : m === "all" ? row[of] : monthly(row, m)[of]));
    return Math.round(of === "onTime" ? sum(values) / Math.max(1, values.length) : sum(values));
  };
  const averageOf = (m: number | "all") => { const all = ROWS.map((row) => scoreOf(row, m, home)).filter((v) => v > 0); return Math.round(sum(all) / Math.max(1, all.length)); };
  const change = (of: "score" | "done" | "onTime", suffix?: string) => back !== null && <Delta by={total(month, of) - total(back, of)} than={than!} {...(suffix ? { suffix } : {})} />;
  const band = bandOf(picked.score, average);
  return (
    <div className="page">
      <Hero art="banners" title={own ? t("My statistics", "إحصائياتي") : t("Statistics", "الإحصائيات")} sub={own ? t("Your results against the average. Only you, managers and admins see this page.", "نتائجك مقابل المتوسط. لا يراها إلا أنت والمديرون ومسؤولو الشركة.") : t("Who is ahead, who is on track and who needs a conversation.", "من يتقدم، ومن يسير في المسار، ومن يحتاج إلى متابعة.")}>
        <Filters {...{ month, setMonth, home, setHome }} allTime />
        {!own && <Button icon={<Download size={16} />} onClick={exportCsv}>{t("Export CSV", "تصدير CSV")}</Button>}
      </Hero>
      <div className="tiles">
        <Tile icon={<Coins size={20} />} label={own ? t("My points", "نقاطي") : t("Points posted", "نقاط مضافة")} value={total(month, "score")}>{change("score")}</Tile>
        <Tile icon={<Users size={20} />} label={t("Average per person", "متوسط الشخص")} value={averageOf(month)}>{back !== null && <Delta by={averageOf(month) - averageOf(back)} than={than!} />}</Tile>
        <Tile icon={<CircleCheckBig size={20} />} label={t("Tasks completed", "مهام مكتملة")} value={total(month, "done")}>{change("done")}</Tile>
        <Tile icon={<CalendarCheck2 size={20} />} label={t("Delivered on time", "تسليم في الموعد")} value={total(month, "onTime")} suffix="%">{change("onTime", "%")}</Tile>
      </div>
      {!own && <section className="centred"><h2>{t("Where everyone stands", "أين يقف الجميع")}</h2>
        <div className="standings">{(Object.keys(GROUP_LOOK) as Group[]).map((id) => { const { icon: Icon, name, rule } = GROUP_LOOK[id]; const people = data.filter((one) => bandOf(one.score, average).group === id); return (
          <article key={id} className="standing" data-group={id}><h3><Icon size={20} />{l(name)}</h3><b><Count value={people.length} /></b><small>{l(rule)}</small>
            <ul>{people.map((one) => <li key={one.row.who}><button type="button" aria-pressed={one.row.who === picked.row.who} onClick={() => setWho(one.row.who)} aria-label={`${l(person(one.row.who).name)}: ${one.score}`} title={l(person(one.row.who).name)}><Face id={one.row.who} size={40} /><span className="num">{one.score}</span></button></li>)}
              {people.length === 0 && <li className="hint">{t("Nobody", "لا أحد")}</li>}</ul></article>); })}</div>
        <Diverge data={data} average={average} who={picked.row.who} onPick={setWho} /></section>}
      <section className="raised person">
        <div className="person-head"><Face id={picked.row.who} size={64} /><h2>{l(person(picked.row.who).name)}</h2><Gauge ratio={picked.score / Math.max(1, average)} />
          <p className="person-score"><b><Count value={picked.score} /></b>{t(`points, average ${Math.round(average)}`, `نقطة، والمتوسط ${Math.round(average)}`)}</p><Badge tone={band.tone}>{l(band.name)}</Badge></div>
        <Trend row={picked.row} home={home} />
        <dl className="measures">
          <div><dt>{t("Bids won", "عروض فائزة")}</dt><dd className="num">{t(`${picked.row.won} of ${picked.row.bids}`, `${picked.row.won} من ${picked.row.bids}`)}</dd></div>
          <div><dt>{t("Completed", "مكتملة")}</dt><dd className="num">{picked.row.done}</dd></div>
          <div><dt>{t("On time", "في الموعد")}</dt><dd className="num">{picked.row.onTime}%</dd></div>
          <div><dt>{t("Sent back", "أُعيدت")}</dt><dd className="num">{picked.row.returns}</dd></div>
          <div><dt>{t("Tickets", "التذاكر")}</dt><dd className="num">{picked.row.tickets}</dd></div>
          <div><dt>{t("Strikes", "الإنذارات")}</dt><dd className="num">{t(`${picked.row.strikes} of 3`, `${picked.row.strikes} من 3`)}</dd></div>
          <div><dt>{t("Hours on tasks", "ساعات على المهام")}</dt><dd className="num">{picked.row.hours}</dd></div>
        </dl>
        <p className="hint">{t("These measures cover the last six months.", "تغطي هذه المقاييس آخر ستة أشهر.")}</p>
      </section>
      {!own && <section className="raised"><h2 className="mid">{t("All measures", "كل المقاييس")}</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("All measures", "كل المقاييس")}><table className="table table-pick">
          <thead><tr><th>{t("Employee", "الموظف")}</th><th className="n">{t("Points", "النقاط")}</th><th>{t("Against average", "مقابل المتوسط")}</th><th className="n">{t("Won / bids", "فوز / عروض")}</th><th className="n">{t("Completed", "مكتملة")}</th><th className="n">{t("On time", "في الموعد")}</th><th className="n">{t("Sent back", "أُعيدت")}</th><th className="n">{t("Tickets", "التذاكر")}</th><th className="n">{t("Strikes", "الإنذارات")}</th><th className="n">{t("Hours", "الساعات")}</th></tr></thead>
          <tbody>{data.map(({ row, score }) => { const band = bandOf(score, average); return (
            <tr key={row.who} data-picked={row.who === picked.row.who || undefined}><th scope="row"><button type="button" onClick={() => setWho(row.who)}><Face id={row.who} size={26} />{l(person(row.who).name)}</button></th><td className="n num" title={points(score)}><strong>{score}</strong></td><td><Badge tone={band.tone}>{l(band.name)}</Badge></td><td className="n num"><bdi>{row.won} / {row.bids}</bdi></td><td className="n num">{row.done}</td><td className="n num">{row.onTime}%</td><td className="n num">{row.returns}</td><td className="n num">{row.tickets}</td><td className="n num">{row.strikes}</td><td className="n num">{row.hours}</td></tr>); })}</tbody>
        </table></div>
      </section>}
    </div>
  );
}

/** Bars grow away from one shared line, the average: one side is ahead, the other behind. */
function Diverge({ data, average, who, onPick }: { data: { row: Row; score: number }[]; average: number; who: string; onPick: (who: string) => void }) {
  const { l, t } = useText();
  const far = Math.max(...data.map((one) => Math.abs(one.score - average)), 1);
  return (
    <div className="diverge raised">
      <p className="diverge-average"><span>{t(`Average ${Math.round(average)}`, `المتوسط ${Math.round(average)}`)}</span></p>
      <ol>{data.map(({ row, score }, i) => { const off = score - average; const group = bandOf(score, average).group; const pct = Math.round((off / Math.max(1, average)) * 100); return (
        <li key={row.who} style={{ "--i": i } as React.CSSProperties}><button type="button" data-group={group} aria-pressed={row.who === who} onClick={() => onPick(row.who)}>
          <Who id={row.who} sub={l(bandOf(score, average).name)} />
          <span className="diverge-track"><i className={off >= 0 ? "is-ahead" : "is-behind"} style={{ width: `${(Math.abs(off) / far) * 36}%` }} /><span className={`off num ${off >= 0 ? "is-ahead" : "is-behind"}`} style={{ insetInlineStart: off >= 0 ? `calc(${50 + (off / far) * 36}% + 8px)` : "auto", insetInlineEnd: off < 0 ? `calc(${50 + (-off / far) * 36}% + 8px)` : "auto" }}><bdi>{pct > 0 ? "+" : pct < 0 ? "\u2212" : ""}{Math.abs(pct)}%</bdi></span></span>
          <strong className="num">{score}</strong></button></li>); })}</ol>
    </div>
  );
}

/** Half dial from zero to twice the average, with the same bands as everywhere else. */
function Gauge({ ratio }: { ratio: number }) {
  const { t, rtl } = useText();
  const clamp = Math.max(0, Math.min(2, ratio));
  const point = (r: number, k: number) => { const a = Math.PI * (1 - k / 2); return `${110 + r * Math.cos(a)} ${112 - r * Math.sin(a)}`; };
  const arc = (from: number, to: number) => `M${point(92, from + 0.012)} A92 92 0 0 1 ${point(92, to - 0.012)}`;
  return (
    <div className="gauge"><svg viewBox="0 0 220 124" width="250" role="img" aria-label={t(`${Math.round(ratio * 100)}% of the average`, `${Math.round(ratio * 100)}% من المتوسط`)}>
      <g transform={rtl ? "translate(220 0) scale(-1 1)" : undefined}>
        <path d={arc(0, 0.85)} className="dial" data-group="behind" /><path d={arc(0.85, 1.15)} className="dial" data-group="track" /><path d={arc(1.15, 2)} className="dial" data-group="ahead" />
        <g className="needle" style={{ "--turn": `${(clamp - 1) * 90}deg` } as React.CSSProperties}><path d="M105 112 L110 36 L115 112Z" /><circle cx="110" cy="112" r="9" /></g></g></svg>
      <strong><Count value={Math.round(ratio * 100)} suffix="%" /></strong><small>{t("of the average", "من المتوسط")}</small></div>
  );
}

function Trend({ row, home }: { row: Row; home: HouseId | "all" }) {
  const { t, l, month, rtl } = useText();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const mine = row.months.map((_, i) => scoreOf(row, i, home));
  const team = row.months.map((_, i) => { const all = ROWS.map((one) => scoreOf(one, i, home)).filter((v) => v > 0); return Math.round(sum(all) / Math.max(1, all.length)); });
  const H = 260, top = 16, base = H - 30, start = 44, end = 92;
  const max = Math.ceil(Math.max(...mine, ...team) / 50) * 50 || 50;
  const flip = (x: number) => (rtl ? width - x : x);
  const x = (i: number) => flip(start + (i / LAST) * (width - start - end));
  const y = (v: number) => base - (v / max) * (base - top);
  const path = (values: number[]) => values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join(" ");
  const first = l(person(row.who).name).split(" ")[0];
  const near = Math.abs(y(mine[LAST]!) - y(team[LAST]!)) < 18;
  const shift = near ? (mine[LAST]! >= team[LAST]! ? -9 : 9) : 0;
  return (
    <div className="trend" ref={ref} onPointerLeave={() => setHover(null)}
      onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); const px = event.clientX - box.left; const logical = rtl ? width - px : px; setHover(Math.max(0, Math.min(LAST, Math.round(((logical - start) / (width - start - end)) * LAST)))); }}>
      {width > 0 && <svg width={width} height={H} role="img" aria-label={t(`${first} by month: ${mine.join(", ")}. Average: ${team.join(", ")}.`, `نقاط ${first} شهريًا: ${mine.join("، ")}. المتوسط: ${team.join("، ")}.`)}>
        {[0, 0.5, 1].map((k) => <g key={k}><line x1={flip(start)} x2={flip(width - end)} y1={y(max * k)} y2={y(max * k)} className="grid" /><text x={flip(start - 10)} y={y(max * k) + 4} textAnchor="end" className="tick">{max * k}</text></g>)}
        {mine.map((_, i) => <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="tick">{month(monthBack(LAST - i), "short")}</text>)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={top} y2={base} className="cross" />}
        <defs><linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ah-accent)" stopOpacity="0.42" /><stop offset="1" stopColor="var(--ah-accent)" stopOpacity="0" /></linearGradient></defs>
        <path d={`${path(mine)} L${x(LAST)} ${base} L${x(0)} ${base}Z`} fill="url(#trend-fill)" /><path d={path(team)} className="line-average" /><path d={path(mine)} className="line-mine" />
        {mine.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === hover || i === LAST ? 7 : 5} className="dot-mine" />)}
        <text x={flip(width - end + 12)} y={y(mine[LAST]!) + 4 + shift} className="end-label" textAnchor="start">{first}</text>
        <text x={flip(width - end + 12)} y={y(team[LAST]!) + 4 - shift} className="end-label is-average" textAnchor="start">{t("Average", "المتوسط")}</text>
      </svg>}
      {hover !== null && <div className="trend-tip" style={{ left: Math.max(70, Math.min(width - 70, x(hover))) }}><strong>{month(monthBack(LAST - hover), "short")}</strong><span>{first} <b className="num">{mine[hover]}</b></span><span>{t("Average", "المتوسط")} <b className="num">{team[hover]}</b></span></div>}
    </div>
  );
}
