import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Clock,
  Monitor,
  Paperclip,
  RefreshCw,
  Send,
  Undo2,
} from "../kit/icons";
import {
  Badge,
  Button,
  Crest,
  Empty,
  Face,
  Failed,
  Field,
  Skeleton,
  type Notice,
} from "../kit/kit";
import { explain, toHouseError } from "../model/errors";
import { exact } from "../model/helper-shares";
import { REQUEST_STATES, isOpen } from "../model/task-requests";
import type {
  EmployeeClient,
  Focus,
  Name,
  OwnRequest,
  OwnRequests,
  RequestLine,
} from "../model/types";
import { FileList } from "./FileList";
import { Changes, RequestTerms } from "./RequestTerms";
import { Group } from "./TaskBody";
import { useQuietRefresh } from "./useQuietRefresh";
import "./employee.css";

type Notify = (notice: Omit<Notice, "id">) => void;
const EVERY = 30_000;

/** Everything the reader asked for, and the answers to it. */
export function Requests({
  client,
  active,
  list,
  older,
  trouble,
  taskId,
  focus,
  onPick,
  onRetry,
  onOlder,
  onChanged,
  onTrack,
  onAsk,
  onBack,
  onWork,
  tabs,
  toasts,
  notify,
}: {
  client: EmployeeClient;
  active: boolean;
  list: OwnRequests | null;
  /** The next page of settled ones is on its way. */
  older: boolean;
  trouble: Name | null;
  taskId: string | null;
  focus: Focus | null;
  onPick: (taskId: string) => void;
  onRetry: () => void;
  onOlder: () => void;
  /** After any answer, so the list, the counts and the work follow. */
  onChanged: () => void;
  onTrack: (taskId: string) => Promise<void>;
  onAsk: () => void;
  onBack: () => void;
  onWork: (taskId: string) => void;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: Notify;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView({ block: "start" });
  }, []);
  const lines: RequestLine[] = list ? [...list.open, ...list.closed] : [];
  // One opened from a notice may be older than the page that is loaded, so it does not have to be in the list.
  const shown = taskId ?? lines[0]?.task_id ?? null;
  const answers = list?.open.filter((one) => one.state === "offered").length ?? 0;
  const ask = list?.can_ask && (
    <Button kind="solid" icon={<Send size={16} />} onClick={onAsk}>
      {t("Ask to do a task", "اطلب تنفيذ مهمة")}
    </Button>
  );
  return (
    <div
      className="page offers-page requests-page"
      ref={page}
      tabIndex={-1}
      role="group"
      aria-label={t("My requests", "طلباتي")}
    >
      <Bar
        icon={<Send size={24} />}
        title={t("My requests", "طلباتي")}
        fact={
          list &&
          (answers
            ? t(`${answers} waiting for your answer`, `بانتظار ردك: ${answers}`)
            : t("Nothing to answer", "لا شيء بانتظار ردك"))
        }
        back={
          <Button
            kind="quiet"
            className="back"
            aria-label={t("Back to my work", "العودة إلى أعمالي")}
            icon={<ChevronLeft size={18} className="flip" />}
            onClick={onBack}
          >
            <span>{t("My work", "أعمالي")}</span>
          </Button>
        }
      >
        {lines.length > 0 && ask}
        {tabs}
      </Bar>
      {list && trouble && (
        <p className="work-stale" role="status">
          {t(
            "This could not be refreshed. You are seeing the last copy.",
            "تعذّر التحديث. ما تراه هو آخر نسخة.",
          )}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      {!list ? (
        trouble ? (
          <Failed message={l(trouble)} onRetry={onRetry} />
        ) : (
          <Loading />
        )
      ) : !shown ? (
        <Empty
          art="envelope"
          title={t("You have not asked for a task yet", "لم تطلب أي مهمة بعد")}
          action={ask || <Button onClick={onBack}>{t("Go to my work", "انتقل إلى أعمالي")}</Button>}
        >
          {t(
            "When you are told about work directly, or it is urgent, ask for it here instead of waiting for an auction.",
            "إذا كُلّفت بعمل مباشرة أو كان عاجلًا، فاطلبه من هنا بدل انتظار مزاد.",
          )}
        </Empty>
      ) : (
        <div className="split">
          <div className="queue-column">
            <ul className="queue" aria-label={t("My requests", "طلباتي")}>
              {lines.map((one) => (
                <li key={one.task_id}>
                  <button
                    type="button"
                    aria-pressed={one.task_id === shown}
                    onClick={() => onPick(one.task_id)}
                  >
                    <Crest house={one.house} size={30} rim="transparent" />
                    <span>
                      <strong dir="auto">{one.title}</strong>
                      <small dir="auto">{l(one.house.name)}</small>
                    </span>
                    <Badge tone={REQUEST_STATES[one.state].tone}>
                      {l(REQUEST_STATES[one.state].mine)}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
            {list.next && (
              <Button
                kind="quiet"
                aria-disabled={older}
                onClick={() => {
                  if (!older) onOlder();
                }}
              >
                {older ? t("Loading…", "جارٍ التحميل…") : t("Show older ones", "اعرض الأقدم")}
              </Button>
            )}
          </div>
          <Pane
            key={shown}
            client={client}
            active={active}
            taskId={shown}
            focus={focus}
            onChanged={onChanged}
            onTrack={onTrack}
            onWork={onWork}
            notify={notify}
          />
        </div>
      )}
      {toasts}
    </div>
  );
}

type Doing = "accept" | "refuse" | "withdraw" | "track";
function Pane({
  client,
  active,
  taskId,
  focus,
  onChanged,
  onTrack,
  onWork,
  notify,
}: {
  client: EmployeeClient;
  active: boolean;
  taskId: string;
  focus: Focus | null;
  onChanged: () => void;
  onTrack: (taskId: string) => Promise<void>;
  onWork: (taskId: string) => void;
  notify: Notify;
}) {
  const { t, l, dateTime } = useText();
  const [request, setRequest] = useState<OwnRequest | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [saying, setSaying] = useState<"refuse" | "withdraw" | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState<Doing | null>(null);
  const [refused, setRefused] = useState<Name | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const fresh = await client.request(taskId);
      if (mine === ticket.current) {
        setRequest(fresh);
        setTrouble(null);
      }
    } catch (error) {
      if (mine === ticket.current) setTrouble(explain(error));
    }
  }, [client, taskId]);
  useEffect(() => {
    void load();
    void client.seen(taskId);
  }, [load, client, taskId]);
  useQuietRefresh(
    () => {
      if (!busy) void load();
    },
    EVERY,
    active,
  );
  useEffect(() => {
    if (saying === "refuse") box.current?.focus();
  }, [saying]);
  if (!request)
    return trouble ? (
      <div className="pane">
        <Failed message={l(trouble)} onRetry={() => void load()} />
      </div>
    ) : (
      <PaneLoading />
    );

  const manager = request.decided_by?.name ?? t("The manager", "المدير");
  const run = async (
    what: Exclude<Doing, "track">,
    call: () => Promise<OwnRequest>,
    title: string,
  ) => {
    if (busy) return;
    setBusy(what);
    setRefused(null);
    try {
      const fresh = await call();
      ticket.current++;
      setRequest(fresh);
      setSaying(null);
      setWhy("");
      notify({ title, body: request.title, house: request.house });
      onChanged();
    } catch (error) {
      setRefused(
        toHouseError(error).code === "NOT_IN_HOUSE"
          ? {
              en: "You are no longer in this house, so this task cannot be yours.",
              ar: "لم تعد ضمن هذه الدار، لذلك لا يمكن أن تكون هذه المهمة لك.",
            }
          : explain(error),
      );
      // Usually a manager answered meanwhile: show what it says now.
      void load();
      onChanged();
    }
    setBusy(null);
  };
  const track = async () => {
    if (busy) return;
    setBusy("track");
    setRefused(null);
    try {
      await onTrack(request.task_id);
    } catch (error) {
      setRefused(explain(error));
    }
    setBusy(null);
  };
  const { state, terms } = request;
  const changed = request.changes.length + request.rule_changes.length > 0;
  const asked =
    focus && (focus.pending ? focus.pending.task_id : focus.current_task_id) === request.task_id;
  return (
    <article className="pane offer request" data-state={state} aria-label={request.title}>
      <header className="pane-head">
        <p className="offer-from">
          {state === "offered" || state === "declined" ? (
            <>
              {request.decided_by && <Face who={request.decided_by} size={30} />}
              <span>
                {state === "declined"
                  ? t(`${manager} declined your request`, `رُفض طلبك، والرد من ${manager}`)
                  : changed
                    ? t(`${manager} agrees, with changes`, `موافقة مع تغييرات من ${manager}`)
                    : t(
                        `${manager} agrees. Say yes to start.`,
                        `موافقة من ${manager}. أكّد لتبدأ.`,
                      )}
              </span>
            </>
          ) : (
            <Badge tone={REQUEST_STATES[state].tone}>{l(REQUEST_STATES[state].mine)}</Badge>
          )}
        </p>
        <h2>
          <Crest house={request.house} size={26} rim="transparent" />
          <span dir="auto">{request.title}</span>
        </h2>
        <p className="hint">
          <bdi>{l(request.house.name)}</bdi>
          {t(`, sent ${dateTime(request.sent_at)}`, `، أُرسل في ${dateTime(request.sent_at)}`)}
        </p>
      </header>
      {request.note && (
        <blockquote className="request-note" dir="auto">
          {request.note}
        </blockquote>
      )}
      {isOpen(state) && <Changes request={request} mine />}
      <div className="offer-answer">
        {/* Changed points stand large in the changes above. Once is enough. */}
        {!(state === "offered" && request.changes.includes("points")) && (
          <Worth points={terms.points} state={state} />
        )}
        {state === "offered" && !saying && (
          <div className="row">
            <Button
              kind="solid"
              icon={<Check size={17} />}
              aria-disabled={busy !== null}
              onClick={() =>
                void run(
                  "accept",
                  () => client.acceptRequest(request.task_id, request.version),
                  t("The task is yours", "المهمة لك الآن"),
                )
              }
            >
              {busy === "accept"
                ? t("Saving…", "جارٍ الحفظ…")
                : changed
                  ? t("Accept the changes", "اقبل التغييرات")
                  : t("Accept and start", "اقبل وابدأ")}
            </Button>
            <Button aria-disabled={busy !== null} onClick={() => setSaying("refuse")}>
              {t("Say no", "ارفض")}
            </Button>
          </div>
        )}
        {state === "waiting" && !saying && (
          <div className="row">
            {request.can.track && !asked && (
              <Button
                kind="solid"
                icon={<Monitor size={17} />}
                aria-disabled={busy !== null}
                onClick={() => void track()}
              >
                {busy === "track"
                  ? t("Saving…", "جارٍ الحفظ…")
                  : t("Working on this now", "أعمل على هذا الآن")}
              </Button>
            )}
            {request.can.withdraw && (
              <Button
                icon={<Undo2 size={16} />}
                aria-disabled={busy !== null}
                onClick={() => setSaying("withdraw")}
              >
                {t("Take the request back", "اسحب الطلب")}
              </Button>
            )}
          </div>
        )}
        {state === "offered" && request.can.track && !asked && !saying && (
          <Button
            kind="quiet"
            icon={<Monitor size={16} />}
            aria-disabled={busy !== null}
            onClick={() => void track()}
          >
            {t("Working on this now", "أعمل على هذا الآن")}
          </Button>
        )}
        {isOpen(state) && asked && (
          <Badge tone="good" icon={<Monitor size={14} />}>
            {!focus.tracker_running
              ? t("Chosen for your tracker", "مختارة للمتتبّع")
              : focus.pending
                ? t("Your tracker will switch to this shortly", "سيتحول المتتبّع إليها خلال لحظات")
                : t("You are working on this now", "تعمل على هذه المهمة الآن")}
          </Badge>
        )}
        {saying === "refuse" && (
          <form
            className="offer-no"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                "refuse",
                () => client.refuseRequest(request.task_id, request.version, why.trim() || null),
                t("You said no", "رفضت الشروط"),
              );
            }}
          >
            <Field
              label={t("Reason (optional)", "السبب (اختياري)")}
              hint={t(
                `${manager} will see it. The request then closes.`,
                `سيظهر السبب لدى ${manager}، ثم يُغلق الطلب.`,
              )}
            >
              {(id, note) => (
                <textarea
                  ref={box}
                  id={id}
                  aria-describedby={note}
                  className="input"
                  rows={2}
                  dir="auto"
                  maxLength={2000}
                  value={why}
                  onChange={(event) => setWhy(event.target.value)}
                />
              )}
            </Field>
            <div className="row">
              <Button kind="danger" type="submit" aria-disabled={busy !== null}>
                {busy === "refuse"
                  ? t("Saving…", "جارٍ الحفظ…")
                  : t("Say no to this", "ارفض هذه الشروط")}
              </Button>
              <Button kind="quiet" onClick={() => setSaying(null)}>
                {t("Go back", "رجوع")}
              </Button>
            </div>
          </form>
        )}
        {saying === "withdraw" && (
          <div
            className="offer-no"
            role="group"
            aria-label={t("Take the request back", "اسحب الطلب")}
          >
            <p>
              {t(
                "The managers will no longer see it as waiting. Time you tracked on it stays in your hours, without a task.",
                "لن يبقى الطلب بانتظار المديرين. يبقى الوقت المسجّل عليه ضمن ساعاتك دون مهمة.",
              )}
            </p>
            <div className="row">
              <Button
                kind="danger"
                autoFocus
                aria-disabled={busy !== null}
                onClick={() =>
                  void run(
                    "withdraw",
                    () => client.withdrawRequest(request.task_id),
                    t("Request taken back", "سُحب الطلب"),
                  )
                }
              >
                {busy === "withdraw" ? t("Saving…", "جارٍ الحفظ…") : t("Take it back", "اسحبه")}
              </Button>
              <Button kind="quiet" onClick={() => setSaying(null)}>
                {t("Keep it", "أبقه")}
              </Button>
            </div>
          </div>
        )}
        {refused && (
          <p className="field-error" role="alert">
            {l(refused)}
          </p>
        )}
        {state === "waiting" && !saying && (
          <p className="hint">
            {t("Points are agreed when a manager answers.", "يُتفق على النقاط عند رد المدير.")}
          </p>
        )}
        {state === "agreed" && (
          <>
            <p className="offer-done is-good">
              <Check size={18} />
              {t("Agreed. The task is in your work.", "تم الاتفاق، والمهمة ضمن أعمالك.")}
            </p>
            <Button kind="solid" onClick={() => onWork(request.task_id)}>
              {t("Open the task", "افتح المهمة")}
              <ArrowRight size={16} className="flip" />
            </Button>
          </>
        )}
        {!isOpen(state) && state !== "agreed" && (
          <p className="offer-done">
            <Clock size={18} />
            {state === "declined"
              ? t(
                  "Time you tracked on it stays in your hours, without a task.",
                  "يبقى الوقت المسجّل عليه ضمن ساعاتك دون مهمة.",
                )
              : state === "refused"
                ? t(
                    `You said no to the terms. ${manager} has been told.`,
                    `رفضت الشروط، ووصل الخبر إلى ${manager}.`,
                  )
                : t("You took this request back.", "سحبت هذا الطلب.")}
          </p>
        )}
      </div>
      <RequestTerms
        request={request}
        files={
          request.files.length > 0 && (
            <Group icon={Paperclip} title={t("Photos and files", "الصور والملفات")}>
              <FileList
                files={request.files}
                open={(file) => client.openRequestFile(request.task_id, file.id, file.file_name)}
                notify={notify}
                house={request.house}
              />
            </Group>
          )
        }
      />
    </article>
  );
}

/** The number at stake. Until somebody agrees it is only asked for, and says so. */
export function Worth({ points, state }: { points: number | null; state: OwnRequest["state"] }) {
  const { t } = useText();
  if (points === null)
    return state === "waiting" ? (
      <p className="offer-now">
        {t(
          "No points were asked for. The manager sets them.",
          "لم تُطلب نقاط محددة، وسيحددها المدير.",
        )}
      </p>
    ) : null;
  return (
    <p className="offer-sum">
      <b className="num">{exact(points)}</b>
      <span>
        {state === "waiting"
          ? t(points === 1 ? "point asked for" : "points asked for", "نقطة مطلوبة")
          : t(points === 1 ? "point" : "points", "نقطة")}
      </span>
    </p>
  );
}

/** On My work: the way in, and an answer that waits for the reader. */
export function RequestLinks({
  list,
  waiting,
  onAsk,
  onOpen,
}: {
  list: OwnRequests | null;
  waiting: number;
  onAsk: () => void;
  onOpen: () => void;
}) {
  const { t, count } = useText();
  const has = waiting > 0 || !list || list.open.length + list.closed.length > 0;
  return (
    <span className="request-links">
      {list?.can_ask && (
        <Button icon={<Send size={16} />} onClick={onAsk}>
          {t("Ask to do a task", "اطلب تنفيذ مهمة")}
        </Button>
      )}
      {has && (
        <Button kind="quiet" onClick={onOpen}>
          {t("My requests", "طلباتي")}
          {waiting > 0 && (
            <>
              <span className="view-count num" aria-hidden="true">
                {waiting}
              </span>
              <span className="sr">
                {count(
                  waiting,
                  ["needs your answer", "need your answer"],
                  [
                    "طلب واحد بانتظار ردك",
                    "طلبان بانتظار ردك",
                    "طلبات بانتظار ردك",
                    "طلبًا بانتظار ردك",
                  ],
                )}
              </span>
            </>
          )}
        </Button>
      )}
    </span>
  );
}
export function RequestStrip({
  list,
  onOpen,
}: {
  list: OwnRequests | null;
  onOpen: (taskId: string) => void;
}) {
  const { t, l } = useText();
  const offered = list?.open.filter((one) => one.state === "offered") ?? [];
  const first = offered[0];
  if (!first) return null;
  return (
    <div
      className="offer-strip"
      role="group"
      aria-label={t("An answer to your request", "رد على طلبك")}
    >
      <Crest house={first.house} size={32} rim="transparent" />
      <p>
        <strong>
          {offered.length > 1
            ? t(
                `${offered.length} requests need your answer`,
                `طلبات بانتظار ردك: ${offered.length}`,
              )
            : t("A manager answered your request", "وصل رد مدير على طلبك")}
        </strong>
        <span>
          <bdi>{first.title}</bdi>
          {t(", ", "، ")}
          <bdi>{l(first.house.name)}</bdi>
        </span>
      </p>
      <Button kind="solid" onClick={() => onOpen(first.task_id)}>
        {t("See the answer", "افتح الرد")}
      </Button>
    </div>
  );
}

function PaneLoading() {
  return (
    <div className="pane" aria-busy="true">
      <Skeleton style={{ width: 220, height: 28, justifySelf: "center" }} />
      <Skeleton style={{ height: 120, borderRadius: 12 }} />
      <Skeleton style={{ width: 260, height: 48, justifySelf: "center" }} />
    </div>
  );
}
function Loading() {
  const { t } = useText();
  return (
    <div className="split" aria-busy="true" role="status">
      <span className="sr">{t("Loading your requests", "جارٍ تحميل طلباتك")}</span>
      <div className="queue">
        <Skeleton style={{ height: 80, borderRadius: 14 }} />
        <Skeleton style={{ height: 80, borderRadius: 14 }} />
      </div>
      <PaneLoading />
    </div>
  );
}
