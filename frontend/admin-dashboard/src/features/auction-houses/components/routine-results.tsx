import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Count } from "../kit/hero";
import { useText } from "../kit/i18n";
import { Badge, Face } from "../kit/kit";
import { figure } from "../kit/lots";
import { HiddenValue, usePublished, useShown, useVersion } from "../kit/routines";
import {
  MEASURES,
  VERSION_STATES,
  averageOf,
  changeRow,
  eachVersion,
  hidesPoints,
  hoursOf,
  isFinished,
  isHidden,
  valueOf,
  type Measure,
} from "../model/routines";
import type { RoutineDetail, RoutineVersion } from "../model/types";

const said = (value: number | null): string => (value === null ? "–" : figure(value));

function useDays() {
  const { t, count } = useText();
  return (n: number) =>
    Number.isInteger(n)
      ? count(n, ["day", "days"], ["يوم واحد", "يومان", "أيام", "يومًا"])
      : t(`${figure(n)} days`, `${figure(n)} يوم`);
}
/** Late, on time, or nothing when there was no deadline. */
function useOnTime() {
  const { t } = useText();
  const days = useDays();
  return (one: RoutineVersion) =>
    one.late_days === null
      ? null
      : one.late_days > 0
        ? { late: true, text: t(`${days(one.late_days)} late`, `متأخرة ${days(one.late_days)}`) }
        : { late: false, text: t("On time", "في الموعد") };
}

/** The chosen version, number by number beside the average, and what it was published with. */
export function OneVersion({
  routine,
  version: one,
  before,
  measures,
}: {
  routine: RoutineDetail;
  version: RoutineVersion;
  before: RoutineVersion | undefined;
  measures: Measure[];
}) {
  const { t, l } = useText();
  const version = useVersion(),
    published = usePublished(),
    shown = useShown(),
    onTime = useOnTime();
  const { totals } = routine;
  const over = isFinished(one),
    time = over ? onTime(one) : null;
  const rows: { name: string; mine: ReactNode; all: number | null; hidden?: boolean }[] = [
    ...measures.map((it) => ({
      name: l(MEASURES[it]),
      mine: over && isHidden(one, it) ? <HiddenValue /> : said(valueOf(one, it)),
      all: averageOf(totals, it),
      hidden:
        averageOf(totals, it) === null &&
        totals.finished > 0 &&
        hidesPoints(routine) &&
        (it === "points" || it === "unit_points"),
    })),
    {
      name: t("Sent back", "أُعيدت"),
      mine: over ? said(one.returns) : "–",
      all: eachVersion(totals.returns, totals),
    },
    {
      name: t("Tickets", "التذاكر"),
      mine: over ? said(one.tickets) : "–",
      all: eachVersion(totals.tickets, totals),
    },
  ];
  return (
    <section className="raised" aria-label={version(one.number)}>
      <header className="routine-side">
        <h2 aria-live="polite">{version(one.number)}</h2>
        <Badge tone={over ? "good" : one.state === "closed" ? "quiet" : "info"}>
          {l(VERSION_STATES[one.state])}
        </Badge>
        <p>
          {t(`Published ${published(one.published_at)}`, `نُشرت في ${published(one.published_at)}`)}
          {time && (
            <>
              {t(", ", "، ")}
              {time.late ? (
                <span className="ink-warn">{time.text}</span>
              ) : (
                t("on time", "في الموعد")
              )}
            </>
          )}
        </p>
        {one.people.length > 0 && (
          <ul className="routine-who">
            {one.people.map((person) => (
              <li key={person.id}>
                <Face who={person} size={30} />
                <span dir="auto">{person.name}</span>
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/auction-houses/$houseId"
          params={{ houseId: routine.house.id }}
          search={{ task: one.task_id }}
          className="btn btn-quiet"
        >
          {t("Open this task", "افتح هذه المهمة")}
        </Link>
      </header>
      <div className="table-wrap">
        <table className="ah-table versus">
          <thead>
            <tr>
              <th>
                <span className="sr">{t("Measure", "المقياس")}</span>
              </th>
              <th className="n">{version(one.number)}</th>
              <th className="n">{t("Average", "المتوسط")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td className="n num">
                  <strong>{row.mine}</strong>
                </td>
                <td className="n num">{row.hidden ? <HiddenValue /> : said(row.all)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {before && (
        <div className="changed">
          <h3>
            {t(`What changed from version ${before.number}`, `ما تغيّر عن النسخة ${before.number}`)}
          </h3>
          {one.changes.length ? (
            <ul>
              {one.changes.map(changeRow).map((it) => (
                <li key={it.key}>
                  <span>{l(it.name)}</span>
                  <span dir="auto">
                    {it.to?.as === "changed" ? (
                      <strong>{shown(it.to)}</strong>
                    ) : (
                      <>
                        <s>{shown(it.from)}</s> <strong>{shown(it.to)}</strong>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">
              {t("Nothing. It was published exactly as before.", "لا شيء. نُشرت كما كانت.")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Every finished version added up. */
export function Together({ routine }: { routine: RoutineDetail }) {
  const { t, count } = useText();
  const { totals, people } = routine;
  const most = Math.max(1, ...people.map((one) => one.versions));
  // `average_bids` is null when a count is not this reader's to see.
  const bids = averageOf(totals, "bids");
  return (
    <section className="raised">
      <header className="routine-side">
        <h2>{t("All versions together", "كل النسخ معًا")}</h2>
        <p>
          {totals.finished
            ? t(
                `${count(totals.finished, ["finished version", "finished versions"], ["", "", "", ""])}. A version counts once it is accepted.`,
                `${count(totals.finished, ["", ""], ["نسخة مكتملة واحدة", "نسختان مكتملتان", "نسخ مكتملة", "نسخة مكتملة"])}. تُحسب النسخة بعد قبولها.`,
              )
            : t(
                "No version is finished yet. A version counts once it is accepted.",
                "لم تكتمل أي نسخة بعد. تُحسب النسخة بعد قبولها.",
              )}
        </p>
      </header>
      {totals.finished > 0 && (
        <>
          {totals.points !== null && (
            <p className="together">
              <Count value={totals.points} />
              {t("points posted", "نقطة مضافة")}
            </p>
          )}
          <dl className="routine-facts">
            <div>
              <dt>{t("On time", "في الموعد")}</dt>
              <dd className="num">
                {totals.with_deadline
                  ? t(
                      `${totals.on_time} of ${totals.with_deadline}`,
                      `${totals.on_time} من ${totals.with_deadline}`,
                    )
                  : "–"}
              </dd>
            </div>
            <div>
              <dt>{t("Hours tracked", "الساعات المسجلة")}</dt>
              <dd className="num">{figure(hoursOf(totals.tracked_seconds))}</dd>
            </div>
            <div>
              <dt>{t("Bids on average", "متوسط العروض")}</dt>
              <dd className="num">{said(bids)}</dd>
            </div>
          </dl>
        </>
      )}
      {people.length > 0 && (
        <>
          <h3 className="mid">{t("Who did it", "من نفّذها")}</h3>
          <ol className="did">
            {people.map(({ person, versions }) => (
              <li key={person.id}>
                <Face who={person} size={34} />
                <span dir="auto">{person.name}</span>
                <span className="did-bar" aria-hidden="true">
                  <i style={{ width: `${(versions / most) * 100}%` }} />
                </span>
                <b>{count(versions, ["time", "times"], ["مرة واحدة", "مرتان", "مرات", "مرة"])}</b>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** The chart as a table, newest first. */
export function EveryVersion({
  routine,
  measures,
  picked,
  onPick,
}: {
  routine: RoutineDetail;
  measures: Measure[];
  picked: number;
  onPick: (number: number) => void;
}) {
  const { t, l, count } = useText();
  const version = useVersion(),
    onTime = useOnTime();
  const { totals } = routine;
  const title = t("Every version", "كل نسخة");
  return (
    <section className="raised routine-every">
      <h2 className="mid">{title}</h2>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={title}>
        <table className="ah-table table-pick">
          <thead>
            <tr>
              <th>{t("Version", "النسخة")}</th>
              <th>{t("Done by", "المنفّذ")}</th>
              {measures.map((it) => (
                <th key={it} className="n">
                  {l(MEASURES[it])}
                </th>
              ))}
              <th className="n">{t("On time", "في الموعد")}</th>
              <th className="n">{t("Sent back", "أُعيدت")}</th>
              <th className="n">{t("Tickets", "التذاكر")}</th>
            </tr>
          </thead>
          <tbody>
            {[...routine.versions].reverse().map((one) => {
              const over = isFinished(one),
                time = over ? onTime(one) : null;
              return (
                <tr key={one.number} data-picked={one.number === picked || undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-pressed={one.number === picked}
                      onClick={() => onPick(one.number)}
                    >
                      {version(one.number)}
                    </button>
                  </th>
                  <td>
                    {over ? (
                      <span className="routine-by">
                        <span className="faces">
                          {one.people.slice(0, 4).map((person) => (
                            <Face key={person.id} who={person} size={26} />
                          ))}
                        </span>
                        <span dir="auto">
                          {one.people.length === 1
                            ? one.people[0]!.name
                            : count(
                                one.people.length,
                                ["person", "people"],
                                ["شخص واحد", "شخصان", "أشخاص", "شخصًا"],
                              )}
                        </span>
                      </span>
                    ) : (
                      <Badge tone={one.state === "closed" ? "quiet" : "info"}>
                        {l(VERSION_STATES[one.state])}
                      </Badge>
                    )}
                  </td>
                  {measures.map((it) => (
                    <td key={it} className="n num">
                      {over && isHidden(one, it) ? <HiddenValue /> : said(valueOf(one, it))}
                    </td>
                  ))}
                  <td className="n">
                    {time ? (
                      time.late ? (
                        <span className="ink-warn">{time.text}</span>
                      ) : (
                        t("Yes", "نعم")
                      )
                    ) : (
                      "–"
                    )}
                  </td>
                  <td className="n num">{over ? one.returns : "–"}</td>
                  <td className="n num">{over ? one.tickets : "–"}</td>
                </tr>
              );
            })}
          </tbody>
          {totals.finished > 0 && (
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>
                  {t("Average of finished versions", "متوسط النسخ المكتملة")}
                </th>
                {measures.map((it) => (
                  <td key={it} className="n num">
                    {averageOf(totals, it) === null &&
                    hidesPoints(routine) &&
                    (it === "points" || it === "unit_points") ? (
                      <HiddenValue />
                    ) : (
                      said(averageOf(totals, it))
                    )}
                  </td>
                ))}
                <td className="n num">
                  {totals.with_deadline
                    ? t(
                        `${totals.on_time} of ${totals.with_deadline}`,
                        `${totals.on_time} من ${totals.with_deadline}`,
                      )
                    : "–"}
                </td>
                <td className="n num">{said(eachVersion(totals.returns, totals))}</td>
                <td className="n num">{said(eachVersion(totals.tickets, totals))}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
