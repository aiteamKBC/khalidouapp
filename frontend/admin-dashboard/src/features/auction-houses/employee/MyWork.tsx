import { lastLook } from "../kit/column-look";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HouseSwitch } from "../kit/auction";
import { useText } from "../kit/i18n";
import { ArrowRight, Hammer, Landmark, Monitor, Play, RefreshCw, Send } from "../kit/icons";
import { Bar } from "../kit/hero";
import { Badge, Button, Crest, Empty, Failed, Popup, Skeleton, type Notice } from "../kit/kit";
import { explain } from "../model/errors";
import type {
  Card,
  Column,
  EmployeeClient,
  Focus,
  HouseBadge,
  MyWork as Work,
  Name,
  OwnRequests,
  TaskDetail,
} from "../model/types";
import { emptyHandIn, type HandIn } from "../model/handing-in";
import { countsAfter, type ColumnPlace } from "../model/column-page";
import { cardFrom, columnOf, groupByHouse, isOwnMove, replaceCard } from "../model/work";
import { cairoMinute } from "../model/workday";
import "../kit/workday.css";
import { ColumnScreen } from "./ColumnScreen";
import { HouseBoard, TaskCard } from "./HouseBoard";
import { TaskBody } from "./TaskBody";
import { HandInForm, WorkDelivery } from "./WorkDelivery";
import { useQuietRefresh } from "./useQuietRefresh";

/** The mixed list is the view with no house chosen. */
const ALL = "";
const EVERY = 60_000,
  WHILE_WAITING = 15_000;

const UNKNOWN_HOUSE: HouseBadge = { id: "", name: { en: "", ar: "" }, everyone: true, teams: [] };
type Shown = { id: string; title: string; house: HouseBadge };

/** What the person holds. It stays mounted behind the auctions, so switching back finds it as it was. */
export function MyWork({
  client,
  active,
  wanted,
  changed,
  requests = [],
  onRequest,
  above,
  tabs,
  toasts,
  notify,
  onCount,
  onWork,
  onShare,
  me,
  manages,
  place,
  onPlace,
}: {
  client: EmployeeClient;
  /** This view is the one on screen. */
  active: boolean;
  /** Open this task's panel. A new object asks again. */
  wanted: { taskId: string } | null;
  /** Goes up when another screen changed this work, so it is read again. */
  changed: number;
  /** What they asked for and is not settled yet. Time may be linked to it meanwhile. */
  requests?: OwnRequests["open"];
  onRequest: (taskId: string) => void;
  /** The points and an offered share, shown under the bar. */
  above: ReactNode;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: (notice: Omit<Notice, "id">) => void;
  onCount: (count: number) => void;
  /** Every fresh mixed list, for what the other screens need from it. */
  onWork: (work: Work) => void;
  onShare: (taskId: string) => void;
  me: string;
  /** They run houses without being in one: what to say when there is nothing of their own. */
  manages: boolean;
  /** The column on a page of its own, in place of the board. */
  place: ColumnPlace | null;
  onPlace: (next: ColumnPlace | null, step: "push" | "replace") => void;
}) {
  const { t, l, count } = useText();
  const page = useRef<HTMLDivElement>(null);
  const [views, setViews] = useState<Record<string, Work>>({});
  const [failures, setFailures] = useState<Record<string, Name | null>>({});
  const [chosen, setChosen] = useState(place?.houseId ?? ALL);
  /** Goes up when a task was changed here, for the column's page. */
  const [touched, setTouched] = useState(0);
  const [open, setOpen] = useState<Shown | null>(null);
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [detailFailure, setDetailFailure] = useState<Name | null>(null);
  const [handing, setHanding] = useState(false);
  /** Deliveries being written. They survive closing the panel, and leave when handed in. */
  const [written, setWritten] = useState<Record<string, HandIn>>({});

  const every = views[ALL];
  // The page of a column leads back to its own house's board.
  const placeHouse = place?.houseId;
  useEffect(() => {
    if (placeHouse) setChosen(placeHouse);
  }, [placeHouse]);
  // A house that is gone from the list falls back to the mixed view.
  const houseId = every?.houses.some((one) => one.id === chosen) ? chosen : ALL;
  const view = views[houseId];
  const openId = open?.id ?? null;

  // A deep link loads its column independently of the board. Keep the return
  // target until the right board mounts, even if Back beats the work queries.
  const at = place && `${place.houseId}/${place.columnId}`;
  const wasAt = useRef<string | null>(null);
  useEffect(() => {
    if (at === wasAt.current) return;
    if (at) {
      wasAt.current = at;
      if ((page.current?.getBoundingClientRect().top ?? 0) < 0) page.current?.scrollIntoView();
      page.current?.focus({ preventScroll: true });
      return;
    }
    const before = wasAt.current;
    if (!before) return;
    const fromHouse = before.slice(0, before.indexOf("/"));
    if (!active || openId || chosen !== fromHouse || (every && houseId !== fromHouse)) {
      wasAt.current = null;
      return;
    }
    if (!view) return;
    wasAt.current = null;
    // A user who has already picked another control keeps keyboard focus.
    if (document.activeElement !== document.body && document.activeElement !== page.current) return;
    const column = before.slice(before.indexOf("/") + 1);
    page.current?.querySelector<HTMLElement>(`[data-more="${CSS.escape(column)}"]`)?.focus();
  }, [at, active, openId, chosen, every, houseId, view]);

  /* ---------- reading ---------- */
  // Only the newest answer for each view counts, and a change made here cancels the reads before it.
  const ticket = useRef(0);
  const newest = useRef<Record<string, number>>({});
  const changes = useRef(0);
  const shown = useRef({ houseId, openId });
  useEffect(() => {
    shown.current = { houseId, openId };
  }, [houseId, openId]);

  const load = useCallback(
    async (key: string): Promise<Work | null> => {
      const mine = ++ticket.current;
      newest.current[key] = mine;
      try {
        const fresh = await client.work(key || undefined);
        if (newest.current[key] !== mine) return null;
        setViews((all) => ({ ...all, [key]: fresh }));
        setFailures((all) => ({ ...all, [key]: null }));
        return fresh;
      } catch (error) {
        if (newest.current[key] === mine) setFailures((all) => ({ ...all, [key]: explain(error) }));
        return null;
      }
    },
    [client],
  );

  const loadTask = useCallback(
    async (id: string, quiet = false) => {
      const key = `task:${id}`,
        mine = ++ticket.current;
      newest.current[key] = mine;
      if (!quiet) setDetailFailure(null);
      try {
        const fresh = await client.task(id);
        if (newest.current[key] === mine && shown.current.openId === id) {
          setDetail(fresh);
          setDetailFailure(null);
        }
      } catch (error) {
        if (newest.current[key] === mine && shown.current.openId === id && !quiet)
          setDetailFailure(explain(error));
      }
    },
    [client],
  );

  const refresh = useCallback(async () => {
    const { houseId: house, openId: task } = shown.current;
    const [all] = await Promise.all([
      load(ALL),
      house ? load(house) : null,
      task ? loadTask(task, true) : null,
    ]);
    return all;
  }, [load, loadTask]);

  useEffect(() => {
    void load(ALL);
  }, [load]);
  useEffect(() => {
    if (houseId) void load(houseId);
  }, [houseId, load]);
  useEffect(() => {
    if (openId) void loadTask(openId);
  }, [openId, loadTask]);
  useEffect(() => {
    if (openId) void client.seen(openId);
  }, [openId, client]);
  useEffect(() => {
    if (changed) void refresh();
  }, [changed, refresh]);
  useEffect(() => {
    if (every) onWork(every);
  }, [every, onWork]);

  const waiting = Boolean(every?.focus.pending);
  useQuietRefresh(
    () => {
      if (changes.current === 0) void refresh();
    },
    waiting ? WHILE_WAITING : EVERY,
    active,
  );

  const holding = every?.cards.filter((card) => card.meaning !== "done").length;
  useEffect(() => {
    if (holding !== undefined) onCount(holding);
  }, [holding, onCount]);

  /* ---------- changing ---------- */
  const changing = async <T,>(call: () => Promise<T>): Promise<T> => {
    changes.current++;
    newest.current = {};
    try {
      return await call();
    } finally {
      changes.current--;
      newest.current = {};
    }
  };
  const putCard = (card: Card) =>
    setViews((all) =>
      Object.fromEntries(
        Object.entries(all).map(([key, one]) => {
          const before = one.cards.find((other) => other.id === card.id);
          return [
            key,
            {
              ...one,
              cards: replaceCard(one.cards, card),
              counts: countsAfter(
                one.counts ?? {},
                before && columnOf(before, one.columns)?.id,
                before && columnOf(card, one.columns)?.id,
              ),
            },
          ];
        }),
      ),
    );
  const putFocus = (focus: Focus) =>
    setViews((all) =>
      Object.fromEntries(Object.entries(all).map(([key, one]) => [key, { ...one, focus }])),
    );
  const accept = (fresh: TaskDetail) => {
    newest.current = {};
    putCard(cardFrom(fresh));
    setTouched((n) => n + 1);
    if (shown.current.openId === fresh.id) setDetail(fresh);
  };

  /** The button just used may be gone (Start work, once started); the panel keeps the focus. */
  const keepFocus = () =>
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      page.current
        ?.querySelector<HTMLElement>("dialog .task-actions button, dialog header button")
        ?.focus();
    });
  const moving = useRef(new Set<string>());
  const move = async (card: Card, column: Column, columns: Column[], house: HouseBadge) => {
    if (moving.current.has(card.id)) return;
    moving.current.add(card.id);
    const before = columnOf(card, columns);
    const starting = card.meaning === "held" && column.meaning === "working";
    putCard({ ...card, column_id: column.id, meaning: column.meaning });
    try {
      accept(await changing(() => client.move(card.id, column.id)));
      notify({
        title: starting
          ? t("Work started", "بدأ العمل")
          : t(`Moved to ${l(column.name)}`, `نُقلت إلى ${l(column.name)}`),
        body: card.title,
        house,
      });
    } catch (error) {
      putCard(card);
      notify({
        title: before
          ? t(`The card is back in ${l(before.name)}`, `عادت البطاقة إلى ${l(before.name)}`)
          : t("The card was not moved", "لم تُنقل البطاقة"),
        body: l(explain(error)),
        house,
        bad: true,
      });
    } finally {
      moving.current.delete(card.id);
      keepFocus();
      if (changes.current === 0) void refresh();
    }
  };

  const [switching, setSwitching] = useState(false);
  const choose = async (taskId: string | null) => {
    if (!every || switching) return;
    const before = every.focus;
    setSwitching(true);
    putFocus({ ...before, pending: { task_id: taskId, requested_at: new Date().toISOString() } });
    try {
      await changing(() => client.setFocus(taskId));
      const fresh = await refresh();
      const later = (fresh?.focus ?? before).pending !== null || !fresh;
      notify({
        title: taskId
          ? t("Task chosen", "اختيرت المهمة")
          : t("No task chosen", "اخترت العمل دون مهمة"),
        body: !(fresh?.focus ?? before).tracker_running
          ? t("It takes effect when your tracker is running.", "يسري الاختيار عندما يعمل المتتبّع.")
          : later
            ? t("Your tracker will switch shortly.", "سيتحول المتتبّع خلال لحظات.")
            : t("Your tracker has switched.", "تحوّل المتتبّع بالفعل."),
      });
    } catch (error) {
      putFocus(before);
      notify({
        title: t("Your choice was not saved", "لم يُحفظ اختيارك"),
        body: l(explain(error)),
        bad: true,
      });
    } finally {
      setSwitching(false);
      keepFocus();
    }
  };

  /* ---------- the task panel ---------- */
  const openTask = useCallback(
    (next: Shown) => {
      // The same task again only needs a fresh copy; clearing it would leave the panel loading for ever.
      if (shown.current.openId === next.id) return void refresh();
      setDetail(null);
      setDetailFailure(null);
      setHanding(false);
      setOpen(next);
    },
    [refresh],
  );
  const show = (card: Card, house?: HouseBadge) =>
    openTask({
      id: card.id,
      title: card.title,
      house: house ?? every?.houses.find((one) => one.id === card.house_id) ?? UNKNOWN_HOUSE,
    });
  // Asked for from outside: a notification, or an auction just won, so the list may not hold it yet.
  const answered = useRef(wanted);
  useEffect(() => {
    if (!wanted || answered.current === wanted) return;
    answered.current = wanted;
    openTask({ id: wanted.taskId, title: "", house: UNKNOWN_HOUSE });
    void load(ALL);
  }, [wanted, openTask, load]);
  useEffect(() => {
    if (!active) setOpen(null);
  }, [active]);
  const close = () => {
    const id = openId;
    setOpen(null);
    setDetail(null);
    // A card that changed column was drawn again, so the browser could not return focus to it.
    requestAnimationFrame(() => {
      if (!id || (document.activeElement && document.activeElement !== document.body)) return;
      page.current
        ?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] .card-open`)
        ?.focus();
    });
  };

  /* ---------- drawing ---------- */
  const house = every?.houses.find((one) => one.id === houseId);
  // A house's board may draw only the first cards of a long column.
  const held =
    view &&
    (houseId === ALL
      ? view.cards.length
      : view.columns.reduce(
          (sum, column) =>
            sum + (column.meaning === "auction" ? 0 : (view.counts?.[column.id] ?? 0)),
          0,
        ) || view.cards.length);
  const amount =
    held !== undefined && count(held, ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"]);
  const failure = failures[houseId] ?? failures[ALL];

  let body: ReactNode;
  if (!every || !view) {
    body = failure ? (
      <Failed
        message={l(failure)}
        onRetry={() => {
          setFailures({});
          void refresh();
        }}
      />
    ) : (
      <Loading board={houseId !== ALL} strip={!every} />
    );
  } else if (every.houses.length === 0 && every.cards.length === 0 && manages) {
    body = (
      <Empty
        art="banners"
        title={t("You manage houses and work in none", "أنت تدير دورًا ولا تعمل في أي منها")}
      >
        {t(
          "Open the houses you run with Manage houses. Tasks given to you would appear here.",
          "افتح الدور التي تديرها من «إدارة الدور». وأي مهمة تُسند إليك ستظهر هنا.",
        )}
      </Empty>
    );
  } else if (every.houses.length === 0 && every.cards.length === 0) {
    body = (
      <Empty
        art="banners"
        title={t("You are not in an auction house yet", "لست في أي دار مزادات بعد")}
      >
        {t(
          "Ask your manager to add your team to a house. Your tasks from it will appear here.",
          "اطلب من مديرك إضافة فريقك إلى دار، وستظهر مهامك منها هنا.",
        )}
      </Empty>
    );
  } else if (view.cards.length === 0) {
    body = house ? (
      <Empty
        art="flag"
        title={t("You hold no work in this house", "ليس لديك عمل في هذه الدار")}
        action={
          <Button kind="solid" onClick={() => setChosen(ALL)}>
            {t("Show all my work", "اعرض كل أعمالي")}
          </Button>
        }
      >
        {t(
          "When a manager gives you a task here, it appears on this board.",
          "عندما يسند إليك مدير مهمة هنا ستظهر على هذه اللوحة.",
        )}
      </Empty>
    ) : (
      <Empty
        art="flag"
        title={t("You hold no work right now", "ليس لديك عمل الآن")}
        action={
          <Button icon={<RefreshCw size={16} />} onClick={() => void refresh()}>
            {t("Check again", "تحقق مرة أخرى")}
          </Button>
        }
      >
        {t(
          "When a manager gives you a task it appears here. Until then your tracker counts your time without one.",
          "عندما يسند إليك مدير مهمة ستظهر هنا. وحتى ذلك الحين يحتسب المتتبّع وقتك دون مهمة.",
        )}
      </Empty>
    );
  } else if (house) {
    // Auctions have their own screen; a column that can never hold this person's work only takes room.
    const columns = view.columns.filter((column) => column.meaning !== "auction");
    body = (
      <HouseBoard
        columns={columns}
        counts={view.counts ?? {}}
        cards={view.cards}
        onOpen={(card) => show(card)}
        onColumn={(column) =>
          onPlace(
            { houseId: house.id, columnId: column.id, search: { show: lastLook(me) } },
            "push",
          )
        }
        onMove={(card, column) => void move(card, column, columns, house)}
        onRefused={(reason) =>
          notify({
            title: t("The card stays where it is", "بقيت البطاقة في مكانها"),
            body: reason,
            house,
          })
        }
      />
    );
  } else {
    body = groupByHouse(every.houses, view.cards).map((group) => (
      <div
        key={group.house.id}
        className="work-group"
        role="group"
        aria-label={l(group.house.name)}
      >
        <h2>
          <Crest house={group.house} size={24} />
          <span dir="auto">{l(group.house.name)}</span>
          <small>
            {count(group.cards.length, ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"])}
          </small>
        </h2>
        <div className="work-cards">
          {/* Every card here is this person's own, so the holder's face would only repeat itself. */}
          {group.cards.map((card) => (
            <TaskCard
              key={card.id}
              card={{ ...card, holder: null }}
              house={group.house}
              onOpen={() => show(card)}
            />
          ))}
        </div>
      </div>
    ));
  }

  return (
    <div className={`page my-work${place ? " page-column" : ""}`} ref={page} tabIndex={-1}>
      {place ? (
        <ColumnScreen
          key={`${place.houseId}/${place.columnId}`}
          client={client}
          me={me}
          place={place}
          active={active}
          changed={touched + changed}
          onSearch={(search) => onPlace({ ...place, search }, "replace")}
          onBack={() => onPlace(null, "replace")}
          onOpen={show}
          tabs={tabs}
        />
      ) : (
        <>
          <Bar
            {...(house ? { house } : { icon: <Landmark size={24} /> })}
            title={house ? l(house.name) : t("My work", "أعمالي")}
            fact={house && amount ? t(`My work, ${amount}`, `أعمالي، ${amount}`) : amount}
          >
            {every && (
              <HouseSwitch houses={every.houses} value={houseId} onChange={setChosen} least={1} />
            )}
            {tabs}
          </Bar>
          {above}
          {every && <MineToday cards={every.cards} houseId={houseId} open={show} />}
          {every && (every.houses.length + every.cards.length > 0 || every.focus.last_task) && (
            <Now
              work={every}
              requests={requests}
              onRequest={onRequest}
              busy={switching}
              onChoose={(id) => void choose(id)}
              onOpen={show}
            />
          )}
          {view && failure && (
            <p className="work-stale" role="status">
              {t(
                "This could not be refreshed. You are seeing the last copy.",
                "تعذّر التحديث. ما تراه هو آخر نسخة.",
              )}
              <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={() => void refresh()}>
                {t("Try again", "حاول مرة أخرى")}
              </Button>
            </p>
          )}
          {body}
        </>
      )}
      {open ? (
        // The panel is a modal dialog, and anything outside it is covered, so results are shown inside.
        <Popup
          title={(detail?.title ?? open.title) || t("Task", "المهمة")}
          house={detail?.house ?? open.house}
          onClose={close}
        >
          {detail && every ? (
            <TaskBody
              key={detail.id}
              task={detail}
              calls={client}
              onChange={accept}
              notify={notify}
              actions={
                <Steps
                  task={detail}
                  focus={every.focus}
                  busy={switching}
                  handing={handing}
                  onHandIn={() => setHanding(true)}
                  onMove={(column) =>
                    void move(cardFrom(detail), column, detail.columns, detail.house)
                  }
                  onTrack={() => void choose(detail.id)}
                />
              }
            >
              {handing && detail.can.hand_in && (
                <HandInForm
                  task={detail}
                  client={client}
                  notify={notify}
                  draft={written[detail.id] ?? emptyHandIn()}
                  onDraft={(draft) => setWritten((all) => ({ ...all, [detail.id]: draft }))}
                  onStale={() => void loadTask(detail.id, true)}
                  onShare={() => onShare(detail.id)}
                  onClose={() => {
                    setHanding(false);
                    keepFocus();
                  }}
                  onDone={(fresh) => {
                    setWritten(({ [fresh.id]: _sent, ...rest }) => rest);
                    setHanding(false);
                    accept(fresh);
                    keepFocus();
                    void refresh();
                  }}
                />
              )}
              <WorkDelivery
                task={detail}
                client={client}
                notify={notify}
                onChange={accept}
                onStale={() => void loadTask(detail.id, true)}
                onShare={() => onShare(detail.id)}
              />
            </TaskBody>
          ) : detailFailure ? (
            <Failed message={l(detailFailure)} onRetry={() => void loadTask(open.id)} />
          ) : (
            <PanelLoading />
          )}
          {toasts}
        </Popup>
      ) : (
        toasts
      )}
    </div>
  );
}

/** What the tracker is linked to, and the one control that changes it. */
function Now({
  work,
  requests,
  busy,
  onChoose,
  onOpen,
  onRequest,
}: {
  work: Work;
  requests: OwnRequests["open"];
  busy: boolean;
  onRequest: (taskId: string) => void;
  onChoose: (id: string | null) => void;
  onOpen: (card: Card) => void;
}) {
  const { t, l } = useText();
  const { focus } = work;
  const value = focus.pending ? focus.pending.task_id : focus.current_task_id;
  const card = work.cards.find((one) => one.id === value);
  const groups = groupByHouse(
    work.houses,
    work.cards.filter((one) => isOwnMove(one.meaning)),
  );
  // Offered, never chosen for them: only this click selects it.
  const last = focus.last_task;
  const offered = value === null && !focus.pending ? last : null;
  const request = requests.find((one) => one.task_id === value);
  const asked = requests.filter((one) => one.track || one === request);
  const listed =
    value === null ||
    Boolean(request) ||
    groups.some((group) => group.cards.some((one) => one.id === value));
  const note = !focus.tracker_running
    ? focus.pending
      ? t(
          "Your choice is saved, but the tracker is not running. Start it in the desktop app.",
          "حُفظ اختيارك، لكن المتتبّع لا يعمل. شغّله من تطبيق الكمبيوتر.",
        )
      : t(
          "No time is being counted. Start the tracker in the desktop app.",
          "لا يُحتسب أي وقت الآن. شغّل المتتبّع من تطبيق الكمبيوتر.",
        )
    : focus.pending
      ? t("Your tracker will switch shortly.", "سيتحول المتتبّع خلال لحظات.")
      : request
        ? t(
            "Your time is linked to this request while you wait.",
            "يرتبط وقتك بهذا الطلب أثناء الانتظار.",
          )
        : value
          ? t("Your time is linked to this task.", "وقتك مرتبط بهذه المهمة.")
          : t("Your time is counted with or without a task.", "يُحتسب وقتك بمهمة أو دون مهمة.");
  return (
    <div
      className={`now-strip${focus.tracker_running ? "" : " is-off"}`}
      role="group"
      aria-label={t("Working on this now", "أعمل على هذا الآن")}
    >
      <label htmlFor="ah-now">
        <Hammer size={18} />
        {t("Working on this now", "أعمل على هذا الآن")}
      </label>
      <select
        id="ah-now"
        className="input"
        value={value ?? ""}
        aria-describedby="ah-now-note"
        aria-busy={busy}
        onChange={(event) => onChoose(event.target.value || null)}
      >
        <option value="">{t("No task", "دون مهمة")}</option>
        {!listed && (
          <option value={value ?? ""} disabled>
            {card?.title ??
              (last?.id === value ? last?.title : undefined) ??
              t("A task that is no longer on your list", "مهمة لم تعد في قائمتك")}
          </option>
        )}
        {groups.map((group) => (
          <optgroup key={group.house.id} label={l(group.house.name)}>
            {group.cards.map((one) => (
              <option key={one.id} value={one.id}>
                {one.title}
              </option>
            ))}
          </optgroup>
        ))}
        {asked.length > 0 && (
          <optgroup label={t("Requests not agreed yet", "طلبات لم يُتفق عليها بعد")}>
            {asked.map((one) => (
              <option key={one.task_id} value={one.task_id}>
                {one.title}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {card && (
        <Button
          kind="quiet"
          aria-label={t(`Open the task: ${card.title}`, `افتح المهمة: ${card.title}`)}
          onClick={() => onOpen(card)}
        >
          {t("Open", "افتح")}
          <ArrowRight size={15} className="flip" />
        </Button>
      )}
      {request && (
        <Button
          kind="quiet"
          aria-label={t(`Open the request: ${request.title}`, `افتح الطلب: ${request.title}`)}
          onClick={() => onRequest(request.task_id)}
        >
          {t("Open", "افتح")}
          <ArrowRight size={15} className="flip" />
        </Button>
      )}
      {offered && (
        <Button
          kind="solid"
          className="now-last"
          icon={<Play size={15} />}
          aria-disabled={busy}
          title={offered.title}
          onClick={() => {
            if (!busy) onChoose(offered.id);
          }}
        >
          <span>
            <span className="now-last-name">
              {t("Continue on ", "متابعة العمل على ")}
              <bdi>{offered.title}</bdi>
            </span>
            {offered.house && <small dir="auto">{l(offered.house)}</small>}
          </span>
        </Button>
      )}
      <p id="ah-now-note" role="status">
        <Badge tone={focus.tracker_running ? "good" : "warn"} icon={<Monitor size={13} />}>
          {focus.tracker_running
            ? t("Tracker running", "المتتبّع يعمل")
            : t("Tracker not running", "المتتبّع لا يعمل")}
        </Badge>
        <span>{note}</span>
      </p>
    </div>
  );
}

/** Everything dragging does, by touch or keyboard, and the link to the tracker. */
function Steps({
  task,
  focus,
  busy,
  handing,
  onHandIn,
  onMove,
  onTrack,
}: {
  task: TaskDetail;
  focus: Focus;
  busy: boolean;
  handing: boolean;
  onHandIn: () => void;
  onMove: (column: Column) => void;
  onTrack: () => void;
}) {
  const { t, l } = useText();
  const here = columnOf(task, task.columns);
  const mine = task.columns.filter((column) => isOwnMove(column.meaning) && column.id !== here?.id);
  const start =
    task.meaning === "held" ? mine.find((column) => column.meaning === "working") : undefined;
  const unfinished = task.dependencies.some((one) => !one.done);
  const asked = focus.pending
    ? focus.pending.task_id === task.id
    : focus.current_task_id === task.id;
  return (
    <>
      {task.can.move && start && (
        <Button kind="solid" icon={<Hammer size={17} />} onClick={() => onMove(start)}>
          {t("Start work", "ابدأ العمل")}
        </Button>
      )}
      {task.can.hand_in && !handing && (
        <Button
          kind={start && task.can.move ? "plain" : "solid"}
          icon={<Send size={16} />}
          onClick={onHandIn}
        >
          {task.delivery.state === "returned"
            ? t("Hand in again", "أعد التسليم")
            : t("Hand in the work", "سلّم العمل")}
        </Button>
      )}
      {asked ? (
        <Badge tone="good" icon={<Monitor size={14} />}>
          {!focus.tracker_running
            ? t("Chosen for your tracker", "مختارة للمتتبّع")
            : focus.pending
              ? t("Your tracker will switch to this shortly", "سيتحول المتتبّع إليها خلال لحظات")
              : t("You are working on this now", "تعمل على هذه المهمة الآن")}
        </Badge>
      ) : (
        task.can.track && (
          <Button icon={<Monitor size={17} />} aria-disabled={busy} onClick={onTrack}>
            {t("Working on this now", "أعمل على هذا الآن")}
          </Button>
        )
      )}
      {task.can.move &&
        mine
          .filter((column) => column !== start)
          .map((column) => (
            <Button key={column.id} kind="quiet" onClick={() => onMove(column)}>
              {t(`Move to ${l(column.name)}`, `انقل إلى ${l(column.name)}`)}
            </Button>
          ))}
      {task.mine?.role !== "helper" && task.meaning === "held" && !task.blocked && unfinished && (
        <p className="hint">
          {t(
            "You can start when the tasks it waits for are finished.",
            "يمكنك البدء عند اكتمال المهام التي تنتظرها.",
          )}
        </p>
      )}
    </>
  );
}

/* ---------- loading, in the real layout ---------- */
function Loading({ board, strip }: { board: boolean; strip: boolean }) {
  const { t } = useText();
  const card = (key: number) => (
    <div key={key} className="card card-loading">
      <Skeleton style={{ height: 34, width: "calc(100% + 20px)", borderRadius: 0 }} />
      <Skeleton style={{ width: "80%" }} />
      <Skeleton style={{ width: 64, height: 36 }} />
      <Skeleton style={{ width: "100%", height: 8 }} />
      <Skeleton style={{ width: "50%" }} />
    </div>
  );
  return (
    <div className="work-loading" aria-busy="true" role="status">
      <span className="sr">{t("Loading your work", "جارٍ تحميل أعمالك")}</span>
      {strip && <Skeleton style={{ height: 52, borderRadius: 14 }} />}
      {board ? (
        <div className="board">
          {[0, 1, 2].map((key) => (
            <div
              key={key}
              className="column"
              data-meaning={(["held", "working", "submitted"] as const)[key]}
            >
              <Skeleton style={{ height: 48, marginInline: -8, borderRadius: "16px 16px 0 0" }} />
              {card(0)}
            </div>
          ))}
        </div>
      ) : (
        <>
          <Skeleton style={{ width: 210, height: 24 }} />
          <div className="work-cards">{[0, 1, 2, 3].map(card)}</div>
        </>
      )}
    </div>
  );
}
function PanelLoading() {
  const { t } = useText();
  return (
    <div className="task-body" aria-busy="true" role="status">
      <span className="sr">{t("Loading the task", "جارٍ تحميل المهمة")}</span>
      <div className="facts">
        {[92, 70, 110, 84].map((width) => (
          <span key={width} className="task-fact-loading">
            <Skeleton style={{ width: 60, height: 11 }} />
            <Skeleton style={{ width, height: 18 }} />
          </span>
        ))}
      </div>
      <Skeleton style={{ width: 150, height: 42, borderRadius: 9 }} />
      <Skeleton style={{ width: "95%" }} />
      <Skeleton style={{ width: "70%" }} />
      <Skeleton style={{ height: 40 }} />
      <Skeleton style={{ height: 40 }} />
    </div>
  );
}

function MineToday({
  cards,
  houseId,
  open,
}: {
  cards: Card[];
  houseId: string;
  open: (x: Card) => void;
}) {
  const { t } = useText();
  const now = cairoMinute(new Date());
  const day = now.slice(0, 10);
  const due = cards.filter(
    (c) =>
      (!houseId || houseId === c.house_id) &&
      isOwnMove(c.meaning) &&
      (c.blocked || c.open_tickets > 0 || (c.deadline && c.deadline <= day)),
  );
  if (!due.length) return null;
  return (
    <details className="kh-agenda">
      <summary className="kh-head">
        <strong>
          {t("My day", "مطلوب مني اليوم")} · {due.length}
        </strong>
        <span>{t("Deadlines, blockers and tickets", "مواعيد التسليم والعوائق والملاحظات")}</span>
        <b>⌄</b>
      </summary>
      <div className="kh-body">
        {due.map((c) => {
          const late = Boolean(c.deadline && c.deadline + "T" + (c.deadline_time || "23:59") < now);
          return (
            <button type="button" key={c.id} className="kh-line" onClick={() => open(c)}>
              <b dir="auto">{c.title}</b>
              <span>
                {c.blocked ? t("Blocked", "متوقفة") : c.open_tickets ? t("Ticket", "ملاحظة") : ""}
              </span>
              <span dir="ltr">
                {c.deadline} {c.deadline_time}
              </span>
              <span data-late={late}>{late ? t("Overdue", "متأخرة") : t("Open", "فتح")} ↗</span>
            </button>
          );
        })}
      </div>
    </details>
  );
}
