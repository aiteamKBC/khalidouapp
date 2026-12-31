import { lastLook, rememberLook } from "../kit/column-look";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ColumnPage, type ColumnData } from "../kit/ColumnPage";
import { useText } from "../kit/i18n";
import { ChevronLeft } from "../kit/icons";
import { Button } from "../kit/kit";
import { columnQuery, joinPages, type ColumnPlace } from "../model/column-page";
import { explain } from "../model/errors";
import type { Card, ColumnPage as Page, ColumnSearch, EmployeeClient, Name } from "../model/types";
import { TaskCard } from "./HouseBoard";
import { useQuietRefresh } from "./useQuietRefresh";

const EVERY = 60_000;
type Read = { key: string; pages: Page[] };

/** One column of a house: this person's own work in it, all of it. */
export function ColumnScreen({
  client,
  me,
  place,
  active,
  changed,
  onSearch,
  onBack,
  onOpen,
  tabs,
}: {
  client: EmployeeClient;
  /** Whose last view is remembered on this device. */
  me: string;
  place: ColumnPlace;
  active: boolean;
  /** Goes up when a task was changed, so the list is read again. */
  changed: number;
  onSearch: (next: ColumnSearch) => void;
  onBack: () => void;
  onOpen: (card: Card, house: Page["house"]) => void;
  tabs: ReactNode;
}) {
  const { t } = useText();
  const { houseId, columnId, search } = place;
  const key = `${houseId}/${columnId}${columnQuery(search)}`;
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<Name | null>(null);
  const [adding, setAdding] = useState(false);
  const ticket = useRef(0);
  const latest = useRef({ read, search });
  useEffect(() => {
    latest.current = { read, search };
  });

  /** `again`: every page on screen, so whoever has scrolled far keeps their place. */
  const load = useCallback(
    async (how: "first" | "again" | "more") => {
      const mine = ++ticket.current;
      const held = latest.current.read?.key === key ? latest.current.read.pages : [];
      const ask = (start: number) => client.column(houseId, columnId, latest.current.search, start);
      setAdding(how === "more");
      try {
        let pages: Page[];
        if (how === "more") {
          const next = held.at(-1)?.next;
          if (next == null) return setAdding(false);
          pages = [...held, await ask(next)];
        } else {
          pages = await Promise.all(
            Array.from({ length: how === "again" ? Math.max(1, held.length) : 1 }, (_, i) =>
              ask(i * (held[0]?.next ?? 0)),
            ),
          );
          // The column may have become shorter meanwhile.
          const end = pages.findIndex((page) => page.next === null);
          if (end >= 0) pages = pages.slice(0, end + 1);
        }
        if (mine !== ticket.current) return;
        setRead({ key, pages });
        setFailure(null);
      } catch (error) {
        if (mine === ticket.current) setFailure(explain(error));
      }
      if (mine === ticket.current) setAdding(false);
    },
    [client, houseId, columnId, key],
  );
  useEffect(() => {
    void load("first");
  }, [load]);
  const counted = useRef(changed);
  useEffect(() => {
    if (counted.current === changed) return;
    counted.current = changed;
    void load("again");
  }, [changed, load]);
  useQuietRefresh(
    () => {
      if (!adding) void load("again");
    },
    EVERY,
    active,
  );

  // Another column's work is never shown under this one's name; another filter's stays until the answer.
  const same =
    read?.key.startsWith(`${houseId}/${columnId}?`) || read?.key === `${houseId}/${columnId}`;
  const last = same ? read?.pages.at(-1) : undefined;
  const data: ColumnData | null = last ? { ...last, cards: joinPages(read!.pages) } : null;
  const look = search.show ?? lastLook(me);
  return (
    <ColumnPage
      data={data}
      search={search}
      look={look}
      onSearch={(next) => {
        if (next.show) rememberLook(me, next.show);
        onSearch(next);
      }}
      more={Boolean(last && last.next !== null && read?.key === key)}
      adding={adding}
      stale={data !== null && read?.key !== key && !failure}
      failure={failure}
      onMore={() => void load("more")}
      onRetry={() => void load(data && read?.key === key ? (adding ? "more" : "again") : "first")}
      onOpen={(card) => last && onOpen(card, last.house)}
      drawCard={(card, open) => <TaskCard card={card} onOpen={open} />}
      back={
        <Button kind="quiet" className="back" icon={<ChevronLeft size={18} />} onClick={onBack}>
          <span>{t("Back to board", "العودة إلى اللوحة")}</span>
        </Button>
      }
      actions={tabs}
    />
  );
}
