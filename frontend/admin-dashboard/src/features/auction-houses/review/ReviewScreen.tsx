import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  Check,
  CheckSquare,
  Clock,
  ClipboardCheck,
  RefreshCw,
  Ticket as TicketIcon,
} from "../kit/icons";
import { Badge, Button, Crest, Empty, Face, Failed, Field, MetricBars, Skeleton } from "../kit/kit";
import { Veil } from "../kit/routines";
import { useQuietRefresh } from "../employee/useQuietRefresh";
import { toHouseError } from "../model/errors";
import {
  HANDED_IN_AGAIN,
  acceptBody,
  blocking,
  emptyVerdict,
  explainWork,
  liveSubmission,
  payouts,
  postedLine,
  queueOrder,
  unclosed,
  verdictProblems,
  type Verdict,
  type VerdictField,
} from "../model/handing-in";
import { exact } from "../model/helper-shares";
import type {
  Name,
  ReviewClient,
  ReviewDetail,
  ReviewQueue,
  Step,
  TicketReplyDraft,
} from "../model/types";
import { duration } from "../model/work";
import { Chain, DeliveryFiles, Part, PayoutList, SubmissionList, TicketDesk } from "./parts";
import { Shots } from "./Shots";

export type ReviewNotice = { title: string; body?: string; bad?: boolean };
type Notify = (notice: ReviewNotice) => void;
type Turn = Step & { id: string };

const EVERY = 60_000;

/** Work that waits for the reader, beside the one being checked. The same on the dashboard, the portal and
 *  the tracker. It draws its own compact `Bar`; `tabs` goes inside it, as in My work. */
export function ReviewScreen({
  client,
  active,
  wanted = null,
  tabs,
  notify,
  onCount,
}: {
  client: ReviewClient;
  active: boolean;
  /** A task to open, from a notice or the address. */
  wanted?: { taskId: string } | null;
  tabs?: ReactNode;
  notify: (notice: ReviewNotice) => void;
  onCount?: (waiting: number) => void;
}) {
  const { t, l, dateTime, points } = useText();
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [queueTrouble, setQueueTrouble] = useState<Name | null>(null);
  const [picked, setPicked] = useState<string | null>(wanted?.taskId ?? null);
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [trouble, setTrouble] = useState<{ id: string; text: Name } | null>(null);
  /** Said above the work when something changed under the reader. */
  const [changed, setChanged] = useState<{ id: string; text: Name } | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const page = useRef<HTMLDivElement>(null);

  const items = queue ? queueOrder(queue) : [];
  const chosen = picked ?? items[0]?.task_id ?? null;
  const shown = useRef(chosen);
  useEffect(() => {
    shown.current = chosen;
  }, [chosen]);
  const onScreen = useRef<ReviewDetail | null>(null);
  useEffect(() => {
    onScreen.current = detail;
  }, [detail]);

  /* ---------- reading: only the newest answer counts, and a change cancels the reads before it ---------- */
  const ticket = useRef({ queue: 0, detail: 0 });
  const changes = useRef(0);
  const loadQueue = useCallback(async () => {
    const mine = ++ticket.current.queue;
    try {
      const fresh = await client.reviews();
      if (mine !== ticket.current.queue) return;
      setQueue(fresh);
      setQueueTrouble(null);
    } catch (error) {
      if (mine === ticket.current.queue) setQueueTrouble(explainWork(error));
    }
  }, [client]);
  const put = useCallback((fresh: ReviewDetail) => {
    const before = onScreen.current;
    if (
      before?.task_id === fresh.task_id &&
      liveSubmission(before.submissions)?.id !== liveSubmission(fresh.submissions)?.id
    )
      setChanged({ id: fresh.task_id, text: HANDED_IN_AGAIN });
    setDetail(fresh);
    setTrouble(null);
  }, []);
  /** Work that is not this reader's any more leaves the screen, and the next one takes its place. */
  const leave = useCallback(
    (id: string) => {
      ticket.current.detail++;
      setQueue((old) => old && { ...old, items: old.items.filter((one) => one.task_id !== id) });
      setPicked((now) => (now === id ? null : now));
      setDetail((now) => (now?.task_id === id ? null : now));
      setChanged(null);
      void loadQueue();
    },
    [loadQueue],
  );
  const loadDetail = useCallback(
    async (id: string) => {
      const mine = ++ticket.current.detail;
      try {
        const fresh = await client.review(id);
        if (mine === ticket.current.detail && shown.current === id) put(fresh);
      } catch (error) {
        if (mine !== ticket.current.detail || shown.current !== id) return;
        if (toHouseError(error).code === "REVIEW_NOT_FOUND") {
          notify({
            title: t("This work left your list", "خرج هذا العمل من قائمتك"),
            body: l(explainWork(error)),
          });
          leave(id);
        } else setTrouble({ id, text: explainWork(error) });
      }
    },
    // The words follow the language on screen; a new one needs no new read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, put, leave],
  );
  const refresh = useCallback(() => {
    if (changes.current) return;
    void loadQueue();
    if (shown.current) void loadDetail(shown.current);
  }, [loadQueue, loadDetail]);
  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);
  // Hidden behind another tab, only the count is needed.
  useEffect(() => {
    if (chosen && active) void loadDetail(chosen);
  }, [chosen, active, loadDetail]);
  useQuietRefresh(refresh, EVERY, active);
  const answered = useRef(wanted);
  useEffect(() => {
    if (!wanted || answered.current === wanted) return;
    answered.current = wanted;
    setPicked(wanted.taskId);
    refresh();
  }, [wanted, refresh]);
  const waiting = queue?.waiting;
  useEffect(() => {
    if (waiting !== undefined) onCount?.(waiting);
  }, [waiting, onCount]);

  /* ---------- changing ---------- */
  const changing = async <T,>(call: () => Promise<T>): Promise<T> => {
    changes.current++;
    ticket.current.detail++;
    ticket.current.queue++;
    try {
      return await call();
    } finally {
      changes.current--;
      ticket.current.detail++;
    }
  };
  /** The screen was out of date: bring it up to date and say so. */
  const stale = async (id: string, error: unknown) => {
    await loadDetail(id);
    setChanged({ id, text: explainWork(error) });
  };
  const accept = async (
    work: ReviewDetail,
    verdict: Verdict,
    step: Turn,
    submissionId: string,
  ): Promise<Name | null> => {
    const id = work.task_id;
    try {
      const { posted, next } = await changing(() =>
        client.acceptWork(id, acceptBody(verdict, submissionId, step, work)),
      );
      notify(
        posted
          ? { title: t("Work accepted", "قُبل العمل"), body: l(postedLine(posted.payouts)) }
          : {
              title: t("Accepted and passed on", "قُبل العمل وانتقل"),
              body: next
                ? t(`${next.name} checks it next.`, `المراجعة التالية لدى ${next.name}.`)
                : t("A house manager checks it next.", "المراجعة التالية لدى إدارة الدار."),
            },
      );
      setVerdicts(({ [submissionId]: _given, ...rest }) => rest);
      leave(id);
      requestAnimationFrame(() =>
        page.current?.querySelector<HTMLElement>(".queue button")?.focus(),
      );
      return null;
    } catch (error) {
      const { code } = toHouseError(error);
      if (code === "REVIEW_NOT_FOUND" || code === "POINTS_POSTED" || code === "OWN_WORK") {
        notify({
          title: t("The work was not accepted", "لم يُقبل العمل"),
          body: l(explainWork(error)),
          bad: true,
        });
        leave(id);
        return null;
      }
      if (code === "DELIVERY_CHANGED" || code === "TICKETS_OPEN") {
        await stale(id, error);
        page.current?.querySelector(".review-pane")?.scrollIntoView({ block: "start" });
        return null;
      }
      return explainWork(error);
    }
  };
  /** A ticket opened or answered. The answer is the whole review; a failure is shown where it was written. */
  const change = async (id: string, call: () => Promise<ReviewDetail>) => {
    try {
      const fresh = await changing(call);
      if (shown.current === id) put(fresh);
      void loadQueue();
    } catch (error) {
      const { code } = toHouseError(error);
      if (code === "DELIVERY_CHANGED") void stale(id, error);
      if (
        code === "TICKET_CLOSED" ||
        code === "NOT_YOUR_TICKET" ||
        code === "TICKET_NOT_FOUND" ||
        code === "REVIEW_NOT_FOUND"
      )
        void loadDetail(id);
      throw error;
    }
  };

  /* ---------- drawing ---------- */
  const work = detail?.task_id === chosen ? detail : null;
  const failure = trouble?.id === chosen ? trouble : null;
  return (
    <div className="page review-page" ref={page}>
      <Bar
        icon={<ClipboardCheck size={24} />}
        title={t("To review", "للمراجعة")}
        fact={
          queue &&
          (queue.waiting
            ? queue.points_pending === null
              ? t(`${queue.waiting} waiting for you`, `بانتظارك ${queue.waiting}`)
              : t(
                  `${queue.waiting} waiting for you, ${points(queue.points_pending)} pending`,
                  `بانتظارك ${queue.waiting}، ونقاط معلّقة: ${exact(queue.points_pending)}`,
                )
            : t("Nothing is waiting", "لا شيء بانتظارك"))
        }
      >
        {tabs}
      </Bar>
      {queue && queueTrouble && (
        <p className="work-stale" role="status">
          {t(
            "This could not be refreshed. You are seeing the last copy.",
            "تعذّر التحديث. ما تراه هو آخر نسخة.",
          )}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={refresh}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      {!queue ? (
        queueTrouble ? (
          <Failed
            message={l(queueTrouble)}
            onRetry={() => {
              setQueueTrouble(null);
              refresh();
            }}
          />
        ) : (
          <Loading />
        )
      ) : !chosen ? (
        <Empty
          art="laurel"
          title={t("Nothing is waiting for you", "لا يوجد عمل بانتظارك")}
          action={
            <Button icon={<RefreshCw size={16} />} onClick={refresh}>
              {t("Check again", "تحقق مرة أخرى")}
            </Button>
          }
        >
          {t(
            "When someone hands in work and it is your turn to accept it, it appears here.",
            "عندما يُسلَّم عمل ويحين دورك في القبول سيظهر هنا.",
          )}
        </Empty>
      ) : (
        <div className="split">
          <ul
            className="queue"
            aria-label={t("Work waiting, oldest first", "الأعمال المنتظرة، الأقدم أولًا")}
          >
            {items.map((one) => (
              <li key={one.task_id}>
                <button
                  type="button"
                  aria-pressed={one.task_id === chosen}
                  onClick={() => {
                    setPicked(one.task_id);
                    setChanged(null);
                  }}
                >
                  <Face who={one.by} size={34} />
                  <span>
                    <strong dir="auto">{one.title}</strong>
                    <small dir="auto">{one.by.name}</small>
                    <small>
                      {one.points === null
                        ? t("Points hidden", "النقاط مخفية")
                        : points(one.points)}
                      {t(", ", "، ")}
                      {dateTime(one.submitted_at)}
                    </small>
                  </span>
                  {one.state === "returned" ? (
                    <Badge tone="quiet">{t("Being fixed", "قيد الإصلاح")}</Badge>
                  ) : (
                    one.open_tickets > 0 && (
                      <Badge tone="warn" icon={<TicketIcon size={13} />}>
                        {one.open_tickets} {t("to close", "للإغلاق")}
                      </Badge>
                    )
                  )}
                </button>
              </li>
            ))}
          </ul>
          {work ? (
            <Work
              key={work.task_id}
              active={active}
              work={work}
              client={client}
              notify={notify}
              changed={changed?.id === work.task_id ? changed.text : null}
              verdicts={verdicts}
              onVerdict={(id, verdict) => setVerdicts((all) => ({ ...all, [id]: verdict }))}
              onAccept={accept}
              onChange={(call) => change(work.task_id, call)}
            />
          ) : failure ? (
            <div className="pane">
              <Failed
                message={l(failure.text)}
                onRetry={() => {
                  setTrouble(null);
                  void loadDetail(failure.id);
                }}
              />
            </div>
          ) : (
            <PaneLoading />
          )}
        </div>
      )}
    </div>
  );
}

function Work({
  active,
  work,
  client,
  notify,
  changed,
  verdicts,
  onVerdict,
  onAccept,
  onChange,
}: {
  active: boolean;
  work: ReviewDetail;
  client: ReviewClient;
  notify: Notify;
  changed: Name | null;
  verdicts: Record<string, Verdict>;
  onVerdict: (submissionId: string, verdict: Verdict) => void;
  onAccept: (
    work: ReviewDetail,
    verdict: Verdict,
    step: Turn,
    submissionId: string,
  ) => Promise<Name | null>;
  onChange: (call: () => Promise<ReviewDetail>) => Promise<void>;
}) {
  const { t, l, date } = useText();
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Name | null>(null);
  const [sending, setSending] = useState(false);
  const [writing, setWriting] = useState(false);
  const why = useRef<HTMLInputElement>(null);
  const creative = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLElement>(null);
  const live = liveSubmission(work.submissions);
  // The verdict belongs to one delivery: a new one starts clean.
  const verdict = (live && verdicts[live.id]) ?? emptyVerdict();
  const set = (patch: Partial<Verdict>) => {
    setRefused(null);
    if (live) onVerdict(live.id, { ...verdict, ...patch });
  };
  const step = work.chain.find((one) => one.state === "now");
  const last = step?.last ?? false;
  const problems = verdictProblems(verdict, work, last);
  const said = (field: VerdictField) => (tried && problems[field] ? l(problems[field]) : undefined);
  const { total, people } = payouts(
    work.shares,
    work.by,
    work.points,
    last && work.bonus ? verdict.bonus : 0,
  );
  const left = unclosed(work.tickets).length;
  const stops = blocking(work.tickets, last).length;
  const done = work.checklist.filter((one) => one.completed).length;
  const open = (submissionId: string | null, fileId: string, name: string) =>
    void client.openReviewFile(work.task_id, submissionId, fileId, name).catch((error: unknown) =>
      notify({
        title: t(`${name} was not opened`, `تعذّر فتح ${name}`),
        body: l(explainWork(error)),
        bad: true,
      }),
    );
  const accept = async () => {
    if (sending || !live || !step?.id) return;
    setTried(true);
    if (problems.why) return why.current?.focus();
    if (problems.creative) return creative.current?.focus();
    setSending(true);
    setRefused(await onAccept(work, verdict, { ...step, id: step.id }, live.id));
    setSending(false);
  };
  const toTickets = () =>
    pane.current
      ?.querySelector<HTMLElement>('.ticket-item:not([data-state="closed"]) .ticket-row')
      ?.focus();
  return (
    <article className="pane review-pane" ref={pane} aria-label={work.title}>
      {changed && (
        <p className="review-changed" role="alert">
          {l(changed)}
        </p>
      )}
      <header className="pane-head">
        <h2>
          <Crest house={work.house} size={30} rim="transparent" label={l(work.house.name)} />
          <span dir="auto">{work.title}</span>
        </h2>
        {work.points !== null && (
          <p className="review-points">
            <b className="num">{exact(work.points)}</b>
            <small>{t("points pending", "نقطة معلّقة")}</small>
          </p>
        )}
      </header>
      {work.test_result && (
        <Part title={t("Testing passed", "تم اجتياز الاختبار")}>
          <strong dir="auto">{work.test_result.reviewer}</strong>
          <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {work.test_result.note}
          </p>
        </Part>
      )}
      {work.awaiting_test && (
        <p className="review-changed" role="status">
          {t(
            "Waiting for testing. Select testers in Requests → Testing.",
            "بانتظار الاختبار. اختر المختبر من الطلبات ثم الاختبار.",
          )}
        </p>
      )}
      {work.points === null && <Veil />}
      <Chain steps={work.chain} />
      <Part title={t("What was handed in", "ما تم تسليمه")}>
        <SubmissionList submissions={work.submissions} onOpen={open} />
      </Part>
      {(work.time || work.screenshots !== null) && (
        <Part
          title={
            work.time && work.screenshots !== null
              ? t("Time and screenshots", "الوقت واللقطات")
              : work.time
                ? t("Time", "الوقت")
                : t("Screenshots", "اللقطات")
          }
        >
          {work.time && (
            <div className="review-time">
              <p className="tracked">
                <Clock size={20} />
                <b className="num">{l(duration(work.time.total_seconds))}</b>{" "}
                {t("tracked on this task", "مسجّلة على هذه المهمة")}
              </p>
              {work.time.people.length > 1 && (
                <ul>
                  {work.time.people.map((one) => (
                    <li key={one.person.id}>
                      <Face who={one.person} size={26} />
                      <span dir="auto">{one.person.name}</span>
                      <b className="num">{l(duration(one.seconds))}</b>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {/* Behind another tab the typed words stay, the pictures do not. */}
          {active && work.screenshots !== null && (
            <Shots
              key={work.task_id}
              client={client}
              taskId={work.task_id}
              total={work.screenshots}
            />
          )}
        </Part>
      )}
      <Part
        title={t("What was asked", "المطلوب")}
        note={
          work.deadline &&
          t(`Deadline ${date(work.deadline)}`, `موعد التسليم ${date(work.deadline)}`)
        }
      >
        {work.description ? (
          <p className="lead task-text" dir="auto">
            {work.description}
          </p>
        ) : (
          <p className="hint">{t("The task has no description.", "لا يوجد وصف للمهمة.")}</p>
        )}
        <DeliveryFiles
          files={work.attachments}
          onOpen={(fileId, name) => open(null, fileId, name)}
        />
        {work.checklist.length > 0 && (
          <div className="review-steps">
            <p>
              <CheckSquare size={16} />
              {t("Steps done: ", "الخطوات المكتملة: ")}
              <bdi className="num">
                {done}/{work.checklist.length}
              </bdi>
            </p>
            <ul>
              {work.checklist.map((one, i) => (
                <li key={i} data-done={one.completed || undefined}>
                  {one.completed ? <Check size={16} /> : <i aria-hidden="true" />}
                  <span dir="auto">{one.title}</span>
                  {!one.completed && <small>{t("Not done", "لم تكتمل")}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {work.metrics.length > 0 && <MetricBars metrics={work.metrics} />}
      </Part>
      {(work.tickets.length > 0 || work.can.open_ticket) && (
        <Part
          title={t("Tickets", "التذاكر")}
          note={
            left > 0
              ? t(`${left} not closed`, `غير مغلقة: ${left}`)
              : work.tickets.length > 0 && t("All closed", "أُغلقت كلها")
          }
        >
          <TicketDesk
            tickets={work.tickets}
            onReply={(ticketId, body: TicketReplyDraft) =>
              onChange(() => client.replyAsReviewer(work.task_id, ticketId, body))
            }
          />
          {work.can.open_ticket &&
            (writing ? (
              <NewTicket
                first={work.state === "review" && work.tickets.length === 0}
                name={work.by.name}
                onClose={() => setWriting(false)}
                onOpen={async (body) => {
                  await onChange(() =>
                    client.openTicket(work.task_id, { submission_id: live?.id ?? "", ...body }),
                  );
                  notify({
                    title: t("Ticket opened", "فُتحت التذكرة"),
                    body: t(`${work.by.name} has been told.`, `وصل الخبر إلى ${work.by.name}.`),
                  });
                }}
              />
            ) : (
              <Button
                className="ticket-new"
                icon={<TicketIcon size={16} />}
                onClick={() => setWriting(true)}
              >
                {work.tickets.length
                  ? t("Open another ticket", "افتح تذكرة أخرى")
                  : t("Open a ticket", "افتح تذكرة")}
              </Button>
            ))}
        </Part>
      )}
      {last && work.can.accept && (
        <Part title={t("Delivery quality · optional", "جودة التسليم · اختياري")}>
          <div
            className="delivery-stars"
            role="group"
            aria-label={t("Delivery quality", "جودة التسليم")}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                type="button"
                key={n}
                aria-label={t(`${n} out of 5`, `${n} من ٥`)}
                aria-pressed={verdict.quality === n}
                data-filled={n <= (verdict.quality ?? 0)}
                onClick={() => set({ quality: n })}
              >
                {n <= (verdict.quality ?? 0) ? "★" : "☆"}
              </button>
            ))}
            <button type="button" onClick={() => set({ quality: 0 })}>
              {t("Clear", "مسح")}
            </button>
          </div>
          <small>
            {t(
              "One rating for the delivery. No impact on points.",
              "تقييم واحد للتسليم كله، لا يغير النقاط.",
            )}
          </small>
        </Part>
      )}
      {last && work.can.accept && (work.bonus || work.creativity !== "off") && (
        <Part title={work.bonus ? t("Bonus", "المكافأة") : t("Creativity", "الإبداع")}>
          {work.creativity !== "off" && (
            <div className="field review-creative">
              <label className="check">
                <input
                  ref={creative}
                  type="checkbox"
                  checked={verdict.creative}
                  aria-invalid={Boolean(said("creative"))}
                  onChange={(event) => set({ creative: event.target.checked })}
                />
                <span>{t("This work is creative", "هذا العمل إبداعي")}</span>
              </label>
              {said("creative") && (
                <p className="field-error" role="alert">
                  {said("creative")}
                </p>
              )}
            </div>
          )}
          {work.bonus && (
            <>
              <label className="bonus-row">
                <span>
                  {t(
                    `Extra, up to ${work.bonus.max_percent}%`,
                    `إضافة حتى ${work.bonus.max_percent}%`,
                  )}
                </span>
                <input
                  type="range"
                  min={0}
                  max={work.bonus.max_percent}
                  value={verdict.bonus}
                  aria-valuetext={`${verdict.bonus}%`}
                  onChange={(event) => set({ bonus: Number(event.target.value) })}
                />
                <output className="num">{verdict.bonus}%</output>
              </label>
              {verdict.bonus > 0 && (
                <Field
                  label={
                    work.bonus.reason_required
                      ? t("Reason for the bonus", "سبب المكافأة")
                      : t("Reason for the bonus (optional)", "سبب المكافأة (اختياري)")
                  }
                  error={said("why")}
                >
                  {(id, note) => (
                    <input
                      ref={why}
                      id={id}
                      aria-describedby={note}
                      aria-invalid={Boolean(said("why"))}
                      required={work.bonus!.reason_required}
                      className="input"
                      dir="auto"
                      maxLength={1000}
                      value={verdict.why}
                      onChange={(event) => set({ why: event.target.value })}
                    />
                  )}
                </Field>
              )}
            </>
          )}
        </Part>
      )}
      {(last || people.length > 1) && (
        <Part
          title={t("Who receives the points", "من يحصل على النقاط")}
          note={
            verdict.bonus > 0 &&
            last &&
            work.points !== null &&
            total !== null &&
            t(
              `${exact(work.points)} and a ${verdict.bonus}% bonus make ${exact(total)}`,
              `${exact(work.points)} مع مكافأة ${verdict.bonus}% تساوي ${exact(total)}`,
            )
          }
        >
          <PayoutList payouts={people} />
        </Part>
      )}
      <footer className="pane-foot review-foot">
        {refused && (
          <p className="field-error" role="alert">
            {l(refused)}
          </p>
        )}
        {work.can.accept && stops === 0 ? (
          <Button
            kind="solid"
            icon={<Check size={17} />}
            aria-disabled={sending}
            onClick={() => void accept()}
          >
            {sending
              ? t("Accepting…", "جارٍ القبول…")
              : last && total !== null
                ? t(
                    `Accept and post ${exact(total)} ${total === 1 ? "point" : "points"}`,
                    `اقبل وأضف النقاط: ${exact(total)}`,
                  )
                : last
                  ? t("Accept the work", "اقبل العمل")
                  : t("Accept and pass on", "اقبل ومرّر العمل")}
          </Button>
        ) : (
          <p>
            {work.state === "returned"
              ? stops > 0
                ? t(
                    `${work.by.name} is fixing this. Close each ticket when it is solved; you can accept after the work is handed in again.`,
                    `العمل قيد الإصلاح لدى ${work.by.name}. أغلق كل تذكرة عند حلها، ويمكن القبول بعد إعادة التسليم.`,
                  )
                : t(
                    `You can accept after ${work.by.name} hands it in again.`,
                    `يمكن القبول بعد إعادة التسليم من ${work.by.name}.`,
                  )
              : t(
                  last
                    ? "Every ticket has to be closed before you accept this work."
                    : "Close your tickets before you accept this work.",
                  last ? "يجب إغلاق كل التذاكر قبل قبول العمل." : "أغلق تذاكرك قبل قبول العمل.",
                )}
          </p>
        )}
        {stops > 0 && (
          <Button icon={<TicketIcon size={16} />} onClick={toTickets}>
            {t("Go to the tickets", "انتقل إلى التذاكر")}
          </Button>
        )}
        {stops === 0 && work.can.open_ticket && !writing && (
          <Button icon={<TicketIcon size={16} />} onClick={() => setWriting(true)}>
            {t("Open a ticket", "افتح تذكرة")}
          </Button>
        )}
      </footer>
    </article>
  );
}

function NewTicket({
  first,
  name,
  onOpen,
  onClose,
}: {
  first: boolean;
  name: string;
  onOpen: (body: { title: string; body: string }) => Promise<void>;
  onClose: () => void;
}) {
  const { t, l } = useText();
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [left, setLeft] = useState({ title: false, body: false });
  const [refused, setRefused] = useState<Name | null>(null);
  const [sending, setSending] = useState(false);
  const boxes = { title: useRef<HTMLInputElement>(null), body: useRef<HTMLTextAreaElement>(null) };
  const { title: titleBox } = boxes;
  useEffect(() => {
    titleBox.current?.focus();
    titleBox.current?.scrollIntoView({ block: "center" });
  }, [titleBox]);
  const missing = { title: !draft.title.trim(), body: !draft.body.trim() };
  const set = (patch: Partial<typeof draft>) => {
    setRefused(null);
    setDraft((now) => ({ ...now, ...patch }));
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setLeft({ title: true, body: true });
    if (missing.title) return boxes.title.current?.focus();
    if (missing.body) return boxes.body.current?.focus();
    setSending(true);
    try {
      await onOpen({ title: draft.title.trim(), body: draft.body.trim() });
      onClose();
    } catch (error) {
      setRefused(explainWork(error));
      setSending(false);
    }
  };
  return (
    <form className="ticket-form" noValidate onSubmit={(event) => void send(event)}>
      <Field
        label={t("What is wrong", "ما المشكلة")}
        error={
          left.title && missing.title
            ? t("Name the problem in a few words.", "اكتب عنوانًا قصيرًا للمشكلة.")
            : undefined
        }
      >
        {(id, note) => (
          <input
            ref={boxes.title}
            id={id}
            aria-describedby={note}
            aria-invalid={left.title && missing.title}
            required
            className="input"
            dir="auto"
            maxLength={200}
            value={draft.title}
            onBlur={() => {
              if (draft.title) setLeft((now) => ({ ...now, title: true }));
            }}
            onChange={(event) => set({ title: event.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("What to change", "المطلوب تعديله")}
        error={
          left.body && missing.body
            ? t("Write what has to change, so it can be fixed.", "اكتب ما يجب تغييره ليتم إصلاحه.")
            : undefined
        }
      >
        {(id, note) => (
          <textarea
            ref={boxes.body}
            id={id}
            aria-describedby={note}
            aria-invalid={left.body && missing.body}
            required
            className="input"
            rows={3}
            dir="auto"
            maxLength={4000}
            value={draft.body}
            onChange={(event) => set({ body: event.target.value })}
          />
        )}
      </Field>
      {refused && (
        <p className="field-error" role="alert">
          {l(refused)}
        </p>
      )}
      {first && (
        <p className="hint">
          {t(
            `This sends the work back to ${name}. Open one ticket for each problem.`,
            `سيعود العمل إلى ${name}. افتح تذكرة لكل مشكلة.`,
          )}
        </p>
      )}
      <div className="row">
        <Button kind="solid" type="submit" aria-disabled={sending}>
          {sending
            ? t("Opening the ticket…", "جارٍ فتح التذكرة…")
            : t("Open the ticket", "افتح التذكرة")}
        </Button>
        <Button kind="quiet" onClick={onClose}>
          {t("Cancel", "إلغاء")}
        </Button>
      </div>
    </form>
  );
}

/* ---------- loading, in the real layout ---------- */
function PaneLoading() {
  const { t } = useText();
  return (
    <div className="pane" aria-busy="true" role="status">
      <span className="sr">{t("Loading the work", "جارٍ تحميل العمل")}</span>
      <Skeleton style={{ width: "60%", height: 28, justifySelf: "center" }} />
      <Skeleton style={{ width: 120, height: 44, justifySelf: "center" }} />
      <Skeleton style={{ height: 44 }} />
      <Skeleton style={{ width: "90%" }} />
      <Skeleton style={{ width: "70%" }} />
      <Skeleton style={{ height: 120, borderRadius: 12 }} />
    </div>
  );
}
function Loading() {
  return (
    <div className="split">
      <div className="queue" aria-hidden="true">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} style={{ height: 86, borderRadius: 14 }} />
        ))}
      </div>
      <PaneLoading />
    </div>
  );
}
