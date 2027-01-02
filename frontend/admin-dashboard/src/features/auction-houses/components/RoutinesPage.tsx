import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Plus, Repeat2 } from "../kit/icons";
import { Badge, Button, Empty, Skeleton } from "../kit/kit";
import { figure } from "../kit/lots";
import { HiddenValue, Standard, usePublished } from "../kit/routines";
import {
  averageOf,
  firstMeasure,
  hidesPoints,
  isBulk,
  isFinished,
  VERSION_STATES,
} from "../model/routines";
import type { Routine } from "../model/types";
import { useRoutines } from "../queries/routines";
import { LanguageButton, PageFailed } from "./AuctionLayout";

/** Every routine task of one house, each with its latest versions side by side. */
export function RoutinesPage({ houseId }: { houseId: string }) {
  const { t, l } = useText();
  const list = useRoutines(houseId);
  const house = list.data?.pages[0]?.house;
  // A page read again can repeat a routine that moved to the front meanwhile.
  const items = [
    ...new Map(
      (list.data?.pages ?? []).flatMap((page) => page.items).map((one) => [one.id, one]),
    ).values(),
  ];
  return (
    <div className="page page-routine" aria-busy={list.isPending}>
      <Bar
        house={house}
        title={t("Routine tasks", "المهام المتكررة")}
        fact={house && <bdi>{l(house.name)}</bdi>}
        back={
          <Link to="/auction-houses/$houseId" params={{ houseId }} className="btn btn-quiet back">
            <ChevronLeft size={18} />
            <span>{t("Board", "اللوحة")}</span>
          </Link>
        }
      >
        <LanguageButton />
      </Bar>
      {items.length > 0 ? (
        <>
          <ul className="routine-list">
            {items.map((one) => (
              <li key={one.id} className="raised">
                <RoutineCard routine={one} />
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="row mid">
              <Button
                aria-disabled={list.isFetchingNextPage}
                onClick={() => {
                  if (!list.isFetchingNextPage) void list.fetchNextPage();
                }}
              >
                {list.isFetchingNextPage
                  ? t("Loading", "جارٍ التحميل")
                  : t("Show more routine tasks", "اعرض المزيد من المهام المتكررة")}
              </Button>
            </div>
          )}
          {list.isFetchNextPageError && (
            <p className="field-error mid" role="alert">
              {t("The rest could not be loaded. Try again.", "تعذّر تحميل البقية. حاول مرة أخرى.")}
            </p>
          )}
        </>
      ) : list.data ? (
        <Empty
          art="banners"
          title={t("No routine tasks yet", "لا توجد مهام متكررة بعد")}
          action={
            <Link
              reloadDocument
              to="/auction-houses/$houseId/new"
              params={{ houseId }}
              className="btn btn-solid"
            >
              <Plus size={17} />
              {t("New task", "مهمة جديدة")}
            </Link>
          }
        >
          {t(
            "When the same task comes back every week or month, make it a routine: switch it on at the end of a new task, or open a task on the board. Each time you publish it again it becomes a new version, and its results stay together.",
            "إذا كانت المهمة تعود كل أسبوع أو شهر فاجعلها متكررة: فعّل ذلك في نهاية نموذج المهمة الجديدة، أو افتح مهمة من اللوحة. كل نشر جديد يصبح نسخة، وتبقى نتائجها معًا.",
          )}
        </Empty>
      ) : list.isPending ? (
        <Waiting />
      ) : (
        <PageFailed error={list.error} onRetry={() => void list.refetch()} />
      )}
    </div>
  );
}

function RoutineCard({ routine }: { routine: Routine }) {
  const { t, l } = useText();
  const published = usePublished();
  const { totals, versions } = routine;
  const last = versions.at(-1);
  const bulk = isBulk(routine);
  const average = averageOf(totals, bulk ? "unit_points" : "points");
  const params = { routineId: routine.id };
  return (
    <>
      <Link to="/auction-houses/routines/$routineId" params={params} className="routine-open">
        <h2 dir="auto">{l(routine.name)}</h2>
        {last && (
          <p>
            {isFinished(last)
              ? t(
                  `Version ${last.number} was published ${published(last.published_at)}`,
                  `نُشرت النسخة ${last.number} في ${published(last.published_at)}`,
                )
              : `${t(`Version ${last.number}`, `النسخة ${last.number}`)}: ${l(VERSION_STATES[last.state])}`}
          </p>
        )}
      </Link>
      <Standard low routine={routine} measure={firstMeasure(routine)} />
      <dl className="routine-facts">
        <div>
          <dt>{t("Versions", "النسخ")}</dt>
          <dd className="num">{last?.number ?? 0}</dd>
        </div>
        <div>
          <dt>
            {bulk
              ? t("Average points each", "متوسط نقاط الوحدة")
              : t("Average points", "متوسط النقاط")}
          </dt>
          {average === null && hidesPoints(routine) ? (
            <dd className="is-hidden">
              <HiddenValue />
            </dd>
          ) : (
            <dd className="num">{average === null ? "–" : figure(average)}</dd>
          )}
        </div>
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
      </dl>
      <div className="row">
        {!routine.active ? (
          <Badge>{t("Stopped", "متوقفة")}</Badge>
        ) : (
          routine.can.publish && (
            <Link
              to="/auction-houses/routines/$routineId/publish"
              params={params}
              className="btn btn-solid"
            >
              <Repeat2 size={17} />
              {t(`Publish version ${routine.next_number}`, `انشر النسخة ${routine.next_number}`)}
            </Link>
          )
        )}
        <Link
          to="/auction-houses/routines/$routineId"
          params={params}
          className="btn btn-plain"
          aria-label={t(`See results of ${l(routine.name)}`, `اعرض نتائج ${l(routine.name)}`)}
        >
          {t("See results", "اعرض النتائج")}
        </Link>
      </div>
    </>
  );
}

function Waiting() {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the routine tasks", "جارٍ تحميل المهام المتكررة")}
      </p>
      <ul className="routine-list" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <li key={i} className="raised">
            <Skeleton style={{ width: "62%", height: 24, justifySelf: "center" }} />
            <Skeleton style={{ height: 106 }} />
            <Skeleton style={{ height: 56 }} />
            <Skeleton style={{ width: 190, height: 44, justifySelf: "center" }} />
          </li>
        ))}
      </ul>
    </>
  );
}
