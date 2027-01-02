import { lastLook } from "../kit/column-look";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Plus, Repeat2, Settings2 } from "../kit/icons";
import { Badge, Crest, Empty, Skeleton } from "../kit/kit";
import type { HouseCard } from "../model/types";
import { useBoard, useHouses } from "../queries/houses";
import { useRefreshAuction } from "../queries/tasks";
import { PageFailed, LanguageButton, useAuction } from "./AuctionLayout";
import { Workday } from "./Workday";
import { ManagerBoard } from "./ManagerBoard";
import { RequestsLink } from "./RequestsPage";
import { ReviewsLink } from "./ReviewsPage";
import { PerformanceLinks } from "./performance-links";
import { useTeamsLine } from "./teams-line";
import { TaskPanel } from "./TaskPanel";

/** One house at work: who it belongs to in one line, then its columns. */
export function HouseBoardPage({ houseId, taskId }: { houseId: string; taskId?: string }) {
  const { t, l } = useText();
  const { notify, status } = useAuction();
  const navigate = useNavigate();
  const board = useBoard(houseId);
  const refresh = useRefreshAuction();
  const house = board.data?.house;
  const cards = board.data?.cards ?? [];
  const show = (task?: string) =>
    navigate({
      to: "/auction-houses/$houseId",
      params: { houseId },
      search: task ? { task } : {},
      replace: !task,
      resetScroll: false,
    });
  const newTask = (
    <Link
      reloadDocument
      to="/auction-houses/$houseId/new"
      params={{ houseId }}
      className="btn btn-solid"
    >
      <Plus size={17} />
      {t("New task", "مهمة جديدة")}
    </Link>
  );
  const usable = house?.can_manage && house.status === "active";
  return (
    <div className="page page-board" aria-busy={board.isPending}>
      <Bar
        house={house}
        title={house ? l(house.name) : t("House", "الدار")}
        back={<HouseSwitch houseId={houseId} />}
        fact={house && <HouseFact house={house} />}
      >
        {house?.status === "archived" && <Badge>{t("Archived", "مؤرشفة")}</Badge>}
        {usable && newTask}
        {house?.can_manage && (
          <Link
            to="/auction-houses/$houseId/routines"
            params={{ houseId }}
            className="btn btn-plain bar-short"
            title={t("Routine tasks", "المهام المتكررة")}
          >
            <Repeat2 size={16} />
            <span>{t("Routine tasks", "المهام المتكررة")}</span>
          </Link>
        )}
        <RequestsLink />
        <ReviewsLink />
        <PerformanceLinks house={houseId} />
        {house?.can_manage && (
          <Link
            to="/auction-houses/settings"
            search={{ house: houseId }}
            className="btn btn-plain bar-short"
            title={t("Settings", "الإعدادات")}
          >
            <Settings2 size={16} />
            <span>{t("Settings", "الإعدادات")}</span>
          </Link>
        )}
        <LanguageButton />
      </Bar>
      {board.data && house && <Workday key={houseId} id={houseId} show={show} />}
      {board.data && house ? (
        cards.length ? (
          <ManagerBoard
            columns={board.data.columns}
            counts={board.data.counts}
            onColumn={(column) =>
              void navigate({
                to: "/auction-houses/$houseId/column/$columnId",
                params: { houseId, columnId: column.id },
                search: { show: lastLook(status.account_id) },
              })
            }
            cards={cards}
            soonHours={house.closing_soon_hours}
            onOpen={(card) => void show(card.id)}
            onEnded={(card) => refresh(card.id)}
            onStay={(body) =>
              notify({
                title: t("The card stays where it is", "بقيت البطاقة في مكانها"),
                body,
                house,
              })
            }
          />
        ) : (
          <Empty
            art="scroll"
            title={t("Nothing on this board yet", "لا توجد مهام على هذه اللوحة بعد")}
            action={usable ? newTask : undefined}
          >
            {usable
              ? t(
                  "Publish a task for bids, or give one to a person. It appears here and moves across as the work goes on.",
                  "انشر مهمة للعروض أو أسندها لأحد الأعضاء، وستظهر هنا وتنتقل بين الأعمدة مع تقدّم العمل.",
                )
              : t(
                  "This house is archived, so it takes no new tasks.",
                  "هذه الدار مؤرشفة ولا تستقبل مهام جديدة.",
                )}
          </Empty>
        )
      ) : board.isPending ? (
        <BoardWaiting />
      ) : (
        <PageFailed error={board.error} onRetry={() => void board.refetch()} />
      )}
      {taskId && house && (
        <TaskPanel
          key={taskId}
          house={house}
          taskId={taskId}
          card={cards.find((card) => card.id === taskId)}
          onClose={() => void show()}
        />
      )}
    </div>
  );
}

function HouseFact({ house }: { house: HouseCard }) {
  const { t } = useText();
  const managers = house.managers.map((person) => person.name).join(t(", ", "، "));
  const text = [useTeamsLine(house), managers && t(`Managed by ${managers}`, `يديرها ${managers}`)]
    .filter(Boolean)
    .join(". ");
  return <span title={text}>{text}</span>;
}

/** A few houses are crests; many are a list. One house needs only the way back. */
export function HouseSwitch({ houseId }: { houseId: string }) {
  const { t, l } = useText();
  const navigate = useNavigate();
  const houses = useHouses().data?.houses ?? [];
  const open = (id: string) =>
    void navigate({ to: "/auction-houses/$houseId", params: { houseId: id } });
  const known = houses.some((house) => house.id === houseId);
  return (
    <>
      <Link to="/auction-houses" className="btn btn-quiet back">
        <ChevronLeft size={18} />
        <span>{t("Houses", "الدور")}</span>
      </Link>
      {houses.length > 1 && houses.length <= 5 ? (
        <nav className="house-switch" aria-label={t("Switch house", "تبديل الدار")}>
          {houses.map((house) => (
            <button
              key={house.id}
              type="button"
              aria-pressed={house.id === houseId}
              title={l(house.name)}
              aria-label={l(house.name)}
              onClick={() => open(house.id)}
            >
              <Crest house={house} size={24} rim="#fff" />
            </button>
          ))}
        </nav>
      ) : (
        houses.length > 5 && (
          <select
            className="bar-select"
            aria-label={t("Switch house", "تبديل الدار")}
            value={known ? houseId : ""}
            onChange={(event) => open(event.target.value)}
          >
            {!known && (
              <option value="" disabled>
                {t("Another house", "دار أخرى")}
              </option>
            )}
            {houses.map((house) => (
              <option key={house.id} value={house.id}>
                {l(house.name)}
              </option>
            ))}
          </select>
        )
      )}
    </>
  );
}

function BoardWaiting() {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the board", "جارٍ تحميل اللوحة")}
      </p>
      <div className="board is-waiting" aria-hidden="true">
        {[2, 3, 1, 1, 1].map((cards, i) => (
          <section key={i} className="column">
            <h2>
              <span />
              <Skeleton style={{ width: "60%", justifySelf: "center" }} />
              <span />
            </h2>
            {Array.from({ length: cards }, (_, k) => (
              <div key={k} className="card is-bare">
                <Skeleton style={{ width: "80%" }} />
                <Skeleton style={{ width: 54, height: 34 }} />
                <Skeleton style={{ width: "56%" }} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
