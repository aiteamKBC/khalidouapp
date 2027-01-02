import { currentMonth } from "../model/plan";
import { HistoryTable, MonthPicker } from "../kit/WorkHistory";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bar, Count } from "../kit/hero";
import { useText } from "../kit/i18n";
import { CalendarDays, ChevronLeft, Coins, Hourglass, RefreshCw, Trophy } from "../kit/icons";
import { Button, Crest, Failed, Skeleton } from "../kit/kit";
import { exact } from "../model/helper-shares";
import { change, monthName, shiftMonth } from "../model/performance";
import type { EmployeeClient, MyPoints, Name, Standing } from "../model/types";
import { Delta, Tile } from "../performance/parts";
import { PointHistory } from "./PointHistory";
import { StandingNote } from "./StandingNote";
import "./employee.css";

/** The reader's own balance and strikes. News about a strike, a ban or work taken back opens this. */
export function PointsPage({
  openTask,
  client,
  mine,
  standing,
  trouble,
  onRetry,
  onBack,
  tabs,
  toasts,
}: {
  openTask: (id: string) => void;
  client: EmployeeClient;
  mine: MyPoints | null;
  /** Undefined until they are read. */
  standing: Standing | null | undefined;
  trouble: Name | null;
  onRetry: () => void;
  onBack: () => void;
  tabs: ReactNode;
  toasts: ReactNode;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div
      className="page points-page"
      ref={page}
      tabIndex={-1}
      role="group"
      aria-label={t("My points", "نقاطي")}
    >
      <Bar
        icon={<Coins size={24} />}
        title={t("My points", "نقاطي")}
        back={
          <Button
            kind="quiet"
            className="back"
            aria-label={t("Back to my work", "العودة إلى أعمالي")}
            icon={<ChevronLeft size={18} />}
            onClick={onBack}
          >
            <span>{t("My work", "أعمالي")}</span>
          </Button>
        }
      >
        {tabs}
      </Bar>
      {mine && trouble && (
        <p className="work-stale" role="status">
          {standing === undefined
            ? t("Any strikes you have could not be loaded.", "تعذّر تحميل إنذاراتك إن وُجدت.")
            : t(
                "This could not be refreshed. You are seeing the last copy.",
                "تعذّر التحديث. ما تراه هو آخر نسخة.",
              )}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      {mine ? (
        <p className="balance">
          <Count value={mine.balance} />
          <span>{t("points in your balance", "نقطة في رصيدك")}</span>
          <small>
            {t(
              "Recognition only. Points never change attendance, hours or pay.",
              "تقدير فقط. لا تؤثر النقاط في الحضور أو الساعات أو الراتب.",
            )}
          </small>
        </p>
      ) : (
        !trouble && (
          <div className="balance" role="status" aria-busy="true">
            <span className="sr">{t("Loading your points", "جارٍ تحميل نقاطك")}</span>
            <Skeleton style={{ width: 190, height: 96, borderRadius: 16 }} />
          </div>
        )
      )}
      <StandingNote key={standing?.banned_since ?? "open"} standing={standing ?? null} at="page" />
      {mine ? (
        <>
          <Figures mine={mine} />
          <Houses mine={mine} />
          <MyHistory client={client} openTask={openTask} />
          <PointHistory client={client} version={mine} />
        </>
      ) : (
        trouble && <Failed message={l(trouble)} onRetry={onRetry} />
      )}
      {toasts}
    </div>
  );
}

function Figures({ mine: { month, this_month, last_month, pending, best } }: { mine: MyPoints }) {
  const { t, lang } = useText();
  const past = monthName(shiftMonth(month, -1), lang, true);
  return (
    <div className="tiles">
      <Tile
        icon={<CalendarDays size={20} />}
        label={t("This month", "هذا الشهر")}
        value={this_month}
      >
        {last_month !== null && (
          <Delta by={change(this_month, last_month)} than={t(`from ${past}`, `عن ${past}`)} />
        )}
      </Tile>
      <Tile
        icon={<Hourglass size={20} />}
        label={t("Waiting for acceptance", "بانتظار القبول")}
        value={pending}
      >
        <small>{t("Added when the work is accepted", "تُضاف عند قبول العمل")}</small>
      </Tile>
      <Tile
        icon={<Trophy size={20} />}
        label={t("Best month", "أفضل شهر")}
        value={best ? best.points : "–"}
      >
        <small>
          {best
            ? monthName(best.month, lang)
            : t("Appears with your first points", "يظهر مع أول نقاطك")}
        </small>
      </Tile>
    </div>
  );
}

function Houses({ mine }: { mine: MyPoints }) {
  const { t, l } = useText();
  const houses = mine.houses.filter((one) => one.points || one.pending);
  if (!houses.length) return null;
  return (
    <div className="raised house-points" role="group" aria-label={t("By house", "حسب الدار")}>
      <h2 className="mid">{t("By house", "حسب الدار")}</h2>
      <ul>
        {houses.map(({ house, points, pending }) => (
          <li key={house.id}>
            <Crest house={house} size={38} />
            <strong dir="auto">{l(house.name)}</strong>
            <span>
              <b className="num">{exact(points)}</b> {t(points === 1 ? "point" : "points", "نقطة")}
            </span>
            {pending > 0 && (
              <small>
                {t(`${exact(pending)} waiting for acceptance`, `${exact(pending)} بانتظار القبول`)}
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MyHistory({
  client,
  openTask,
}: {
  client: EmployeeClient;
  openTask: (id: string) => void;
}) {
  const { t } = useText();
  const [offset, page] = useState(0);
  const [month, change] = useState(currentMonth);
  const [data, show] = useState<import("../model/plan").WorkHistory | null>(null);
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    show(null);
    fail(false);
    client.workHistory(offset, month).then(
      (answer) => {
        if (live) show(answer);
      },
      () => {
        if (live) fail(true);
      },
    );
    return () => {
      live = false;
    };
  }, [client, offset, attempt, month]);
  if (error)
    return (
      <button type="button" onClick={() => retry((n) => n + 1)}>
        {t("Retry task history", "إعادة تحميل المهام")}
      </button>
    );
  return data ? (
    <>
      <MonthPicker
        value={month}
        onChange={(v) => {
          page(0);
          change(v);
        }}
        ar={t("en", "ar") === "ar"}
      />
      <HistoryTable
        data={data}
        page={page}
        offset={offset}
        ar={t("en", "ar") === "ar"}
        link={(id, title) => (
          <button type="button" onClick={() => openTask(id)}>
            {title}
          </button>
        )}
      />
    </>
  ) : (
    <p role="status">{t("Loading history…", "جاري تحميل السجل…")}</p>
  );
}
