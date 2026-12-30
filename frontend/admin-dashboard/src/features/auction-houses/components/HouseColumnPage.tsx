import { lastLook, rememberLook } from "../kit/column-look";
import { Link, useNavigate } from "@tanstack/react-router";
import { ColumnPage } from "../kit/ColumnPage";
import { useText } from "../kit/i18n";
import { ChevronLeft } from "../kit/icons";
import { joinPages } from "../model/column-page";
import { explain, isMissing } from "../model/messages";
import type { ColumnSearch } from "../model/types";
import { useColumn } from "../queries/houses";
import { useRefreshAuction } from "../queries/tasks";
import { LanguageButton, PageFailed, useAuction } from "./AuctionLayout";
import { AuctionCard } from "./ManagerBoard";
import { TaskPanel } from "./TaskPanel";
import { WorkCard } from "./WorkCard";

/** Everything in one column of a house, for its managers. */
export function HouseColumnPage({
  houseId,
  columnId,
  search,
  taskId,
}: {
  houseId: string;
  columnId: string;
  search: ColumnSearch;
  taskId?: string;
}) {
  const { t } = useText();
  const { status } = useAuction();
  const navigate = useNavigate();
  const refresh = useRefreshAuction();
  const { show: _show, ...wanted } = search;
  const column = useColumn(houseId, columnId, wanted);
  const go = (next: ColumnSearch & { task?: string }, replace: boolean) =>
    navigate({
      to: "/auction-houses/$houseId/column/$columnId",
      params: { houseId, columnId },
      search: next,
      replace,
      resetScroll: false,
    });
  const pages = column.data?.pages;
  const last = pages?.at(-1);
  const cards = pages ? joinPages(pages) : [];
  const back = (
    <Link to="/auction-houses/$houseId" params={{ houseId }} className="btn btn-quiet back">
      <ChevronLeft size={18} />
      <span>{t("Back to board", "العودة إلى اللوحة")}</span>
    </Link>
  );
  if (!last && column.error && isMissing(column.error))
    return (
      <div className="page">
        <h1 className="sr">{t("All work", "كل الأعمال")}</h1>
        <PageFailed error={column.error} onRetry={() => void column.refetch()} />
      </div>
    );
  return (
    <div className="page page-column">
      <ColumnPage
        data={last ? { ...last, cards } : null}
        search={search}
        look={search.show ?? lastLook(status.account_id)}
        onSearch={(next) => {
          if (next.show) rememberLook(status.account_id, next.show);
          void go(next, true);
        }}
        more={column.hasNextPage && !column.isPlaceholderData}
        adding={column.isFetchingNextPage}
        stale={column.isPlaceholderData}
        failure={column.error ? explain(column.error) : null}
        onMore={() => void column.fetchNextPage()}
        onRetry={() => void column.refetch()}
        onOpen={(card) => void go({ ...search, task: card.id }, false)}
        drawCard={(card, open) =>
          card.meaning === "auction" ? (
            <AuctionCard
              card={card}
              soonHours={last?.house.closing_soon_hours ?? 0}
              onOpen={open}
              onEnded={() => refresh(card.id)}
            />
          ) : (
            <WorkCard card={card} onOpen={open} />
          )
        }
        back={back}
        actions={<LanguageButton />}
      />
      {taskId && last && (
        <TaskPanel
          key={taskId}
          house={last.house}
          taskId={taskId}
          card={cards.find((card) => card.id === taskId)}
          onClose={() => void go(search, true)}
        />
      )}
    </div>
  );
}
