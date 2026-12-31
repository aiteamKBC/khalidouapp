import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HouseSwitch } from "../kit/auction";
import { useText } from "../kit/i18n";
import { Gavel, RefreshCw } from "../kit/icons";
import { Bar } from "../kit/hero";
import { Button, Empty, Failed, type Notice } from "../kit/kit";
import {
  bidFrom,
  housesOf,
  inHouse,
  isGone,
  openToBid,
  refusal,
  skewOf,
  soonestFirst,
  standing,
  withLot,
  type Draft,
  type Refusal,
} from "../model/auctions";
import { explain, toHouseError } from "../model/errors";
import type { AuctionDetail, Auctions, EmployeeClient, Name, Standing } from "../model/types";
import { AuctionPage } from "./AuctionPage";
import { LotCard, LotSkeleton, PastLot } from "./LotCard";
import { StandingNote } from "./StandingNote";
import { useBidDrafts } from "./useBidDrafts";
import { useQuietRefresh } from "./useQuietRefresh";

const EVERY = 60_000,
  PAST_SHOWN = 8;
/** An answer with the correction for this computer's clock, taken when it arrived. */
type Timed<T> = { answer: T; skew: number };
const timed = <T extends { server_time: string }>(answer: T): Timed<T> => ({
  answer,
  skew: skewOf(answer.server_time),
});
type Trouble = { id: string; text: Name; gone: boolean };

/** Open auctions, the reader's past bids, and one auction with its bid. */
export function AuctionsView({
  client,
  active,
  auctionId,
  strikes,
  onBanned,
  onAuction,
  onWork,
  tabs,
  toasts,
  notify,
  onCount,
}: {
  client: EmployeeClient;
  active: boolean;
  auctionId: string | null;
  /** The reader's own strikes. Undefined until they are read. */
  strikes: Standing | null | undefined;
  /** An auction says that a ban holds, and the strikes read earlier do not. */
  onBanned: () => void;
  onAuction: (taskId: string | null) => void;
  /** Null: the work itself has other tasks, one for each piece they won. */
  onWork: (taskId: string | null) => void;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: (notice: Omit<Notice, "id">) => void;
  onCount: (count: number) => void;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<Timed<Auctions> | null>(null);
  const [listTrouble, setListTrouble] = useState<Name | null>(null);
  const [one, setOne] = useState<Timed<AuctionDetail> | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [filter, setFilter] = useState("");
  const [allPast, setAllPast] = useState(false);
  const { drafts, restored, change, forget, follow } = useBidDrafts();
  const [sending, setSending] = useState<string | null>(null);
  /** The bid sent a moment ago: only that one is seen being sealed. */
  const [sealed, setSealed] = useState<string | null>(null);

  /* ---------- reading ---------- */
  // Only the newest answer counts, and a bid sent from here cancels the reads before it.
  const ticket = useRef({ list: 0, one: 0 });
  const shown = useRef(auctionId);
  const busy = useRef(false);
  useEffect(() => {
    shown.current = auctionId;
  }, [auctionId]);

  const loadList = useCallback(async () => {
    const mine = ++ticket.current.list;
    try {
      const fresh = timed(await client.auctions());
      if (mine === ticket.current.list) {
        setList(fresh);
        setListTrouble(null);
      }
    } catch (error) {
      if (mine === ticket.current.list) setListTrouble(explain(error));
    }
  }, [client]);
  const loadOne = useCallback(
    async (id: string) => {
      const mine = ++ticket.current.one;
      try {
        const fresh = timed(await client.auction(id));
        if (mine === ticket.current.one) {
          setOne(fresh);
          setTrouble(null);
          follow(fresh.answer);
        }
      } catch (error) {
        if (mine !== ticket.current.one) return;
        setTrouble({ id, text: explain(error), gone: isGone(error) });
        if (isGone(error)) forget(id);
      }
    },
    [client, follow, forget],
  );
  const refresh = useCallback(() => {
    if (busy.current) return;
    void loadList();
    if (shown.current) void loadOne(shown.current);
  }, [loadList, loadOne]);
  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    if (auctionId) void loadOne(auctionId);
  }, [auctionId, loadOne]);
  useEffect(() => {
    if (auctionId && active) void client.seen(auctionId);
  }, [auctionId, active, client]);
  useQuietRefresh(refresh, EVERY, active);

  // A clock reached zero: what it means shows at once, and the server's answer follows. The wait is spread
  // out so that a whole house does not ask in the same second.
  const [, redraw] = useState(0);
  const soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(soon.current), []);
  const onZero = useCallback(() => {
    redraw((n) => n + 1);
    clearTimeout(soon.current);
    soon.current = setTimeout(refresh, 1000 + Math.random() * 2000);
  }, [refresh]);

  const now = Date.now() + (list?.skew ?? 0);
  const waiting = list && openToBid(list.answer, now);
  useEffect(() => {
    if (waiting !== null) onCount(waiting);
  }, [waiting, onCount]);

  const banned = strikes === undefined ? null : Boolean(strikes?.banned_since);
  const held = Boolean(
    one &&
    one.answer.task_id === auctionId &&
    standing(one.answer, Date.now() + one.skew) === "banned",
  );
  useEffect(() => {
    if (held && !banned) onBanned();
  }, [held, banned, onBanned]);

  /* ---------- moving between the list and one auction ---------- */
  useEffect(() => {
    if (!auctionId || !active) return;
    page.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView({ block: "start" });
  }, [auctionId, active]);
  const back = () => {
    const id = auctionId;
    onAuction(null);
    setSealed(null);
    if (id)
      requestAnimationFrame(() =>
        page.current
          ?.querySelector<HTMLElement>(`[data-lot="${CSS.escape(id)}"] .lot-open`)
          ?.focus(),
      );
  };

  /* ---------- bidding ---------- */
  const accept = (fresh: AuctionDetail) => {
    ticket.current.one++;
    ticket.current.list++;
    follow(fresh);
    if (shown.current === fresh.task_id) {
      setOne(timed(fresh));
      setTrouble(null);
    }
    setList((old) => old && { ...old, answer: withLot(old.answer, fresh) });
  };
  /** Null when the bid stands. The draft is kept until then. */
  const send = async (lot: AuctionDetail, draft: Draft): Promise<Refusal | null> => {
    if (busy.current) return null;
    const id = lot.task_id;
    busy.current = true;
    setSending(id);
    let answer: AuctionDetail | null = null,
      refused: Refusal | null = null,
      gone: Trouble | null = null;
    try {
      answer = await client.sendBid(id, bidFrom(draft, lot), draft.files);
    } catch (error) {
      refused = refusal(error, lot);
      // The bid may have arrived and only the answer been lost, or the auction may have changed meanwhile.
      try {
        answer = await client.auction(id);
      } catch (again) {
        if (isGone(again))
          gone = {
            id,
            text: explain(toHouseError(error).code.startsWith("NETWORK") ? again : error),
            gone: true,
          };
      }
      if (answer?.my_bid?.state === "sent") refused = null;
    }
    busy.current = false;
    setSending(null);
    if (answer) accept(answer);
    if (gone) forget(id);
    if (gone && shown.current === id) {
      ticket.current.one++;
      setTrouble(gone);
    }
    if (!refused) {
      forget(id);
      setSealed(id);
    }
    // The form shows a refusal itself, unless it is out of sight or the auction no longer takes a bid.
    const formGone =
      refused && answer && standing(answer, Date.now() + skewOf(answer.server_time)) !== "bid";
    if (formGone || shown.current !== id || !page.current?.offsetParent) {
      notify(
        refused
          ? {
              title: t("Your bid was not sent", "لم يُرسل عرضك"),
              body: `${lot.title}: ${l(refused.text)}`,
              house: lot.house,
              bad: true,
            }
          : { title: t("Your bid is sealed", "أُغلق عرضك"), body: lot.title, house: lot.house },
      );
    }
    void loadList();
    return refused;
  };
  const withdraw = async (lot: AuctionDetail): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    let done = false;
    try {
      accept(await client.withdrawBid(lot.task_id));
      done = true;
      notify({ title: t("Your bid is withdrawn", "سُحب عرضك"), body: lot.title, house: lot.house });
    } catch (error) {
      notify({
        title: t("Your bid was not withdrawn", "لم يُسحب عرضك"),
        body: l(explain(error)),
        house: lot.house,
        bad: true,
      });
    }
    busy.current = false;
    refresh();
    return done;
  };

  /* ---------- drawing ---------- */
  if (auctionId) {
    const detail = one?.answer.task_id === auctionId ? one : null;
    const lot =
      detail?.answer ??
      [...(list?.answer.open ?? []), ...(list?.answer.past ?? [])].find(
        (each) => each.task_id === auctionId,
      ) ??
      null;
    return (
      <div
        key="one"
        className="page auction-page"
        ref={page}
        tabIndex={-1}
        role="group"
        aria-label={lot?.title ?? t("Auction", "المزاد")}
      >
        <AuctionPage
          key={auctionId}
          lot={lot}
          detail={detail?.answer ?? null}
          skew={detail?.skew ?? list?.skew ?? 0}
          client={client}
          notify={notify}
          trouble={trouble?.id === auctionId ? trouble : null}
          onRetry={() => {
            setTrouble(null);
            void loadOne(auctionId);
          }}
          draft={drafts[auctionId]}
          onDraft={(draft) => {
            if (detail) change(detail.answer, draft);
          }}
          restored={restored.has(auctionId)}
          onDiscard={() => forget(auctionId)}
          sending={sending === auctionId}
          blocked={sending !== null && sending !== auctionId}
          justSealed={sealed === auctionId}
          strikes={strikes ?? null}
          onSend={send}
          onWithdraw={withdraw}
          onBack={back}
          onWork={onWork}
          onZero={onZero}
          tabs={tabs}
        />
        {toasts}
      </div>
    );
  }

  const houses = list ? housesOf(list.answer) : [];
  // A house that is gone from the list falls back to all of them.
  const houseId = houses.some((house) => house.id === filter) ? filter : "";
  const open = list ? soonestFirst(inHouse(list.answer.open, houseId)) : [];
  const past = list ? inHouse(list.answer.past, houseId) : [];
  const again = (
    <Button icon={<RefreshCw size={16} />} onClick={refresh}>
      {t("Check again", "تحقق من جديد")}
    </Button>
  );
  return (
    <div key="all" className="page auctions-page" ref={page} tabIndex={-1}>
      <Bar
        icon={<Gavel size={24} />}
        title={t("Auctions", "المزادات")}
        fact={
          list && open.length > 0
            ? t(
                `${open.length} open, closing soonest first`,
                `${open.length} مفتوح، الأقرب إغلاقًا أولًا`,
              )
            : undefined
        }
      >
        <HouseSwitch houses={houses} value={houseId} onChange={setFilter} />
        {tabs}
      </Bar>
      {list && listTrouble && (
        <p className="work-stale" role="status">
          {t(
            "This could not be refreshed. You are seeing the last copy.",
            "تعذّر التحديث. ما تراه هو آخر نسخة.",
          )}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={refresh}>
            {t("Try again", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      <StandingNote standing={strikes ?? null} at="strip" />
      {!list ? (
        listTrouble ? (
          <Failed
            message={l(listTrouble)}
            onRetry={() => {
              setListTrouble(null);
              refresh();
            }}
          />
        ) : (
          <div className="lots" aria-busy="true" role="status">
            <span className="sr">{t("Loading auctions", "جارٍ تحميل المزادات")}</span>
            {[0, 1, 2].map((key) => (
              <LotSkeleton key={key} />
            ))}
          </div>
        )
      ) : open.length > 0 ? (
        <div className="lots" role="group" aria-label={t("Open auctions", "المزادات المفتوحة")}>
          {open.map((lot) => (
            <LotCard
              key={lot.task_id}
              lot={lot}
              now={now}
              skew={list.skew}
              banned={banned}
              onOpen={() => onAuction(lot.task_id)}
              onZero={onZero}
            />
          ))}
        </div>
      ) : list.answer.houses.length === 0 && past.length === 0 ? (
        <Empty
          art="banners"
          title={t("You are not in an auction house yet", "لست في أي دار مزادات بعد")}
        >
          {t(
            "Ask your manager to add your team to a house. Tasks you can bid on will appear here.",
            "إضافة فريقك إلى دار تتم من خلال مديرك. بعدها تظهر هنا المهام المتاحة للتقديم.",
          )}
        </Empty>
      ) : houseId && list.answer.open.length > 0 ? (
        <Empty
          art="gavel"
          title={t("No open auction in this house", "لا يوجد مزاد مفتوح في هذه الدار")}
          action={
            <Button kind="solid" onClick={() => setFilter("")}>
              {t("Show all my houses", "عرض كل دوري")}
            </Button>
          }
        >
          {t("Other houses have tasks open for bids now.", "في دور أخرى مهام مفتوحة للعروض الآن.")}
        </Empty>
      ) : (
        <Empty
          art="gavel"
          title={t("No auction is open for you", "لا يوجد مزاد مفتوح لك الآن")}
          action={again}
        >
          {t(
            "When a manager publishes a task you can bid on, you get a notification and it appears here.",
            "عند نشر مهمة يمكنك التقديم عليها يصلك إشعار وتظهر هنا.",
          )}
        </Empty>
      )}
      {past.length > 0 && (
        <div className="past" role="group" aria-labelledby="ah-past">
          <h2 id="ah-past">{t("Your past bids", "عروضك السابقة")}</h2>
          <ul className="past-bids">
            {(allPast ? past : past.slice(0, PAST_SHOWN)).map((lot) => (
              <PastLot
                key={`${lot.task_id}${lot.opens_at}`}
                lot={lot}
                now={now}
                onOpen={() => onAuction(lot.task_id)}
              />
            ))}
          </ul>
          {!allPast && past.length > PAST_SHOWN && (
            <Button kind="quiet" onClick={() => setAllPast(true)}>
              {t(`Show all ${past.length}`, `عرض الكل (${past.length})`)}
            </Button>
          )}
        </div>
      )}
      {toasts}
    </div>
  );
}
