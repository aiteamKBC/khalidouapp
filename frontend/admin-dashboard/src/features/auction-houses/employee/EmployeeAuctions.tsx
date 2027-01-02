import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { employeeChapter } from "../guide/content";
import { Guide, HelpButton } from "../guide/Guide";
import { useText } from "../kit/i18n";
import { AuctionRoot, Choice, Toasts, useNotices } from "../kit/kit";
import { explain } from "../model/errors";
import { opensPoints } from "../model/house-notices";
import type {
  EmployeeClient,
  EmployeeStatus,
  Focus,
  Lang,
  MyPoints,
  MyWork as Work,
  Name,
  Offers as OfferList,
  OwnRequests,
  Standing,
} from "../model/types";
import { ReviewScreen } from "../review/ReviewScreen";
import { AskForm, emptyAsk, type AskDraft } from "./AskForm";
import { useColumnAddress, type AddressKind } from "./column-address";
import { AuctionsView } from "./AuctionsView";
import { MyWork } from "./MyWork";
import { NoticeBell, NoticePanel, useHouseNotices } from "./Notices";
import { OfferStrip, Offers } from "./Offers";
import { LeaderboardView, StatisticsView } from "./PerformancePages";
import { PointsPage } from "./PointsPage";
import { RequestLinks, RequestStrip, Requests } from "./Requests";
import { ShareWork, noShareDraft, type ShareDraft } from "./ShareWork";
import { useQuietRefresh } from "./useQuietRefresh";
import { PointsLine } from "./WorkDelivery";

/** What to open, from a notification. `at` makes the same one open again; `type` is the notice's kind. A strike, a
 *  ban or a lifted ban may name no task. */
/** `type` is the kind of a notice, or "ask" for a new request, which may bring the title already typed elsewhere. */
export type OpenRequest = { taskId: string | null; at: number; type?: string; title?: string };

/** The employee's auction-house screens, the same in the portal and in the desktop window. */
export function EmployeeAuctions({
  client,
  lang,
  dark,
  open = null,
  address = "search",
  onInbox,
}: {
  client: EmployeeClient;
  lang: Lang;
  dark: boolean;
  open?: OpenRequest | null;
  /** Where this window keeps the page it is on. */
  address?: AddressKind;
  onInbox?: (area: "test" | "request") => void;
}) {
  return (
    <AuctionRoot lang={lang} dark={dark}>
      <Screens client={client} open={open} address={address} onInbox={onInbox} />
    </AuctionRoot>
  );
}

type View = "work" | "review" | "auctions" | "leaderboard" | "statistics";
/** Screens that belong to My work and stand in its place. */
type Sub = { kind: "share" | "offers" | "points" | "requests" | "ask"; taskId: string | null };
/** How many settled requests the server sends at once. */
const REQUESTS_ON_A_PAGE = 30;
const OFFERS_EVERY = 30_000,
  POINTS_EVERY = 300_000,
  STANDING_EVERY = 60_000;
/** The host keeps its last request while these screens come and go; each one is followed once. */
let followed = 0;

/** The views stay mounted, so a filter, an open auction or a half-written bid survives switching. */
function Screens({
  client: host,
  open,
  address,
  onInbox,
}: {
  client: EmployeeClient;
  open: OpenRequest | null;
  address: AddressKind;
  onInbox?: (area: "test" | "request") => void;
}) {
  const { place, go: goColumn } = useColumnAddress(address);
  const { t, l } = useText();
  const { items, notify, dismiss } = useNotices();
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("work");
  const [sub, setSub] = useState<Sub | null>(null);
  const [auctionId, setAuctionId] = useState<string | null>(null);
  const [wanted, setWanted] = useState<{ taskId: string } | null>(null);
  const [reviewing, setReviewing] = useState<{ taskId: string } | null>(null);
  const [work, setWork] = useState<number | null>(null);
  const [bids, setBids] = useState<number | null>(null);
  const [reviews, setReviews] = useState(0);
  /** There is, or was, work to check here: the tab stays once it has appeared. */
  const [checks, setChecks] = useState(false);
  const [offerCount, setOfferCount] = useState(0);
  const [changed, setChanged] = useState(0);
  const [shareDrafts, setShareDrafts] = useState<Record<string, ShareDraft>>({});
  const [panel, setPanel] = useState(false);
  const [help, setHelp] = useState(false);

  /* ---------- the host's calls, and what opening something also does ---------- */
  const notices = useHouseNotices(host);
  const { taskSeen } = notices;
  const client = useMemo<EmployeeClient>(() => {
    const seen = async (taskId: string) => {
      taskSeen(taskId);
      // Harmless when it fails: the notice only stays unread.
      try {
        await host.seen(taskId);
      } catch {
        /* not shown */
      }
    };
    const opened = new Set<string>();
    return {
      ...host,
      seen,
      async reviews() {
        const queue = await host.reviews();
        if (queue.items.length) setChecks(true);
        return queue;
      },
      async review(taskId) {
        const detail = await host.review(taskId);
        // Once for each state of the work, not at every quiet refresh.
        const state = `${taskId}:${detail.revision}:${detail.state}:${detail.tickets.reduce((sum, one) => sum + one.messages.length, 0)}`;
        if (!opened.has(state)) {
          opened.add(state);
          void seen(taskId);
        }
        return detail;
      },
    };
  }, [host, taskSeen]);
  // Returned work waits for nobody, so only the list itself says that there is something to follow.
  useEffect(() => {
    client.reviews().catch(() => {});
  }, [client]);

  /* ---------- offers and points, beside My work ---------- */
  const [offers, setOffers] = useState<OfferList | null>(null);
  const [offerTrouble, setOfferTrouble] = useState<Name | null>(null);
  const offerTicket = useRef(0);
  const loadOffers = useCallback(async () => {
    const mine = ++offerTicket.current;
    try {
      const fresh = await client.offers();
      if (mine === offerTicket.current) {
        setOffers(fresh);
        setOfferTrouble(null);
      }
    } catch (error) {
      if (mine === offerTicket.current) setOfferTrouble(explain(error));
    }
  }, [client]);
  const showing = sub?.kind;
  useEffect(() => {
    if (showing === "offers") void loadOffers();
  }, [showing, loadOffers]);
  useQuietRefresh(() => void loadOffers(), OFFERS_EVERY, view === "work" && showing === "offers");
  const putOffers = (fresh: OfferList) => {
    offerTicket.current++;
    setOffers(fresh);
    setOfferCount(fresh.waiting);
    setOfferTrouble(null);
    setChanged((n) => n + 1);
  };
  const [focus, setFocus] = useState<Focus | null>(null);
  const onWork = useCallback(
    (fresh: Work) => {
      setFocus(fresh.focus);
      setOfferCount(fresh.offer_count);
      setReviews(fresh.review_count);
      if (fresh.review_count > 0) setChecks(true);
      if (fresh.offer_count > 0) void loadOffers();
    },
    [loadOffers],
  );

  const [mine, setMine] = useState<MyPoints | null>(null);
  const [pointsTrouble, setPointsTrouble] = useState<Name | null>(null);
  const loadPoints = useCallback(() => {
    client.points().then(
      (fresh) => {
        setMine(fresh);
        setPointsTrouble(null);
      },
      (error) => setPointsTrouble(explain(error)),
    );
  }, [client]);
  useEffect(() => loadPoints(), [loadPoints]);
  useQuietRefresh(loadPoints, POINTS_EVERY, view === "work" && (!sub || showing === "points"));

  /* ---------- the reader's own strikes, and which pages are open to them ---------- */
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [strikes, setStrikes] = useState<Standing | null | undefined>();
  const [strikeTrouble, setStrikeTrouble] = useState<Name | null>(null);
  const strikeTicket = useRef(0);
  const loadStrikes = useCallback(() => {
    const mine = ++strikeTicket.current;
    // Only My points says when this fails. A bid is refused by the server whatever is shown here.
    client.status().then(
      (fresh) => {
        if (mine === strikeTicket.current) {
          setStatus(fresh);
          setStrikes(fresh.standing ?? null);
          setStrikeTrouble(null);
        }
      },
      (error) => {
        if (mine === strikeTicket.current) setStrikeTrouble(explain(error));
      },
    );
  }, [client]);
  useEffect(() => loadStrikes(), [loadStrikes]);
  useQuietRefresh(loadStrikes, STANDING_EVERY, view !== "work" || showing === "points");
  const board = status?.leaderboard ?? false,
    statistics = Boolean(status?.statistics || status?.statistics_all);

  /* ---------- work asked for without an auction ---------- */
  const [requests, setRequests] = useState<OwnRequests | null>(null);
  const [requestTrouble, setRequestTrouble] = useState<Name | null>(null);
  const [older, setOlder] = useState(false);
  const [ask, setAsk] = useState<AskDraft>(emptyAsk);
  const requestTicket = useRef(0);
  const loadRequests = useCallback(async () => {
    const mine = ++requestTicket.current;
    try {
      const fresh = await client.requests();
      if (mine === requestTicket.current) {
        setRequests(fresh);
        setRequestTrouble(null);
      }
    } catch (error) {
      if (mine === requestTicket.current) setRequestTrouble(explain(error));
    }
  }, [client]);
  const olderRequests = async () => {
    if (!requests?.next || older) return;
    const mine = ++requestTicket.current;
    setOlder(true);
    try {
      const page = await client.requests(requests.next);
      if (mine === requestTicket.current)
        setRequests(
          (now) => now && { ...now, closed: [...now.closed, ...page.closed], next: page.next },
        );
    } catch (error) {
      notify({
        title: t("Older requests were not loaded", "تعذّر تحميل الطلبات الأقدم"),
        body: l(explain(error)),
        bad: true,
      });
    }
    setOlder(false);
  };
  const asks = status?.requests ?? false;
  useEffect(() => {
    if (asks) void loadRequests();
  }, [asks, loadRequests]);
  // Reading again would fold the older pages away under somebody who is reading them.
  const deep = (requests?.closed.length ?? 0) > REQUESTS_ON_A_PAGE;
  useQuietRefresh(
    () => {
      if (!older && !deep) void loadRequests();
    },
    OFFERS_EVERY,
    asks && view === "work" && (!sub || showing === "requests"),
  );
  const answered = requests
    ? requests.open.filter((one) => one.state === "offered").length
    : (status?.request_count ?? 0);
  // An admin closed the page while it was open.
  const closed =
    status !== null &&
    ((view === "leaderboard" && !board) || (view === "statistics" && !statistics));
  useEffect(() => {
    if (closed) {
      setSub(null);
      setView("work");
    }
  }, [closed]);

  /* ---------- going somewhere ---------- */
  const showWork = (taskId: string) => {
    setSub(null);
    setWanted({ taskId });
    setView("work");
  };
  const showSub = (next: Sub) => {
    setSub(next);
    setView("work");
  };
  const showPoints = () => {
    loadPoints();
    loadStrikes();
    showSub({ kind: "points", taskId: null });
  };
  const trackRequest = async (taskId: string) => {
    await client.setFocus(taskId);
    setChanged((n) => n + 1);
    notify({
      title: t("Task chosen", "اختيرت المهمة"),
      body: t(
        "Your time is linked to this request while you wait for the answer.",
        "يرتبط وقتك بهذا الطلب أثناء انتظار الرد.",
      ),
    });
  };
  const sharing = sub?.kind === "share" ? sub.taskId : null;
  useEffect(() => {
    if (sharing) void client.seen(sharing);
  }, [sharing, client]);
  // A notification may be older than the answer, so the server says where the task is now.
  const asked = useRef(0);
  const go = async (taskId: string | null, type?: string, title?: string) => {
    const turn = ++asked.current;
    if (type === "house_work_check" || type === "house_work_request") {
      onInbox?.(type === "house_work_check" ? "test" : "request");
      return;
    }
    if (type === "ask") {
      if (title) setAsk((now) => ({ ...now, draft: { ...now.draft, title } }));
      return showSub({ kind: "ask", taskId: null });
    }
    // News about one's own strikes or lost work, wherever the task is now.
    if (opensPoints(type)) return showPoints();
    if (!taskId) return;
    try {
      const place = await client.place(taskId);
      if (turn !== asked.current) return;
      if (place.view === "points") {
        void client.seen(taskId);
        showPoints();
      } else if (place.view === "offer") showSub({ kind: "offers", taskId });
      else if (place.view === "request") {
        void loadRequests();
        showSub({ kind: "requests", taskId });
      } else if (place.view === "review") {
        setChecks(true);
        setReviewing({ taskId });
        setView("review");
      } else if (place.view === "work") {
        if (type === "house_share_answered") showSub({ kind: "share", taskId });
        else showWork(taskId);
      } else if (place.view === "auction") {
        setAuctionId(taskId);
        setView("auctions");
      } else {
        notify({
          title: t("This is no longer available to you", "لم يعد هذا متاحًا لك"),
          body: t(
            "It may have gone to someone else, been archived, or closed.",
            "ربما أُسندت المهمة إلى شخص آخر أو أُرشفت أو أُغلق مزادها.",
          ),
        });
      }
    } catch (error) {
      if (turn === asked.current)
        notify({
          title: t("The task was not opened", "تعذّر فتح المهمة"),
          body: l(explain(error)),
          bad: true,
        });
    }
  };
  useEffect(() => {
    if (!open || open.at === followed) return;
    followed = open.at;
    void go(open.taskId, open.type, open.title);
    // Only a new request opens something.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.at, open?.taskId]);

  const choose = useCallback(
    (next: View) => {
      setView(next);
      if (next === "work") setSub(null);
      // My work pressed while on it: from the page of one column back to all of it.
      if (next === "work" && view === "work") goColumn(null, "replace");
      // The tabs sit in each view's own bar, so the one just pressed is now hidden.
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>(`[data-view="${next}"] .view-tabs [aria-pressed="true"]`)
          ?.focus(),
      );
    },
    [view, goColumn],
  );
  const back = () => {
    setSub(null);
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>('[data-view="work"] .view-tabs [aria-pressed="true"]')
        ?.focus(),
    );
  };

  /* ---------- drawing ---------- */
  const tab = (name: string, count: number | null) => (
    <>
      {name}
      {count !== null && count > 0 && <span className="view-count num">{count}</span>}
    </>
  );
  const tabs = (
    <div className="view-tabs">
      {notices.has && (
        <NoticeBell unread={notices.list?.unread_count ?? 0} onOpen={() => setPanel(true)} />
      )}
      <Choice
        label={t("Choose a view", "اختيار القسم")}
        value={view}
        onChange={choose}
        options={[
          { value: "work", label: tab(t("My work", "أعمالي"), work) },
          ...(checks
            ? [{ value: "review" as const, label: tab(t("To review", "للمراجعة"), reviews) }]
            : []),
          { value: "auctions", label: tab(t("Auctions", "المزادات"), bids) },
          ...(board
            ? [{ value: "leaderboard" as const, label: t("Leaderboard", "لوحة الصدارة") }]
            : []),
          ...(statistics
            ? [
                {
                  value: "statistics" as const,
                  label: status?.statistics_all
                    ? t("Statistics", "الإحصائيات")
                    : t("My statistics", "إحصائياتي"),
                },
              ]
            : []),
        ]}
      />
      <HelpButton onOpen={() => setHelp(true)} />
    </div>
  );
  // Where the row of views scrolls, the one that is open is in sight, and the row fades where it goes on.
  useEffect(() => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".view-tabs .choice") ?? [])];
    const mark = (row: HTMLElement) => {
      const hidden = row.scrollWidth - row.clientWidth;
      // In Arabic the row starts at its right end and counts down from zero.
      const left =
        getComputedStyle(row).direction === "rtl" ? hidden + row.scrollLeft : row.scrollLeft;
      const more =
        hidden < 2
          ? ""
          : [left > 1 && "left", left < hidden - 1 && "right"].filter(Boolean).join(" ");
      if (more) row.dataset.more = more;
      else delete row.dataset.more;
    };
    const centre = (row: HTMLElement) => {
      const one = row.querySelector('[aria-pressed="true"]');
      const by = one?.getBoundingClientRect(),
        box = row.getBoundingClientRect();
      if (by?.width) row.scrollLeft += by.left + by.width / 2 - box.left - box.width / 2;
      mark(row);
    };
    const scrolled = (event: Event) => mark(event.currentTarget as HTMLElement);
    const sizes = new ResizeObserver((entries) =>
      entries.forEach((entry) => centre(entry.target as HTMLElement)),
    );
    rows.forEach((row) => {
      sizes.observe(row);
      row.addEventListener("scroll", scrolled, { passive: true });
    });
    return () => {
      sizes.disconnect();
      rows.forEach((row) => row.removeEventListener("scroll", scrolled));
    };
  }, [view, showing, board, statistics, checks, work, reviews, bids]);
  const toasts = <Toasts items={items} onDismiss={dismiss} />;
  const atWork = view === "work" && !sub;
  return (
    <div ref={root}>
      <div data-view="work" hidden={!atWork}>
        <MyWork
          client={client}
          active={atWork}
          wanted={wanted}
          changed={changed}
          tabs={tabs}
          toasts={atWork && toasts}
          notify={notify}
          onCount={setWork}
          onWork={onWork}
          onShare={(taskId) => showSub({ kind: "share", taskId })}
          me={status?.employee_id ?? "me"}
          manages={Boolean(status?.manages)}
          place={place}
          onPlace={goColumn}
          requests={requests?.open}
          onRequest={(taskId) => showSub({ kind: "requests", taskId })}
          above={
            <>
              <PointsLine mine={mine} onOpen={showPoints}>
                {asks && (
                  <RequestLinks
                    list={requests}
                    waiting={answered}
                    onAsk={() => showSub({ kind: "ask", taskId: null })}
                    onOpen={() => showSub({ kind: "requests", taskId: null })}
                  />
                )}
              </PointsLine>
              <RequestStrip
                list={requests}
                onOpen={(taskId) => showSub({ kind: "requests", taskId })}
              />
              <OfferStrip
                offers={offers}
                waiting={offerCount}
                onOpen={(taskId) => showSub({ kind: "offers", taskId })}
              />
            </>
          }
        />
      </div>
      {sub && (
        <div data-view="sub" hidden={view !== "work"}>
          {sub.kind === "points" ? (
            <PointsPage
              openTask={(id) => showWork(id)}
              client={client}
              mine={mine}
              standing={strikes}
              trouble={pointsTrouble ?? strikeTrouble}
              onRetry={() => {
                loadPoints();
                loadStrikes();
              }}
              onBack={back}
              tabs={tabs}
              toasts={view === "work" && toasts}
            />
          ) : sub.kind === "offers" ? (
            <Offers
              client={client}
              offers={offers}
              trouble={offerTrouble}
              taskId={sub.taskId}
              onPick={(taskId) => setSub({ kind: "offers", taskId })}
              onRetry={() => void loadOffers()}
              onAnswered={putOffers}
              onBack={back}
              onWork={showWork}
              tabs={tabs}
              toasts={view === "work" && toasts}
              notify={notify}
            />
          ) : sub.kind === "requests" ? (
            <Requests
              client={client}
              active={view === "work"}
              list={requests}
              older={older}
              trouble={requestTrouble}
              taskId={sub.taskId}
              focus={focus}
              onPick={(taskId) => setSub({ kind: "requests", taskId })}
              onRetry={() => void loadRequests()}
              onOlder={() => void olderRequests()}
              onChanged={() => {
                void loadRequests();
                setChanged((n) => n + 1);
              }}
              onTrack={trackRequest}
              onAsk={() => showSub({ kind: "ask", taskId: null })}
              onBack={back}
              onWork={showWork}
              tabs={tabs}
              toasts={view === "work" && toasts}
              notify={notify}
            />
          ) : sub.kind === "ask" ? (
            <AskForm
              client={client}
              ask={ask}
              onAsk={setAsk}
              onBack={back}
              tabs={tabs}
              toasts={view === "work" && toasts}
              notify={notify}
              onSent={(sent) => {
                setAsk(emptyAsk());
                void loadRequests();
                showSub({ kind: "requests", taskId: sent.task_id });
              }}
            />
          ) : (
            sub.taskId && (
              <ShareWork
                key={sub.taskId}
                client={client}
                taskId={sub.taskId}
                active={view === "work"}
                draft={shareDrafts[sub.taskId] ?? noShareDraft}
                onDraft={(draft) => setShareDrafts((all) => ({ ...all, [sub.taskId!]: draft }))}
                onBack={() => showWork(sub.taskId!)}
                onChanged={() => setChanged((n) => n + 1)}
                tabs={tabs}
                toasts={view === "work" && toasts}
                notify={notify}
              />
            )
          )}
        </div>
      )}
      {checks && (
        <div data-view="review" hidden={view !== "review"}>
          <ReviewScreen
            client={client}
            active={view === "review"}
            wanted={reviewing}
            tabs={tabs}
            notify={notify}
            onCount={setReviews}
          />
          {view === "review" && toasts}
        </div>
      )}
      <div data-view="auctions" hidden={view !== "auctions"}>
        <AuctionsView
          client={client}
          active={view === "auctions"}
          auctionId={auctionId}
          strikes={strikes}
          onBanned={loadStrikes}
          onAuction={setAuctionId}
          onWork={(taskId) => {
            if (taskId) return void go(taskId);
            setChanged((n) => n + 1);
            choose("work");
          }}
          tabs={tabs}
          toasts={view === "auctions" && toasts}
          notify={notify}
          onCount={setBids}
        />
      </div>
      {board && (
        <div data-view="leaderboard" hidden={view !== "leaderboard"}>
          <LeaderboardView
            client={client}
            active={view === "leaderboard"}
            tabs={tabs}
            toasts={toasts}
          />
        </div>
      )}
      {statistics && (
        <div data-view="statistics" hidden={view !== "statistics"}>
          <StatisticsView
            client={client}
            active={view === "statistics"}
            all={status?.statistics_all ?? false}
            tabs={tabs}
            toasts={toasts}
          />
        </div>
      )}
      {help && (
        <Guide
          audience="employee"
          chapter={employeeChapter(view, sub?.kind)}
          onClose={() => setHelp(false)}
        />
      )}
      {panel && (
        <NoticePanel
          notices={notices}
          onClose={() => setPanel(false)}
          onOpen={(notice) => {
            void notices.read({ notice_id: notice.id });
            void go(notice.task_id, notice.type);
          }}
        />
      )}
    </div>
  );
}
