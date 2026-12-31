import type { ReactNode } from "react";
import { Count, Hero } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  CalendarDays,
  CircleCheckBig,
  Coins,
  Download,
  Equal,
  TrendingDown,
  TrendingUp,
  Users,
} from "../kit/icons";
import { Badge, Button, Choice, Empty, Face, Failed, Skeleton, type Tone } from "../kit/kit";
import { figure } from "../kit/lots";
import { duration } from "../model/work";
import {
  BAND_NAMES,
  GROUPS,
  averageOver,
  bidsWon,
  change,
  groupRule,
  groupsOf,
  monthName,
  onTime,
  pickedOf,
  shiftMonth,
  type Group,
} from "../model/performance";
import { csvName, statisticsCsv } from "../model/statistics-csv";
import type {
  Band,
  Measures,
  Name,
  PersonStatistics,
  StatRow,
  Statistics as Stats,
} from "../model/types";
import { saveCsv } from "./save-csv";
import { Diverge, Gauge, Trend } from "./charts";
import { Delta, Periods, Stale, Tile, type Chosen, type Loaded } from "./parts";

const TONES: Record<Band, Tone> = { far_above: "good", above: "good", on: "quiet", below: "warn" };
const LOOK: Record<Group, { name: Name; icon: typeof Equal }> = {
  ahead: { name: { en: "Ahead", ar: "متقدمون" }, icon: TrendingUp },
  track: { name: { en: "On track", ar: "في المسار" }, icon: Equal },
  behind: { name: { en: "Behind", ar: "متأخرون" }, icon: TrendingDown },
};
/** Faces in one group before the table has to say the rest. */
const FACES = 18;

/** How work and points stand against the average: for a manager about everyone, and for an employee about themselves.
 *  `own`: one person reads their own page. `person` is the timeline of `pickedOf(data, who)`. */
export function Statistics({
  data,
  trouble,
  busy,
  onRetry,
  who,
  onWho,
  person,
  own = false,
  exportable = false,
  everyone,
  top,
  ...chosen
}: Loaded<Stats> &
  Chosen & {
    who: string | null;
    onWho: (who: string) => void;
    person: Loaded<PersonStatistics>;
    own?: boolean;
    exportable?: boolean;
    /** Present when the reader may see both their own page and everyone's. */
    everyone?: { on: boolean; onChange: (on: boolean) => void };
    top?: ReactNode;
  }) {
  const { t, l, lang } = useText();
  const picked = data && pickedOf(data.rows, who);
  const anyone = data?.rows.some((row) => row.points > 0) ?? false;
  return (
    <div className="page statistics-page" aria-busy={busy || (!data && !trouble)}>
      <Hero
        top={top}
        title={own ? t("My statistics", "إحصائياتي") : t("Statistics", "الإحصائيات")}
        sub={
          own
            ? t("Your results against the average.", "نتائجك مقابل المتوسط.")
            : t(
                "Who is ahead, who is on track and who is behind.",
                "من يتقدم، ومن يسير في المسار، ومن يتأخر.",
              )
        }
      >
        <Periods {...chosen} info={data} houses={data?.houses ?? []} />
        {(everyone || exportable) && (
          <div className="row statistics-actions">
            {everyone && (
              <Choice
                label={t("Whose statistics", "إحصائيات من")}
                value={everyone.on ? "all" : "own"}
                onChange={(next) => everyone.onChange(next === "all")}
                options={[
                  { value: "own", label: t("Mine", "إحصائياتي") },
                  { value: "all", label: t("Everyone", "الجميع") },
                ]}
              />
            )}
            {exportable && (
              <Button
                icon={<Download size={16} />}
                disabled={!data || busy || data.rows.length === 0}
                onClick={() =>
                  data &&
                  saveCsv(
                    statisticsCsv(data.rows, lang),
                    csvName(
                      data.period,
                      data.houses.find((one) => one.id === data.house_id) ?? null,
                      lang,
                    ),
                  )
                }
              >
                {t("Export CSV", "تصدير CSV")}
              </Button>
            )}
          </div>
        )}
      </Hero>
      {trouble &&
        (data ? (
          <Stale trouble={trouble} onRetry={onRetry} />
        ) : (
          <Failed message={l(trouble)} onRetry={onRetry} />
        ))}
      {!data && !trouble && (
        <div className="tiles" role="status">
          <span className="sr">{t("Loading the statistics", "جارٍ تحميل الإحصائيات")}</span>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} style={{ height: 150, borderRadius: 20 }} />
          ))}
        </div>
      )}
      {data && (
        <div className={`statistics${busy ? " is-waiting" : ""}`}>
          <Tiles data={data} own={own} />
          {data.rows.length === 0 ? (
            <Empty art="banners" title={t("Nobody to show yet", "لا أحد لعرضه بعد")}>
              {t(
                "People appear here when they take part in a house.",
                "يظهر الأشخاص هنا عند مشاركتهم في دار.",
              )}
            </Empty>
          ) : (
            <>
              {!own && (
                <Standings
                  data={data}
                  anyone={anyone}
                  who={picked?.person.id ?? null}
                  onWho={onWho}
                />
              )}
              {picked && (
                <Panel row={picked} data={data} person={person} own={own} anyone={anyone} />
              )}
              {!own && <All rows={data.rows} who={picked?.person.id ?? null} onWho={onWho} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Tiles({ data: { totals, before, period }, own }: { data: Stats; own: boolean }) {
  const { t, lang } = useText();
  const past = before && period !== "all" ? monthName(shiftMonth(period, -1), lang, true) : "";
  const than = t(`from ${past}`, `عن ${past}`);
  const delta = (now: number | null, then: number | null | undefined) =>
    now !== null &&
    then !== null &&
    then !== undefined && <Delta by={change(now, then)} than={than} />;
  return (
    <div className="tiles">
      <Tile
        icon={<Coins size={20} />}
        label={own ? t("My points", "نقاطي") : t("Points posted", "نقاط مضافة")}
        value={totals.points}
      >
        {delta(totals.points, before?.points)}
      </Tile>
      <Tile
        icon={<Users size={20} />}
        label={t("Average per person", "متوسط الشخص")}
        value={totals.average ?? "–"}
      >
        {totals.average === null ? (
          <small>{t("Not enough people yet", "عدد الأشخاص غير كافٍ بعد")}</small>
        ) : (
          delta(totals.average, before?.average)
        )}
      </Tile>
      <Tile
        icon={<CircleCheckBig size={20} />}
        label={t("Tasks completed", "مهام مكتملة")}
        value={totals.done}
      >
        {delta(totals.done, before?.done)}
      </Tile>
      <Tile
        icon={<CalendarDays size={20} />}
        label={t("Delivered on time", "تسليم في الموعد")}
        value={onTime(totals)[lang]}
      >
        {totals.with_deadline === 0 ? (
          <small>{t("No deadlines in this period", "لا مواعيد تسليم في هذه الفترة")}</small>
        ) : (
          before &&
          before.with_deadline > 0 && (
            <small>{t(`${past}: ${onTime(before).en}`, `${past}: ${onTime(before).ar}`)}</small>
          )
        )}
      </Tile>
    </div>
  );
}

/** Why there is no average. The first is a promise about other people's points, so it is said, not hidden. */
function NoAverage({ anyone }: { anyone: boolean }) {
  const { t } = useText();
  return (
    <p className="no-average">
      {anyone
        ? t(
            "There is no average to compare with yet. It appears once at least three people have points here, so that it never gives away one person's points.",
            "لا يوجد متوسط للمقارنة بعد. يظهر عندما يكون لثلاثة أشخاص على الأقل نقاط هنا، حتى لا يكشف نقاط شخص بعينه.",
          )
        : t(
            "There is no average to compare with yet, because no work has earned points here in this period.",
            "لا يوجد متوسط للمقارنة بعد، لأن أي عمل لم يحصل على نقاط هنا في هذه الفترة.",
          )}
    </p>
  );
}

function Standings({
  data: { rows, bands, totals },
  anyone,
  who,
  onWho,
}: {
  data: Stats;
  anyone: boolean;
  who: string | null;
  onWho: (who: string) => void;
}) {
  const { t, l, count } = useText();
  const groups = groupsOf(rows);
  const compared = rows.filter((row) => row.points > 0 && row.ratio !== null);
  const idle = rows.filter((row) => row.points === 0).length;
  const whom = averageOver(rows, totals);
  return (
    <section className="centred standings-part">
      <h2>{t("Where everyone stands", "أين يقف الجميع")}</h2>
      {!groups ? (
        <NoAverage anyone={anyone} />
      ) : (
        <>
          <div className="standings">
            {GROUPS.map((id) => {
              const { name, icon: Icon } = LOOK[id];
              const people = groups[id];
              return (
                <article key={id} className="standing" data-group={id}>
                  <h3>
                    <Icon size={20} />
                    {l(name)}
                  </h3>
                  <b>
                    <Count value={people.length} />
                  </b>
                  <small>{l(groupRule(id, bands))}</small>
                  <ul>
                    {people.slice(0, FACES).map((row) => (
                      <li key={row.person.id}>
                        <button
                          type="button"
                          aria-pressed={row.person.id === who}
                          title={row.person.name}
                          onClick={() => onWho(row.person.id)}
                          aria-label={`${row.person.name}: ${row.points === 0 ? t("no points", "بلا نقاط") : figure(row.points)}`}
                        >
                          <Face who={row.person} size={40} />
                          <span className="num" aria-hidden="true">
                            {row.points === 0 ? "–" : figure(row.points)}
                          </span>
                        </button>
                      </li>
                    ))}
                    {people.length === 0 && <li className="hint">{t("Nobody", "لا أحد")}</li>}
                  </ul>
                  {people.length > FACES && (
                    <small>
                      {t(
                        `and ${people.length - FACES} more in the table below`,
                        `والباقون (${people.length - FACES}) في الجدول أدناه`,
                      )}
                    </small>
                  )}
                </article>
              );
            })}
          </div>
          {whom && <p className="hint">{l(whom)}</p>}
          {compared.length > 0 && (
            <Diverge rows={compared} average={totals.average} who={who} onPick={onWho} />
          )}
          {idle > 0 && (
            <p className="hint">
              {t(
                `${idle} ${idle === 1 ? "person has" : "people have"} no points in this period and no bar here.`,
                `${count(idle, ["", ""], ["شخص واحد", "شخصان", "أشخاص", "شخصًا"])} بلا نقاط في هذه الفترة، ولا يظهر لهم شريط هنا.`,
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Panel({
  row,
  data,
  person,
  own,
  anyone,
}: {
  row: StatRow;
  data: Stats;
  person: Loaded<PersonStatistics>;
  own: boolean;
  anyone: boolean;
}) {
  const { t, l, lang } = useText();
  const { points, average, ratio, band } = row;
  return (
    <section className="raised person" aria-label={row.person.name}>
      <div className="person-head">
        <Face who={row.person} size={64} />
        <h2 dir="auto">{row.person.name}</h2>
        {ratio !== null && <Gauge key={row.person.id} ratio={ratio} bands={data.bands} />}
        <p className="person-score">
          <b>
            <Count value={points} />
          </b>
          {average === null
            ? t(points === 1 ? "point" : "points", "نقطة")
            : t(`points, average ${figure(average)}`, `نقطة، والمتوسط ${figure(average)}`)}
        </p>
        {band && <Badge tone={TONES[band]}>{l(BAND_NAMES[band])}</Badge>}
        {average === null
          ? (own || anyone) && <NoAverage anyone={own || anyone} />
          : data.house_id === null &&
            data.average_of === "house" &&
            data.houses.length > 1 && (
              <p className="hint">
                {t(
                  "This average follows the houses the points came from.",
                  "يتبع هذا المتوسط الدور التي جاءت منها النقاط.",
                )}
              </p>
            )}
      </div>
      {person.data ? (
        <Trend key={row.person.id} name={row.person.name} months={person.data.months} />
      ) : person.trouble ? (
        <Failed message={l(person.trouble)} onRetry={person.onRetry} />
      ) : (
        <div role="status">
          <span className="sr">{t("Loading the months", "جارٍ تحميل الأشهر")}</span>
          <Skeleton style={{ height: 284, borderRadius: 14, display: "block" }} />
        </div>
      )}
      <MeasureList measures={row.measures} />
      <p className="hint">
        {data.period === "all"
          ? t("These measures cover all time.", "تغطي هذه المقاييس كل الأوقات.")
          : t(
              `These measures cover ${monthName(data.period, lang)}.`,
              `تغطي هذه المقاييس ${monthName(data.period, lang)}.`,
            )}
      </p>
    </section>
  );
}

function MeasureList({ measures: m }: { measures: Measures }) {
  const { t, l } = useText();
  const all: [string, string][] = [
    [t("Bids won", "عروض فائزة"), l(bidsWon(m))],
    [t("Completed", "مكتملة"), figure(m.done)],
    [t("From requests", "من الطلبات"), figure(m.requested)],
    [t("On time", "في الموعد"), l(onTime(m))],
    [t("Sent back", "أُعيدت"), figure(m.returns)],
    [t("Tickets", "التذاكر"), figure(m.tickets)],
    ...(m.strikes === null
      ? []
      : [[t("Strikes", "الإنذارات"), figure(m.strikes)] as [string, string]]),
    ...(m.tracked_seconds === null
      ? []
      : [
          [t("Active time on tasks", "الوقت النشط على المهام"), l(duration(m.tracked_seconds))] as [
            string,
            string,
          ],
        ]),
  ];
  return (
    <dl className="measures">
      {all.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className="num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function All({
  rows,
  who,
  onWho,
}: {
  rows: StatRow[];
  who: string | null;
  onWho: (who: string) => void;
}) {
  const { t, l } = useText();
  // Hidden from this reader as a whole, not for one person.
  const strikes = rows.some((row) => row.measures.strikes !== null),
    time = rows.some((row) => row.measures.tracked_seconds !== null);
  const name = t("All measures", "كل المقاييس");
  return (
    <section className="raised">
      <h2 className="mid">{name}</h2>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={name}>
        <table className="ah-table table-pick">
          <thead>
            <tr>
              <th>{t("Employee", "الموظف")}</th>
              <th className="n">{t("Points", "النقاط")}</th>
              <th>{t("Against the average", "مقابل المتوسط")}</th>
              <th className="n">{t("Bids won", "عروض فائزة")}</th>
              <th className="n">{t("Completed", "مكتملة")}</th>
              <th className="n">{t("From requests", "من الطلبات")}</th>
              <th className="n">{t("On time", "في الموعد")}</th>
              <th className="n">{t("Sent back", "أُعيدت")}</th>
              <th className="n">{t("Tickets", "التذاكر")}</th>
              {strikes && <th className="n">{t("Strikes", "الإنذارات")}</th>}
              {time && <th className="n">{t("Active time on tasks", "الوقت النشط على المهام")}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ person, points, band, measures: m }) => (
              <tr key={person.id} data-picked={person.id === who || undefined}>
                <th scope="row">
                  <button
                    type="button"
                    aria-pressed={person.id === who}
                    onClick={() => onWho(person.id)}
                  >
                    <Face who={person} size={26} />
                    {person.name}
                  </button>
                </th>
                <td className="n num">
                  {points === 0 ? (
                    <>
                      <span aria-hidden="true">–</span>
                      <span className="sr">0</span>
                    </>
                  ) : (
                    figure(points)
                  )}
                </td>
                <td>
                  {band && points > 0 ? (
                    <Badge tone={TONES[band]}>{l(BAND_NAMES[band])}</Badge>
                  ) : (
                    "–"
                  )}
                </td>
                <td className="n num">{l(bidsWon(m))}</td>
                <td className="n num">{m.done}</td>
                <td className="n num">{m.requested}</td>
                <td className="n num">{l(onTime(m))}</td>
                <td className="n num">{m.returns}</td>
                <td className="n num">{m.tickets}</td>
                {strikes && <td className="n num">{m.strikes ?? "–"}</td>}
                {time && (
                  <td className="n num">
                    {m.tracked_seconds === null ? "–" : l(duration(m.tracked_seconds))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
