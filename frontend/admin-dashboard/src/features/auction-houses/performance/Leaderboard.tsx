import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Count, Hero, calm } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronDown, ChevronUp, Download, Minus } from "../kit/icons";
import { Button, Face, Failed, Skeleton, Who } from "../kit/kit";
import { figure } from "../kit/lots";
import { monthName, shownRows, stepsOf, type Asked, type Step } from "../model/performance";
import { csvName, leaderboardCsv } from "../model/statistics-csv";
import type { LeaderRow, Leaderboard as Board } from "../model/types";
import { saveCsv } from "./save-csv";
import {
  Confetti,
  Crown,
  Delta,
  Medal,
  Periods,
  Stale,
  Wreath,
  type Chosen,
  type Loaded,
} from "./parts";

const MOST = 20;

/** Who earned the most, for the dashboard, the portal and the tracker. Mount it when the page opens: the stage rises
 *  once for each time it does, and never for another month, another house or a refresh. */
export function Leaderboard({
  data: board,
  trouble,
  busy,
  onRetry,
  exportable = false,
  top,
  ...chosen
}: Loaded<Board> & Chosen & { exportable?: boolean; top?: ReactNode }) {
  const { t, l, lang } = useText();
  const [all, setAll] = useState(false);
  const rows = board?.rows ?? [];
  const period: Asked | null = board?.period ?? null;
  const when =
    period === null ? "" : period === "all" ? t("all time", "كل الأوقات") : monthName(period, lang);
  const first = rows.filter((row) => row.place === 1).map((row) => row.person.name);
  const leads =
    first.length === 0
      ? null
      : first.length <= 2
        ? first.join(t(" and ", " و"))
        : t(`${first.length} people`, `عددهم ${first.length}`);
  const { top: shown, own } = shownRows(rows, board?.me ?? null, all ? rows.length : MOST);
  const line = (row: LeaderRow) => (
    <Row
      key={row.person.id}
      row={row}
      me={row.person.id === board?.me}
      allTime={period === "all"}
    />
  );
  return (
    <div className="page leaderboard-page" aria-busy={busy || (!board && !trouble)}>
      <Hero
        stage
        top={top}
        title={t("Leaderboard", "لوحة الصدارة")}
        sub={
          leads ? (
            <>
              {t(`First place, ${when}: `, `المركز الأول، ${when}: `)}
              <bdi>{leads}</bdi>
            </>
          ) : board ? (
            t(`No points yet, ${when}`, `لا نقاط بعد، ${when}`)
          ) : (
            "\u00a0"
          )
        }
      >
        <Periods {...chosen} info={board} houses={board?.houses ?? []} />
        {exportable && (
          <div className="row statistics-actions">
            <Button
              icon={<Download size={16} />}
              disabled={!board || busy || rows.length === 0}
              onClick={() =>
                board &&
                saveCsv(
                  leaderboardCsv(rows, lang),
                  csvName(
                    board.period,
                    board.houses.find((one) => one.id === board.house_id) ?? null,
                    lang,
                    "leaderboard",
                  ),
                )
              }
            >
              {t("Export CSV", "تصدير CSV")}
            </Button>
          </div>
        )}
        <Stage board={board} busy={busy} failed={trouble !== null} />
      </Hero>
      {trouble &&
        (board ? (
          <Stale trouble={trouble} onRetry={onRetry} />
        ) : (
          <Failed message={l(trouble)} onRetry={onRetry} />
        ))}
      {!board && !trouble && (
        <div className="ranking" role="status">
          <span className="sr">{t("Loading the leaderboard", "جارٍ تحميل لوحة الصدارة")}</span>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} style={{ height: 64, borderRadius: 14 }} />
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <ol
          className={`ranking${busy ? " is-waiting" : ""}`}
          aria-label={t("Full ranking", "الترتيب الكامل")}
        >
          {shown.map(line)}
          {own && (
            <>
              <li className="ranking-gap" aria-hidden="true">
                …
              </li>
              {line(own)}
            </>
          )}
        </ol>
      )}
      {!all && rows.length > MOST && (
        <Button className="ranking-more" onClick={() => setAll(true)}>
          {t(`Show all ${rows.length} people`, `عرض الكل (${rows.length})`)}
        </Button>
      )}
      {board && board.house_id === null && board.left_out > 0 && <LeftOut count={board.left_out} />}
    </div>
  );
}

function LeftOut({ count: houses }: { count: number }) {
  const { t, count } = useText();
  return (
    <p className="hint mid left-out">
      {t(
        houses === 1
          ? "One house keeps its leaderboard private, so its points are not counted here."
          : `${houses} houses keep their leaderboards private, so their points are not counted here.`,
        `لا تدخل في هذا الترتيب نقاط ${count(houses, ["", ""], ["دار واحدة جعلت لوحتها خاصة", "دارين جعلتا لوحتيهما خاصتين", "دور جعلت لوحاتها خاصة", "دارًا جعلت لوحاتها خاصة"])}.`,
      )}
    </p>
  );
}

/* ---------- the stage ---------- */
/** Second place on the start side, first in the middle, third on the end side. */
const seat = (step: Step) => (step.place === 1 ? 2 : step.place === 2 ? 1 : 3);

function Stage({ board, busy, failed }: { board: Board | null; busy: boolean; failed: boolean }) {
  const { t, lang } = useText();
  const [opening, setOpening] = useState(() => !calm());
  // What the page opened with. Anything else on the stage came later, and stands there at once.
  const opened = useRef<string | null>(null);
  const shown = board && `${board.period}|${board.house_id}`;
  if (shown && opened.current === null) opened.current = shown;
  const rising = opening && shown === opened.current;
  useEffect(() => {
    if (!shown || !opening) return;
    if (shown !== opened.current) return setOpening(false);
    const done = setTimeout(() => setOpening(false), 5000);
    return () => clearTimeout(done);
  }, [shown, opening]);

  if (!board && failed) return null;
  const steps = stepsOf(board?.rows ?? []).sort((a, b) => seat(a) - seat(b));
  const empty = steps.length === 0;
  return (
    <div
      className={`arena${rising ? " is-opening" : ""}${busy ? " is-waiting" : ""}${empty ? " is-empty" : ""}`}
    >
      {rising && !empty && <Confetti />}
      {empty ? (
        <>
          {board && (
            <p className="arena-empty">
              {board.period === board.now
                ? t(
                    "The stage is free. Points appear here when finished work is accepted.",
                    "المنصة في انتظار الفائزين. تظهر النقاط هنا عند قبول العمل المكتمل.",
                  )
                : board.period === "all"
                  ? t(
                      "No work has been accepted yet. Points appear here when it is.",
                      "لم يُقبل أي عمل بعد. تظهر النقاط هنا عند قبوله.",
                    )
                  : t(
                      `No work was accepted in ${monthName(board.period, lang)}.`,
                      `لم يُقبل أي عمل في ${monthName(board.period, lang)}.`,
                    )}
            </p>
          )}
          <div className="podium" aria-hidden="true">
            {([2, 1, 3] as const).map((place) => (
              <div key={place} className={`place-${place}`}>
                <div className="plinth">{board && <b className="num">{place}</b>}</div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <ol
          className="podium"
          data-steps={steps.length}
          aria-label={t("The first three places", "المراكز الثلاثة الأولى")}
        >
          {steps.map((step) => (
            <Plinth
              key={step.place}
              step={step}
              top={Math.max(...steps.map((one) => one.points))}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

/** The height of a column follows the points. */
function Plinth({ step: { place, points, rows }, top }: { step: Step; top: number }) {
  const { t, count } = useText();
  const faces = rows.slice(0, 3),
    named = rows.length <= 3 ? rows : rows.slice(0, 2),
    rest = rows.length - named.length;
  return (
    <li
      className={`place-${place}`}
      style={
        {
          "--i": [2, 1, 0][place - 1],
          "--h": top > 0 ? Math.max(0, points / top) : 1,
        } as CSSProperties
      }
    >
      <span className="sr">{t(`Place ${place}`, `المركز ${place}`)}</span>
      <span className={`winner${faces.length > 1 ? " is-shared" : ""}`}>
        {place === 1 && (
          <>
            <Crown />
            {faces.length === 1 && <Wreath />}
          </>
        )}
        {faces.map((row) => (
          <Face
            key={row.person.id}
            who={row.person}
            size={faces.length > 2 ? 48 : faces.length > 1 ? 58 : place === 1 ? 84 : 66}
          />
        ))}
      </span>
      <strong className="winner-names">
        {named.map((row) => (
          <span key={row.person.id} dir="auto">
            {row.person.name}
          </span>
        ))}
        {rest > 0 && (
          <span>
            {t(
              `and ${rest} more`,
              `و${count(rest, ["", ""], ["شخص آخر", "شخصان آخران", "آخرين", "آخرين"])}`,
            )}
          </span>
        )}
      </strong>
      <div className="plinth" style={{ "--n": figure(points).length } as CSSProperties}>
        <Medal place={place} size={place === 1 ? 50 : 42} />
        <b>
          <Count value={points} />
        </b>
        <small>
          {t(points === 1 ? "point" : "points", "نقطة")}
          {rows.length > 1 && t(" each", " لكل شخص")}
        </small>
      </div>
    </li>
  );
}

/* ---------- the ranking ---------- */
function Row({ row, me, allTime }: { row: LeaderRow; me: boolean; allTime: boolean }) {
  const { t, l, count } = useText();
  const { moved, gain } = row;
  const steps = Math.abs(moved ?? 0);
  const said =
    moved === null
      ? ""
      : moved === 0
        ? t("Same place as the month before", "المركز نفسه في الشهر السابق")
        : moved > 0
          ? t(
              `Up ${count(steps, ["place", "places"], ["", "", "", ""])}`,
              `صعود ${count(steps, ["", ""], ["مركز واحد", "مركزين", "مراكز", "مركزًا"])}`,
            )
          : t(
              `Down ${count(steps, ["place", "places"], ["", "", "", ""])}`,
              `هبوط ${count(steps, ["", ""], ["مركز واحد", "مركزين", "مراكز", "مركزًا"])}`,
            );
  return (
    <li
      data-place={row.place <= 3 ? row.place : undefined}
      className={me ? "is-me" : ""}
      aria-current={me || undefined}
    >
      <span className="rank num">
        <span className="sr">{t("Place ", "المركز ")}</span>
        {row.place}
      </span>
      {moved !== null ? (
        <span className={`moved ${moved > 0 ? "is-up" : moved < 0 ? "is-down" : ""}`} title={said}>
          {moved === 0 ? (
            <Minus size={14} />
          ) : moved > 0 ? (
            <ChevronUp size={16} />
          ) : (
            <ChevronDown size={16} />
          )}
          {moved !== 0 && (
            <span className="num" aria-hidden="true">
              {steps}
            </span>
          )}
          <span className="sr">{said}</span>
        </span>
      ) : (
        <span className="moved is-new">{!allTime && gain !== null && t("New", "جديد")}</span>
      )}
      <Who who={row.person} sub={me ? t("You", "أنت") : row.team && l(row.team)} />
      <Spark values={row.trend} />
      <span className="ranking-gain">{gain !== null && <Delta by={gain} />}</span>
      <strong className="rank-score">
        <span className="num">{figure(row.points)}</span>
        <span className="sr"> {t("points", "نقطة")}</span>
      </strong>
    </li>
  );
}

/** Six months at a glance, ending with the month on the page. */
function Spark({ values }: { values: number[] }) {
  const { t, lang } = useText();
  const W = 120,
    H = 34,
    most = Math.max(...values, 0) || 1;
  const x = (i: number) => {
    const at = 5 + (i / Math.max(1, values.length - 1)) * (W - 10);
    return lang === "ar" ? W - at : at;
  };
  const y = (value: number) => H - 5 - (value / most) * (H - 11);
  const line = values.map((value, i) => `${i ? "L" : "M"}${x(i)} ${y(value)}`).join(" ");
  const last = values.length - 1;
  return (
    <svg
      className="spark"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={t(
        `Six months: ${values.map(figure).join(", ")}`,
        `ستة أشهر: ${values.map(figure).join("، ")}`,
      )}
    >
      {last >= 0 && (
        <>
          <path d={`${line} L${x(last)} ${H} L${x(0)} ${H}Z`} className="spark-area" />
          <path d={line} className="spark-line" />
          <circle cx={x(last)} cy={y(values[last]!)} r="4" className="spark-dot" />
        </>
      )}
    </svg>
  );
}
