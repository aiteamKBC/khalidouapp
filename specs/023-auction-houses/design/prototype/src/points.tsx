import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { HOUSES, LEDGER, ROWS, at, house, monthBack, person, sum, type HouseId, type Row } from "./data";
import { useText, type Text } from "./i18n";
import { Badge, Button, Choice, Crest, Face, Who, useHouseFill, useWidth, type Tone } from "./kit";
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
      <header className="page-head"><div><h1>{t("My points", "نقاطي")}</h1><p>{t("Recognition only. Points never change attendance, hours or pay.", "تقدير فقط. لا تؤثر النقاط في الحضور أو الساعات أو الراتب.")}</p></div></header>
      <section className="balance">
        <div className="balance-total"><span className="hero-number">{total.toLocaleString("en-GB")}</span><span>{t("points in your balance", "نقطة في رصيدك")}</span></div>
        <dl className="facts">
          <div><dt>{month(monthBack(0))}</dt><dd>{points(me.months[LAST]!)}</dd></div>
          <div><dt>{t("Pending acceptance", "بانتظار القبول")}</dt><dd>{points(62)}<small>{t("Course page header and hero", "رأس صفحة الدورة والواجهة الرئيسية")}</small></dd></div>
        </dl>
      </section>
      <section>
        <h2>{t("By house", "حسب الدار")}</h2>
        <div className="segments" role="img" aria-label={parts.map((part) => `${l(house(part.id).name)} ${part.value}`).join(t(", ", "، "))}>
          {parts.map((part) => <span key={part.id} style={{ flexGrow: part.value, background: houseFill(house(part.id).teams) }} title={`${l(house(part.id).name)}: ${part.value}`} />)}
        </div>
        <ul className="segment-key">{parts.map((part) => <li key={part.id}><Crest teams={house(part.id).teams} size={30} rim="transparent" /><span>{l(house(part.id).name)}<strong>{points(part.value)}</strong></span></li>)}</ul>
      </section>
      <section>
        <h2>{t("Posted recently", "أُضيفت مؤخرًا")}</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Recent points", "آخر النقاط")}><table className="table">
          <thead><tr><th>{t("Task", "المهمة")}</th><th>{t("House", "الدار")}</th><th>{t("Accepted", "تاريخ القبول")}</th><th className="n">{t("My share", "حصتي")}</th><th className="n">{t("Bonus", "المكافأة")}</th><th className="n">{t("Points", "النقاط")}</th></tr></thead>
          <tbody>{LEDGER.map((entry) => <tr key={entry.title.en}><th scope="row">{l(entry.title)}</th><td><span className="inline"><Crest teams={house(entry.house).teams} size={18} rim="transparent" />{l(house(entry.house).name)}</span></td><td>{date(at(-entry.daysAgo * 86_400_000))}</td><td className="n num">{entry.share}%</td><td className="n num">{entry.bonus ? `+${entry.bonus}` : "0"}</td><td className="n num"><strong>{entry.points}</strong></td></tr>)}</tbody>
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
  const { t, l, points } = useText();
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
  return (
    <div className="page">
      <header className="page-head"><div><h1>{t("Leaderboard", "لوحة الصدارة")}</h1></div></header>
      <Filters {...{ month, setMonth, home, setHome }} allTime />
      <ol className="podium" key={`${month}-${home}`} aria-label={t("Top three", "الثلاثة الأوائل")}>
        {podium.map((one, i) => one && (
          <li key={one.row.who} className={i === 1 ? "is-first" : ""} style={{ "--h": one.score / top, "--i": [1, 2, 0][i] } as React.CSSProperties}>
            <Face id={one.row.who} size={i === 1 ? 76 : 58} /><strong>{l(person(one.row.who).name)}</strong><span>{points(one.score)}</span>
            <div className="plinth"><b className="num">{[2, 1, 3][i]}</b></div>
          </li>
        ))}
      </ol>
      <p className="hint podium-note">{t("Column height follows the points.", "ارتفاع العمود بحسب النقاط.")}</p>
      <ol className="ranking" aria-label={t("Full ranking", "الترتيب الكامل")}>
        {ranked.map(({ row, score }, i) => {
          const old = before(row.who);
          const moved = old === null || old < 0 ? 0 : old - i;
          return (
            <li key={row.who} className={row.who === viewer ? "is-me" : ""}>
              <span className="rank num">{i + 1}</span><Who id={row.who} sub={row.who === viewer ? t("You", "أنت") : undefined} />
              <span className="rank-bar" aria-hidden="true"><span style={{ width: `${(score / top) * 100}%` }} /></span>
              <strong className="num rank-score">{score}</strong>
              <span className={`moved ${moved > 0 ? "ink-good" : moved < 0 ? "ink-bad" : ""}`}>{moved === 0 ? t("Same", "ثابت") : moved > 0 ? t(`Up ${moved}`, `صعد ${moved}`) : t(`Down ${-moved}`, `هبط ${-moved}`)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ---------- statistics ---------- */
type Band = "below" | "on" | "above" | "far";
const BANDS: { id: Band; name: Text; tone: Tone; from: number }[] = [
  { id: "far", name: { en: "Far above average", ar: "أعلى بكثير من المتوسط" }, tone: "good", from: 1.5 },
  { id: "above", name: { en: "Above average", ar: "أعلى من المتوسط" }, tone: "good", from: 1.15 },
  { id: "on", name: { en: "On average", ar: "عند المتوسط" }, tone: "quiet", from: 0.85 },
  { id: "below", name: { en: "Below average", ar: "أقل من المتوسط" }, tone: "warn", from: 0 },
];
const bandOf = (score: number, average: number) => BANDS.find((band) => score >= band.from * average)!;

export function Statistics() {
  const { t, l, points } = useText();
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
  return (
    <div className="page">
      <header className="page-head"><div><h1>{own ? t("My statistics", "إحصائياتي") : t("Statistics", "الإحصائيات")}</h1><p>{own ? t("Your results against the average. Only you, managers and admins see this page.", "نتائجك مقابل المتوسط. لا يراها إلا أنت والمديرون ومسؤولو الشركة.") : t("Who is ahead, who is on track and who needs a conversation.", "من يتقدم، ومن يسير في المسار، ومن يحتاج إلى متابعة.")}</p></div>{!own && <Button icon={<Download size={16} />} onClick={exportCsv}>{t("Export CSV", "تصدير CSV")}</Button>}</header>
      <Filters {...{ month, setMonth, home, setHome }} allTime />
      {!own && <section><h2>{t("Everyone against the average", "الجميع مقابل المتوسط")}</h2><Strip data={data} average={average} who={picked.row.who} onPick={setWho} /></section>}
      <section className="person">
        <div className="person-head"><Who id={picked.row.who} sub={l(bandOf(picked.score, average).name)} /><span className="person-score"><b className="num">{picked.score}</b>{t(`points, average ${Math.round(average)}`, `نقطة، والمتوسط ${Math.round(average)}`)}</span></div>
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
      {!own && <section><h2>{t("All measures", "كل المقاييس")}</h2>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t("All measures", "كل المقاييس")}><table className="table table-pick">
          <thead><tr><th>{t("Employee", "الموظف")}</th><th className="n">{t("Points", "النقاط")}</th><th>{t("Against average", "مقابل المتوسط")}</th><th className="n">{t("Won / bids", "فوز / عروض")}</th><th className="n">{t("Completed", "مكتملة")}</th><th className="n">{t("On time", "في الموعد")}</th><th className="n">{t("Sent back", "أُعيدت")}</th><th className="n">{t("Tickets", "التذاكر")}</th><th className="n">{t("Strikes", "الإنذارات")}</th><th className="n">{t("Hours", "الساعات")}</th></tr></thead>
          <tbody>{data.map(({ row, score }) => { const band = bandOf(score, average); return (
            <tr key={row.who} data-picked={row.who === picked.row.who || undefined}><th scope="row"><button type="button" onClick={() => setWho(row.who)}><Face id={row.who} size={26} />{l(person(row.who).name)}</button></th><td className="n num" title={points(score)}><strong>{score}</strong></td><td><Badge tone={band.tone}>{l(band.name)}</Badge></td><td className="n num"><bdi>{row.won} / {row.bids}</bdi></td><td className="n num">{row.done}</td><td className="n num">{row.onTime}%</td><td className="n num">{row.returns}</td><td className="n num">{row.tickets}</td><td className="n num">{row.strikes}</td><td className="n num">{row.hours}</td></tr>); })}</tbody>
        </table></div>
      </section>}
    </div>
  );
}

function Strip({ data, average, who, onPick }: { data: { row: Row; score: number }[]; average: number; who: string; onPick: (who: string) => void }) {
  const { l, t } = useText();
  const [ref, width] = useWidth<HTMLDivElement>();
  const max = Math.max(data[0]?.score ?? 1, average * 1.9) * 1.06;
  const lanes: number[] = [];
  const marks = [...data].reverse().map((one) => {
    const x = (one.score / max) * width;
    let lane = lanes.findIndex((end) => x - end > 46);
    if (lane < 0) lane = lanes.push(0) - 1;
    lanes[lane] = x;
    return { ...one, x, lane };
  });
  const edges = [0, 0.85, 1.15, 1.5].map((k) => k * average);
  const names = [...BANDS].reverse();
  const height = 74 + Math.max(2, lanes.length) * 48;
  return (
    <div className="strip" ref={ref} style={{ height }}>
      {width > 0 && <>
        {edges.map((from, i) => { const to = edges[i + 1] ?? max; return (
          <span key={from} className={`strip-band band-${names[i]!.id}`} style={{ insetInlineStart: (from / max) * width, width: ((to - from) / max) * width }}>{((to - from) / max) * width > 140 && l(names[i]!.name)}</span>); })}
        <span className="strip-average" style={{ insetInlineStart: (average / max) * width }}><small>{t(`Average ${Math.round(average)}`, `المتوسط ${Math.round(average)}`)}</small></span>
        {marks.map((one) => (
          <button key={one.row.who} type="button" className="strip-mark" data-edge={one.x > width - 90 ? "end" : one.x < 90 ? "start" : undefined} aria-pressed={one.row.who === who} style={{ insetInlineStart: one.x, top: 40 + one.lane * 48 }}
            aria-label={`${l(person(one.row.who).name)}: ${one.score}`} onClick={() => onPick(one.row.who)}><Face id={one.row.who} size={38} /><span className="tip">{l(person(one.row.who).name)} <b className="num">{one.score}</b></span></button>
        ))}
      </>}
    </div>
  );
}

function Trend({ row, home }: { row: Row; home: HouseId | "all" }) {
  const { t, l, month, rtl } = useText();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const mine = row.months.map((_, i) => scoreOf(row, i, home));
  const team = row.months.map((_, i) => { const all = ROWS.map((one) => scoreOf(one, i, home)).filter((v) => v > 0); return Math.round(sum(all) / Math.max(1, all.length)); });
  const H = 230, top = 16, base = H - 30, start = 44, end = 92;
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
        <path d={path(team)} className="line-average" /><path d={path(mine)} className="line-mine" />
        {mine.map((v, i) => (i === LAST || i === hover) && <circle key={i} cx={x(i)} cy={y(v)} r="5" className="dot-mine" />)}
        <text x={flip(width - end + 12)} y={y(mine[LAST]!) + 4 + shift} className="end-label" textAnchor="start">{first}</text>
        <text x={flip(width - end + 12)} y={y(team[LAST]!) + 4 - shift} className="end-label is-average" textAnchor="start">{t("Average", "المتوسط")}</text>
      </svg>}
      {hover !== null && <div className="trend-tip" style={{ left: Math.max(70, Math.min(width - 70, x(hover))) }}><strong>{month(monthBack(LAST - hover), "short")}</strong><span>{first} <b className="num">{mine[hover]}</b></span><span>{t("Average", "المتوسط")} <b className="num">{team[hover]}</b></span></div>}
    </div>
  );
}
