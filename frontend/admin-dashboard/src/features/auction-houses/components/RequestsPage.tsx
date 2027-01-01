import { ManagerPanel } from "../flow/Managers";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Changes, RequestTerms } from "../employee/RequestTerms";
import { FileList } from "../employee/FileList";
import { Worth } from "../employee/Requests";
import { Group } from "../employee/TaskBody";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Clock,
  Lock,
  Paperclip,
  Pencil,
  Send,
  TriangleAlert,
  X,
} from "../kit/icons";
import { Badge, Button, Choice, Empty, Face, Field, Skeleton } from "../kit/kit";
import { showsAuctionHouses } from "../model/access";
import { explain } from "../model/messages";
import {
  REQUEST_STATES,
  answerBody,
  answerOf,
  checkAnswer,
  goesBack,
  isOpen,
  type Answer,
} from "../model/task-requests";
import type { AnswerBody, ManagedRequest, Name, RequestTab } from "../model/types";
import { saveRequestFile, useRequest, useRequestActions, useRequests } from "../queries/requests";
import { useHouses } from "../queries/houses";
import { useTaskForm } from "../queries/tasks";
import { AnswerForm } from "./AnswerForm";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { BannedBadge } from "./BannedBadge";

/** Work employees asked for, waiting for whoever runs their house. */
export function RequestsPage({ taskId }: { taskId?: string }) {
  const { t, l, count } = useText();
  const navigate = useNavigate();
  const [tab, setTab] = useState<RequestTab>("waiting");
  const [house, setHouse] = useState<string | null>(null);
  const list = useRequests(tab, house);
  const houses = useHouses();
  const lines = list.data?.pages.flatMap((page) => page.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  // One opened from a notice, or answered a moment ago, may be in another list than the one on screen.
  const shown = taskId ?? lines[0]?.task_id ?? null;
  // A link opens the list its request is in. After an answer the manager stays in the list they were working through.
  const linked = useRequest(taskId ?? null).data;
  const own = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!linked || linked.task_id !== taskId || own.current === taskId) return;
    own.current = taskId;
    setTab(linked.state === "waiting" || linked.state === "offered" ? linked.state : "closed");
  }, [linked, taskId]);
  const pick = (id: string | undefined) => {
    own.current = id;
    open(id);
  };
  const open = (id: string | undefined) =>
    void navigate({
      to: "/auction-houses/requests",
      search: id ? { task: id } : {},
      replace: true,
      resetScroll: false,
    });
  const named = (name: string, n: number | undefined, theirs = false) => (
    <>
      {name}
      {Boolean(n) && <span className={`view-count num${theirs ? " is-theirs" : ""}`}>{n}</span>}
    </>
  );
  const many = (houses.data?.houses.length ?? 0) > 1;
  return (
    <div className="page offers-page requests-page" aria-busy={list.isPending}>
      <Bar
        icon={<Send size={24} />}
        title={t("Requests", "الطلبات")}
        fact={
          counts &&
          (counts.waiting
            ? count(
                counts.waiting,
                ["waits for you", "wait for you"],
                ["طلب واحد بانتظارك", "طلبان بانتظارك", "طلبات بانتظارك", "طلبًا بانتظارك"],
              )
            : t("Nothing waits for you", "لا شيء بانتظارك"))
        }
        back={
          <Link to="/auction-houses" className="btn btn-quiet back">
            <ChevronLeft size={18} />
            <span>{t("Houses", "الدور")}</span>
          </Link>
        }
      >
        <LanguageButton />
      </Bar>
      <ManagerPanel />
      <div className="request-filter">
        <Choice
          label={t("Requests to show", "الطلبات المعروضة")}
          value={tab}
          onChange={(next) => {
            setTab(next);
            pick(undefined);
          }}
          options={[
            { value: "waiting", label: named(t("Waiting for you", "بانتظارك"), counts?.waiting) },
            {
              value: "offered",
              label: named(t("Waiting for the employee", "بانتظار الموظف"), counts?.offered, true),
            },
            { value: "closed", label: t("Settled", "المنتهية") },
          ]}
        />
        {many && (
          <select
            className="input"
            aria-label={t("House", "الدار")}
            value={house ?? ""}
            onChange={(event) => {
              setHouse(event.target.value || null);
              pick(undefined);
            }}
          >
            <option value="">{t("All houses", "كل الدور")}</option>
            {houses.data!.houses.map((one) => (
              <option key={one.id} value={one.id}>
                {l(one.name)}
              </option>
            ))}
          </select>
        )}
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError && !list.data ? (
        <FailedWith error={list.error} onRetry={() => void list.refetch()} />
      ) : !shown ? (
        <Empty
          art="envelope"
          title={
            tab === "waiting"
              ? t("No request waits for you", "لا يوجد طلب بانتظارك")
              : tab === "offered"
                ? t("No answer is waited for", "لا يوجد رد منتظر")
                : t("Nothing was settled yet", "لا توجد طلبات منتهية بعد")
          }
        >
          {t(
            "When an employee asks to do a task without an auction, it appears here for you to agree, change or decline.",
            "عندما يطلب موظف تنفيذ مهمة دون مزاد يظهر طلبه هنا لتوافق عليه أو تعدّله أو ترفضه.",
          )}
        </Empty>
      ) : (
        <div className="split">
          <div className="queue-column">
            {lines.length === 0 && (
              <p className="hint">
                {t("Nothing else in this list.", "لا شيء آخر في هذه القائمة.")}
              </p>
            )}
            <ul className="queue" aria-label={t("Requests", "الطلبات")}>
              {lines.map((one) => (
                <li key={one.task_id}>
                  <button
                    type="button"
                    aria-pressed={one.task_id === shown}
                    onClick={() => pick(one.task_id)}
                  >
                    {one.person ? <Face who={one.person} size={34} /> : <span />}
                    <span>
                      <strong dir="auto">{one.title}</strong>
                      <small dir="auto">
                        {one.person?.name}
                        {many && (
                          <>
                            {t(", ", "، ")}
                            {l(one.house.name)}
                          </>
                        )}
                      </small>
                    </span>
                    {one.own ? (
                      <Badge icon={<Lock size={12} />}>{t("Your own", "طلبك أنت")}</Badge>
                    ) : (
                      tab === "closed" && (
                        <Badge tone={REQUEST_STATES[one.state].tone}>
                          {l(REQUEST_STATES[one.state].manager)}
                        </Badge>
                      )
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {list.hasNextPage && (
              <Button
                kind="quiet"
                aria-disabled={list.isFetchingNextPage}
                onClick={() => {
                  if (!list.isFetchingNextPage) void list.fetchNextPage();
                }}
              >
                {list.isFetchingNextPage
                  ? t("Loading…", "جارٍ التحميل…")
                  : t("Show older ones", "اعرض الأقدم")}
              </Button>
            )}
          </div>
          <Pane key={shown} taskId={shown} onAnswered={() => pick(shown)} />
        </div>
      )}
    </div>
  );
}

function Pane({ taskId, onAnswered }: { taskId: string; onAnswered: () => void }) {
  const request = useRequest(taskId);
  if (request.data)
    return (
      <Decide request={request.data} onAnswered={onAnswered} stale={() => void request.refetch()} />
    );
  return request.isError ? (
    <div className="pane">
      <FailedWith error={request.error} onRetry={() => void request.refetch()} />
    </div>
  ) : (
    <PaneLoading />
  );
}

function Decide({
  request,
  onAnswered,
  stale,
}: {
  request: ManagedRequest;
  onAnswered: () => void;
  stale: () => void;
}) {
  const { t, l, dateTime, count } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(request.house.id, undefined, request.can.decide);
  const { answer, decline } = useRequestActions(request.task_id);
  const [doing, setDoing] = useState<"change" | "decline" | null>(null);
  /** The terms a manager is writing about. When somebody answers meanwhile, the old ones are not sent. */
  const [draft, setDraft] = useState<{ version: number; answer: Answer } | null>(null);
  const [asked, setAsked] = useState(false);
  const [why, setWhy] = useState("");
  const [whyMissing, setWhyMissing] = useState(false);
  const [refused, setRefused] = useState<Name | null>(null);
  const [reasonAsked, setReasonAsked] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (doing === "decline") box.current?.focus();
  }, [doing]);

  const { state, asker, can } = request;
  const name = request.person?.name ?? t("The employee", "الموظف");
  const manager = request.decided_by?.name ?? t("A manager", "أحد المديرين");
  const settings = form.data?.settings;
  const busy = answer.isPending || decline.isPending;
  const blocked = asker.at_limit && settings?.["work.limit_action"] === "block";
  const reasonNeeded = (asker.at_limit && !blocked) || reasonAsked;
  const writing = draft?.version === request.version ? draft.answer : answerOf(request);
  const moved = doing === "change" && draft !== null && draft.version !== request.version;
  const change = (next: Answer) => {
    setRefused(null);
    setDraft({ version: request.version, answer: next });
  };
  const open = () => {
    setDraft((now) =>
      now?.version === request.version
        ? now
        : { version: request.version, answer: answerOf(request) },
    );
    setDoing("change");
  };

  const send = async (body: AnswerBody) => {
    if (busy) return;
    setRefused(null);
    try {
      const fresh = await answer.mutateAsync(body);
      notify(
        fresh.state === "agreed"
          ? {
              title: t("Request agreed", "تم الاتفاق على الطلب"),
              body: t(`${name} now holds “${fresh.title}”.`, `أصبحت «${fresh.title}» لدى ${name}.`),
              house: fresh.house,
            }
          : {
              title: t("Answer sent", "أُرسل الرد"),
              body: t(
                `${name} has to say yes before the work is theirs.`,
                `تبقى موافقة ${name} قبل أن يصبح العمل لديه.`,
              ),
              house: fresh.house,
            },
      );
      setDoing(null);
      setDraft(null);
      setAsked(false);
      onAnswered();
    } catch (error) {
      if ((error as { code?: string }).code === "LIMIT_REASON_REQUIRED") {
        setReasonAsked(true);
        setAsked(true);
        open();
      }
      setRefused(explain(error));
      void form.refetch();
    }
  };
  /** The quick way. Anything the house's rules still need opens the form with that part marked. */
  const agree = () => {
    if (!settings || busy) return;
    const now = answerOf(request);
    if (Object.keys(checkAnswer(request, now, settings, reasonNeeded)).length) {
      setAsked(true);
      return open();
    }
    void send(answerBody(request, now, settings));
  };
  const refuse = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!why.trim()) {
      setWhyMissing(true);
      box.current?.focus();
      return;
    }
    setRefused(null);
    try {
      const fresh = await decline.mutateAsync({ version: request.version, reason: why.trim() });
      notify({
        title: t("Request declined", "رُفض الطلب"),
        body: t(`${name} has been told why.`, `وصل السبب إلى ${name}.`),
        house: fresh.house,
      });
      setDoing(null);
      onAnswered();
    } catch (error) {
      setRefused(explain(error));
    }
  };
  const asIs =
    settings &&
    request.terms.points !== null &&
    goesBack(request, answerBody(request, answerOf(request), settings), settings);

  return (
    <article className="pane offer request" data-state={state} aria-label={request.title}>
      <header className="pane-head">
        <p className="offer-from">
          {request.person && <Face who={request.person} size={30} />}
          <span>{t(`${name} asks to do this`, `طلب تنفيذ من ${name}`)}</span>
          {asker.banned && <BannedBadge />}
        </p>
        <h2>
          <span dir="auto">{request.title}</span>
        </h2>
        <p className="hint">
          <bdi>{l(request.house.name)}</bdi>
          {t(`, sent ${dateTime(request.sent_at)}`, `، أُرسل في ${dateTime(request.sent_at)}`)}
        </p>
      </header>
      {request.own && (
        <p className="own-terms">
          <Lock size={16} />
          <span>
            {t(
              "This is your own request, so another manager of the house or an admin decides about it.",
              "هذا طلبك أنت، لذلك يقرر بشأنه مدير آخر للدار أو أحد المسؤولين.",
            )}
          </span>
        </p>
      )}
      {doing === "change" && can.decide ? (
        settings ? (
          <>
            {moved && (
              <p className="limit-note" role="status">
                <TriangleAlert size={16} />
                {t(
                  "Someone answered this request while you were writing. The form now shows the latest terms.",
                  "ردّ شخص آخر على هذا الطلب أثناء كتابتك. يعرض النموذج الآن آخر الشروط.",
                )}
              </p>
            )}
            <AnswerForm
              request={request}
              settings={settings}
              value={writing}
              onChange={change}
              asked={asked}
              busy={answer.isPending}
              blocked={blocked}
              reasonNeeded={reasonNeeded}
              refused={refused && l(refused)}
              onInvalid={() => setAsked(true)}
              onSend={(body) => void send(body)}
              onBack={() => {
                setDoing(null);
                setAsked(false);
                setRefused(null);
              }}
            />
          </>
        ) : form.isError ? (
          <FailedWith error={form.error} onRetry={() => void form.refetch()} />
        ) : (
          <div role="status" aria-busy="true">
            <Skeleton style={{ height: 260, borderRadius: 14 }} />
          </div>
        )
      ) : (
        <>
          {request.state === "offered" && (
            <p className="offer-done">
              <Clock size={18} />
              {t(
                `${manager} answered. ${name} has not said yes yet.`,
                `وصل الرد من ${manager}، وتبقى موافقة ${name}.`,
              )}
            </p>
          )}
          {request.note && (
            <blockquote className="request-note" dir="auto">
              {request.note}
            </blockquote>
          )}
          {isOpen(state) && <Changes request={request} mine={false} />}
          <div className="offer-answer">
            {!(state === "offered" && request.changes.includes("points")) && (
              <Worth points={request.terms.points} state={state} />
            )}
            {isOpen(state) && (
              <p className="request-asker" data-full={asker.at_limit || undefined}>
                {asker.at_limit && <TriangleAlert size={15} />}
                {t(
                  `${name} holds ${count(asker.open_tasks, ["open task", "open tasks"], ["", "", "", ""])} in this house${asker.at_limit ? ", which is the limit" : ""}.`,
                  `لدى ${name} في هذه الدار: ${count(asker.open_tasks, ["", ""], ["مهمة مفتوحة واحدة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"])}${asker.at_limit ? "، وهو الحد" : ""}.`,
                )}
              </p>
            )}
            {doing !== "decline" && (can.decide || can.decline) && (
              <div className="row">
                {can.decide &&
                  state === "waiting" &&
                  !blocked &&
                  (request.terms.points !== null ? (
                    <Button
                      kind="solid"
                      icon={<Check size={17} />}
                      aria-disabled={busy || !settings}
                      onClick={agree}
                    >
                      {answer.isPending
                        ? t("Saving…", "جارٍ الحفظ…")
                        : t("Agree as asked", "وافق كما هو")}
                    </Button>
                  ) : (
                    <Button kind="solid" icon={<Pencil size={16} />} onClick={open}>
                      {t("Set the points", "حدّد النقاط")}
                    </Button>
                  ))}
                {can.decide &&
                  (state === "offered" || request.terms.points !== null || blocked) && (
                    <Button icon={<Pencil size={16} />} aria-disabled={busy} onClick={open}>
                      {t("Change something", "عدّل شيئًا")}
                    </Button>
                  )}
                {can.decline && (
                  <Button
                    kind="danger"
                    icon={<X size={16} />}
                    aria-disabled={busy}
                    onClick={() => setDoing("decline")}
                  >
                    {t("Decline", "ارفض")}
                  </Button>
                )}
              </div>
            )}
            {doing === "decline" && (
              <form className="offer-no" noValidate onSubmit={(event) => void refuse(event)}>
                <Field
                  label={t("Why do you decline? (required)", "لماذا ترفض؟ (إلزامي)")}
                  error={
                    whyMissing && !why.trim()
                      ? t("Write the reason. The employee sees it.", "اكتب السبب، فهو يظهر للموظف.")
                      : undefined
                  }
                  hint={t(
                    `${name} sees it. Time tracked on it stays in their hours, without a task.`,
                    `يظهر السبب لدى ${name}. يبقى الوقت المسجّل ضمن ساعات الموظف دون مهمة.`,
                  )}
                >
                  {(id, note) => (
                    <textarea
                      ref={box}
                      id={id}
                      aria-describedby={note}
                      aria-required
                      aria-invalid={whyMissing && !why.trim()}
                      className="input"
                      rows={3}
                      dir="auto"
                      maxLength={2000}
                      value={why}
                      onChange={(event) => setWhy(event.target.value)}
                    />
                  )}
                </Field>
                <div className="row">
                  <Button kind="danger" type="submit" aria-disabled={busy}>
                    {decline.isPending
                      ? t("Saving…", "جارٍ الحفظ…")
                      : t("Decline the request", "ارفض الطلب")}
                  </Button>
                  <Button kind="quiet" onClick={() => setDoing(null)}>
                    {t("Go back", "رجوع")}
                  </Button>
                </div>
              </form>
            )}
            {can.decide &&
              state === "waiting" &&
              doing === null &&
              request.terms.points !== null &&
              !blocked &&
              settings && (
                <p className="hint">
                  {asIs
                    ? t(
                        `${name} is asked to say yes before starting.`,
                        `تُطلب موافقة ${name} قبل البدء.`,
                      )
                    : t(
                        `${name} can start at once. If you change anything, they are asked first.`,
                        `يمكن لـ ${name} البدء فورًا. إذا غيّرت أي شيء فستُطلب الموافقة أولًا.`,
                      )}
                </p>
              )}
            {blocked && isOpen(state) && (
              <p className="limit-note">
                <TriangleAlert size={16} />
                {t(
                  "This house does not give more work to someone at the limit. They have to finish something first.",
                  "لا تُسند هذه الدار عملًا إضافيًا لمن بلغ الحد. يجب إنهاء عمل آخر أولًا.",
                )}
              </p>
            )}
            {refused && (
              <p className="field-error" role="alert">
                {l(refused)}{" "}
                <Button kind="quiet" onClick={stale}>
                  {t("Read it again", "اقرأه من جديد")}
                </Button>
              </p>
            )}
            {state === "agreed" && (
              <>
                <p className="offer-done is-good">
                  <Check size={18} />
                  {t(`Agreed by ${manager}.`, `تم الاتفاق من جهة ${manager}.`)}
                </p>
                <Link
                  to="/auction-houses/task/$taskId"
                  params={{ taskId: request.task_id }}
                  className="btn btn-solid"
                >
                  {t("Open the task", "افتح المهمة")}
                  <ArrowRight size={16} className="flip" />
                </Link>
              </>
            )}
            {(state === "declined" || state === "refused" || state === "withdrawn") && (
              <p className="offer-done">
                <Clock size={18} />
                {state === "declined"
                  ? t(`Declined by ${manager}.`, `رُفض من جهة ${manager}.`)
                  : state === "refused"
                    ? t(`${name} said no to the changes.`, `رفض التغييرات من جهة ${name}.`)
                    : t(`${name} took the request back.`, `سُحب الطلب من جهة ${name}.`)}
              </p>
            )}
            {request.reply && (
              <blockquote className="request-note" dir="auto">
                {request.reply}
              </blockquote>
            )}
          </div>
          <RequestTerms
            request={request}
            files={
              request.files.length > 0 && (
                <Group icon={Paperclip} title={t("Photos and files", "الصور والملفات")}>
                  <FileList
                    files={request.files}
                    open={(file) => saveRequestFile(request.task_id, file.id, file.file_name)}
                    notify={notify}
                    house={request.house}
                  />
                </Group>
              )
            }
          />
        </>
      )}
    </article>
  );
}

/** The way to that page, with how many wait. */
export function RequestsLink() {
  const { t, count } = useText();
  const { status } = useAuction();
  if (!showsAuctionHouses(status)) return null;
  const waiting = status.request_count;
  return (
    <Link
      to="/auction-houses/requests"
      className="btn btn-plain bar-reviews"
      title={t("Requests", "الطلبات")}
    >
      <Send size={16} />
      <span className="bar-word">{t("Requests", "الطلبات")}</span>
      {waiting > 0 && (
        <>
          <span className="view-count num" aria-hidden="true">
            {waiting}
          </span>
          <span className="sr">
            {count(
              waiting,
              ["waits for you", "wait for you"],
              ["طلب واحد بانتظارك", "طلبان بانتظارك", "طلبات بانتظارك", "طلبًا بانتظارك"],
            )}
          </span>
        </>
      )}
    </Link>
  );
}

function PaneLoading() {
  return (
    <div className="pane" aria-busy="true">
      <Skeleton style={{ width: 220, height: 28, justifySelf: "center" }} />
      <Skeleton style={{ height: 140, borderRadius: 12 }} />
      <Skeleton style={{ width: 280, height: 44, justifySelf: "center" }} />
    </div>
  );
}
function Loading() {
  const { t } = useText();
  return (
    <div className="split" role="status" aria-busy="true">
      <span className="sr">{t("Loading the requests", "جارٍ تحميل الطلبات")}</span>
      <div className="queue">
        <Skeleton style={{ height: 80, borderRadius: 14 }} />
        <Skeleton style={{ height: 80, borderRadius: 14 }} />
      </div>
      <PaneLoading />
    </div>
  );
}
