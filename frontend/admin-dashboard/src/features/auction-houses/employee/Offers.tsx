import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { Check, ChevronLeft, Clock, HeartHandshake, RefreshCw } from "../kit/icons";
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
import { Pennons } from "../kit/shares";
import { toHouseError } from "../model/errors";
import { explainWork } from "../model/handing-in";
import { SHARE_STATES, exact } from "../model/helper-shares";
import type { EmployeeClient, Name, Offer, Offers as Answer } from "../model/types";
import "./employee.css";

type Notify = (notice: Omit<Notice, "id">) => void;

/** Shares other people offered to the reader, and the answer to each. */
export function Offers({
  client,
  offers,
  trouble,
  taskId,
  onPick,
  onRetry,
  onAnswered,
  onBack,
  onWork,
  tabs,
  toasts,
  notify,
}: {
  client: EmployeeClient;
  offers: Answer | null;
  trouble: Name | null;
  taskId: string | null;
  onPick: (taskId: string) => void;
  onRetry: () => void;
  /** The list after an answer. */
  onAnswered: (fresh: Answer) => void;
  onBack: () => void;
  onWork: (taskId: string) => void;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: Notify;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLDivElement>(null);
  /** The share accepted a moment ago: only that one is seen being sealed. */
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    page.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView({ block: "start" });
  }, []);
  const items = offers?.items ?? [];
  const offer = items.find((one) => one.task.id === taskId) ?? items[0];
  const shown = offer?.task.id;
  useEffect(() => {
    if (shown) void client.seen(shown);
  }, [client, shown]);
  return (
    <div
      className="page offers-page"
      ref={page}
      tabIndex={-1}
      role="group"
      aria-label={t("Shares offered to you", "حصص معروضة عليك")}
    >
      <Bar
        icon={<HeartHandshake size={24} />}
        title={t("Shares offered to you", "حصص معروضة عليك")}
        fact={
          offers &&
          (offers.waiting
            ? t(`${offers.waiting} waiting for your answer`, `بانتظار ردك: ${offers.waiting}`)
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
        {tabs}
      </Bar>
      {offers && trouble && (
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
      {!offers ? (
        trouble ? (
          <Failed message={l(trouble)} onRetry={onRetry} />
        ) : (
          <Loading />
        )
      ) : !offer ? (
        <Empty
          art="banners"
          title={t("No share is offered to you", "لا توجد حصة معروضة عليك")}
          action={<Button onClick={onBack}>{t("Go to my work", "انتقل إلى أعمالي")}</Button>}
        >
          {t(
            "When someone in your house offers you part of their work, the share and its points appear here.",
            "عندما يُعرض عليك جزء من عمل في دارك ستظهر هنا الحصة ونقاطها.",
          )}
        </Empty>
      ) : (
        <div className="split">
          <ul className="queue" aria-label={t("Offers", "العروض")}>
            {items.map((one) => (
              <li key={one.task.id}>
                <button
                  type="button"
                  aria-pressed={one === offer}
                  onClick={() => {
                    setFresh(null);
                    onPick(one.task.id);
                  }}
                >
                  <Face who={one.from} size={34} />
                  <span>
                    <strong dir="auto">{one.task.title}</strong>
                    <small dir="auto">{one.from.name}</small>
                  </span>
                  <Badge tone={SHARE_STATES[one.share.state].tone}>
                    {one.share.state === "waiting"
                      ? t("Needs your answer", "بانتظار ردك")
                      : l(SHARE_STATES[one.share.state].name)}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
          <Pane
            key={offer.task.id}
            offer={offer}
            client={client}
            fresh={fresh === offer.task.id}
            notify={notify}
            onRetry={onRetry}
            onWork={onWork}
            onAnswered={(answer, accepted) => {
              setFresh(accepted ? offer.task.id : null);
              onPick(offer.task.id);
              onAnswered(answer);
            }}
          />
        </div>
      )}
      {toasts}
    </div>
  );
}

function Pane({
  offer,
  client,
  fresh,
  notify,
  onRetry,
  onAnswered,
  onWork,
}: {
  offer: Offer;
  client: EmployeeClient;
  fresh: boolean;
  notify: Notify;
  onRetry: () => void;
  onAnswered: (answer: Answer, accepted: boolean) => void;
  onWork: (taskId: string) => void;
}) {
  const { t, l, date } = useText();
  const [saying, setSaying] = useState(false);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [refused, setRefused] = useState<Name | null>(null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (saying) box.current?.focus();
  }, [saying]);
  const { task, share, now, shares, from } = offer;
  const waiting = share.state === "waiting";
  const leaving = share.percent === 0;
  const me = shares.helpers.find((line) => line.offer?.id === share.id || line.now?.id === share.id)
    ?.person.id;
  const answer = async (accept: boolean) => {
    if (busy) return;
    setBusy(accept ? "accept" : "decline");
    setRefused(null);
    try {
      const list = accept
        ? await client.acceptShare(task.id, { share_id: share.id, points: share.points })
        : await client.declineShare(task.id, { share_id: share.id, reason: why.trim() || null });
      const title = accept
        ? leaving
          ? t("You left the task", "تركت المهمة")
          : t("Share accepted", "قُبلت الحصة")
        : now
          ? t("Your share stays as it was", "بقيت حصتك كما هي")
          : t("Share declined", "رُفضت الحصة");
      notify({
        title,
        body: t(`${from.name} has been told.`, `وصل الخبر إلى ${from.name}.`),
        house: offer.house,
      });
      onAnswered(list, accept && !leaving);
    } catch (error) {
      const { code } = toHouseError(error);
      setRefused(
        code === "NOT_IN_HOUSE"
          ? {
              en: "You are no longer in this house, so this share cannot be accepted.",
              ar: "لم تعد ضمن هذه الدار، لذلك لا يمكن قبول هذه الحصة.",
            }
          : explainWork(error),
      );
      if (["OFFER_CHANGED", "SHARE_NOT_FOUND", "NOT_IN_HOUSE"].includes(code)) onRetry();
    }
    setBusy(null);
  };
  return (
    <article
      className="pane offer"
      data-state={share.state}
      data-fresh={fresh || undefined}
      aria-label={task.title}
    >
      <header className="pane-head">
        <p className="offer-from">
          <Face who={from} size={30} />
          <span>
            {leaving && waiting
              ? t(`${from.name} asks you to leave this task`, `طلب بترك هذه المهمة من ${from.name}`)
              : now && waiting
                ? t(`${from.name} wants to change your share`, `طلب بتغيير حصتك من ${from.name}`)
                : t(`${from.name} is asking for your help`, `طلب مساعدتك: ${from.name}`)}
          </span>
        </p>
        <h2>
          <Crest house={offer.house} size={26} rim="transparent" />
          <span dir="auto">{task.title}</span>
        </h2>
        {share.job && (
          <p className="lead task-text" dir="auto">
            {share.job}
          </p>
        )}
      </header>
      <Pennons shares={shares} {...(me && { me })} />
      <div className="offer-answer">
        {!saying && share.state !== "declined" && !leaving && (
          <p className="offer-sum">
            <b className="num">{exact(share.points)}</b>
            <span>
              {t(
                `${share.points === 1 ? "point" : "points"} for you, ${share.percent}% of ${exact(shares.total)}`,
                `نقطة لك، وهي ${share.percent}% من ${exact(shares.total)}`,
              )}
            </span>
          </p>
        )}
        {now && (waiting || share.state === "approval") && !saying && (
          <p className="offer-now">
            {leaving
              ? t(
                  `If you agree, your ${now.percent}%, ${exact(now.points)} points, goes back to ${from.name}.`,
                  `عند موافقتك تعود حصتك ${now.percent}%، أي ${exact(now.points)} نقطة، إلى ${from.name}.`,
                )
              : t(
                  `You have ${now.percent}%, ${exact(now.points)} points, now. It stays until the change is settled.`,
                  `حصتك الآن ${now.percent}%، أي ${exact(now.points)} نقطة، وتبقى حتى يُحسم التغيير.`,
                )}
          </p>
        )}
        {waiting && !saying && (
          <div className="row">
            <Button kind="solid" aria-disabled={busy !== null} onClick={() => void answer(true)}>
              {busy === "accept"
                ? t("Saving…", "جارٍ الحفظ…")
                : leaving
                  ? t("Leave the task", "اترك المهمة")
                  : now
                    ? t("Accept the change", "اقبل التغيير")
                    : t("Accept the share", "اقبل الحصة")}
            </Button>
            <Button aria-disabled={busy !== null} onClick={() => setSaying(true)}>
              {leaving
                ? t("Stay on the task", "ابقَ في المهمة")
                : now
                  ? t("Keep my share", "أبقِ حصتي")
                  : t("Decline", "ارفض")}
            </Button>
          </div>
        )}
        {waiting && saying && (
          <form
            className="offer-no"
            onSubmit={(event) => {
              event.preventDefault();
              void answer(false);
            }}
          >
            <Field
              label={t("Reason (optional)", "السبب (اختياري)")}
              hint={t(`${from.name} will see it.`, `سيظهر السبب لدى ${from.name}.`)}
            >
              {(id, note) => (
                <input
                  ref={box}
                  id={id}
                  aria-describedby={note}
                  className="input"
                  dir="auto"
                  maxLength={1000}
                  value={why}
                  onChange={(event) => setWhy(event.target.value)}
                />
              )}
            </Field>
            <div className="row">
              <Button kind={now ? "solid" : "danger"} type="submit" aria-disabled={busy !== null}>
                {busy === "decline"
                  ? t("Saving…", "جارٍ الحفظ…")
                  : leaving
                    ? t("Stay on the task", "ابقَ في المهمة")
                    : now
                      ? t("Keep my share", "أبقِ حصتي")
                      : t("Decline the share", "ارفض الحصة")}
              </Button>
              <Button kind="quiet" onClick={() => setSaying(false)}>
                {t("Go back", "رجوع")}
              </Button>
            </div>
          </form>
        )}
        {refused && (
          <p className="field-error" role="alert">
            {l(refused)}
          </p>
        )}
        {share.state === "approval" && (
          <p className="offer-done">
            <Clock size={18} />
            {t(
              "You accepted. The house manager still has to approve.",
              "قبلتَ الحصة، وتبقى موافقة إدارة الدار.",
            )}
          </p>
        )}
        {share.state === "accepted" && (
          <>
            <p className="offer-done is-good">
              <Check size={18} />
              {t(
                "You're in. This task is now in your work.",
                "انضممت إلى العمل، والمهمة الآن ضمن أعمالك.",
              )}
            </p>
            <Button kind="solid" onClick={() => onWork(task.id)}>
              {t("Open the task", "افتح المهمة")}
            </Button>
          </>
        )}
        {share.state === "declined" && (
          <>
            <p className="offer-done">
              {now
                ? t(
                    `You kept your ${now.percent}%, ${exact(now.points)} points.`,
                    `أبقيت حصتك ${now.percent}%، أي ${exact(now.points)} نقطة.`,
                  )
                : t(
                    `You declined. ${from.name} will set the shares again.`,
                    `رفضت الحصة، وستُحدَّد الحصص من جديد من جهة ${from.name}.`,
                  )}
            </p>
            {now && (
              <Button onClick={() => onWork(task.id)}>{t("Open the task", "افتح المهمة")}</Button>
            )}
          </>
        )}
      </div>
      <dl className="facts offer-facts">
        <div>
          <dt>{t("Deadline", "موعد التسليم")}</dt>
          <dd>{task.deadline ? date(task.deadline) : t("None", "دون موعد")}</dd>
        </div>
        <div>
          <dt>{t("House", "الدار")}</dt>
          <dd dir="auto">{l(offer.house.name)}</dd>
        </div>
        <div>
          <dt>{t("Points are added", "تُضاف النقاط")}</dt>
          <dd>{t("when the work is accepted", "عند قبول العمل")}</dd>
        </div>
      </dl>
    </article>
  );
}

/** On My work: the one thing here that somebody else is waiting for. */
export function OfferStrip({
  offers,
  waiting,
  onOpen,
}: {
  offers: Answer | null;
  waiting: number;
  onOpen: (taskId: string | null) => void;
}) {
  const { t, points } = useText();
  const open = offers?.items.filter((one) => one.share.state === "waiting") ?? [];
  const first = open[0];
  const count = offers ? open.length : waiting;
  if (!count) return null;
  return (
    <div
      className="offer-strip"
      role="group"
      aria-label={t("Shares offered to you", "حصص معروضة عليك")}
    >
      {first ? <Face who={first.from} size={34} /> : <HeartHandshake size={26} />}
      <p>
        <strong>
          {count > 1 || !first
            ? t(
                `${count} ${count === 1 ? "share is" : "shares are"} waiting for your answer`,
                `حصص بانتظار ردك: ${count}`,
              )
            : first.share.percent === 0
              ? t(
                  `${first.from.name} asks you to leave a task`,
                  `طلب بترك مهمة من ${first.from.name}`,
                )
              : t(`${first.from.name} is asking for your help`, `طلب مساعدتك: ${first.from.name}`)}
        </strong>
        {first && (
          <span>
            <bdi>{first.task.title}</bdi>
            {first.share.percent > 0 && (
              <>
                {t(", ", "، ")}
                {points(first.share.points)}
              </>
            )}
          </span>
        )}
      </p>
      <Button kind="solid" onClick={() => onOpen(first?.task.id ?? null)}>
        {count > 1 ? t("See the offers", "افتح العروض") : t("See the offer", "افتح العرض")}
      </Button>
    </div>
  );
}

function Loading() {
  const { t } = useText();
  return (
    <div className="split" aria-busy="true" role="status">
      <span className="sr">{t("Loading the offers", "جارٍ تحميل العروض")}</span>
      <div className="queue">
        <Skeleton style={{ height: 90, borderRadius: 14 }} />
      </div>
      <div className="pane">
        <Skeleton style={{ width: 220, height: 28, justifySelf: "center" }} />
        <Skeleton style={{ height: 150, borderRadius: 12 }} />
        <Skeleton style={{ width: 260, height: 48, justifySelf: "center" }} />
      </div>
    </div>
  );
}
