import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { BadgeCheck, ChevronLeft, Download, Link2, TriangleAlert } from "../kit/icons";
import { Badge, Button, Empty, Face, Field, Skeleton } from "../kit/kit";
import {
  askedFor, awardBody, checkReasons, choiceOf, phaseOf, safeLink, scale, shiftOf, sortBids,
  type Asked, type AwardErrors, type Reasons,
} from "../model/compare";
import { explain } from "../model/messages";
import { HouseError, type Comparison, type ManagedBid } from "../model/types";
import { saveBidFile, useAuctionActions, useComparison, useRefreshAuction } from "../queries/tasks";
import { AuctionControls, CloseNow } from "./AuctionControls";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { Clock, Envelopes, PointsRange } from "./auction-parts";
import { BidderNote, SealedBids } from "./SealedBids";

const NOTHING: Reasons = { choice: "", limit: "" };
const shown = (points: number) => points.toLocaleString("en-GB");

/** Every bid on one task side by side, and the choice between them. */
export function ComparePage({ taskId }: { taskId: string }) {
  const { t } = useText();
  const query = useComparison(taskId);
  const { data } = query;
  const missing = query.error instanceof HouseError && query.error.code === "AUCTION_NOT_FOUND";
  const phase = data && phaseOf(data.auction, Date.now() + query.offset);
  const fact = phase && { open: t("Open for bids", "مفتوحة للعروض"), closed: data.viewer === "reader" ? t("Waiting for your choice", "بانتظار اختيارك") : t("Waiting for a choice", "بانتظار الاختيار"), awarded: t("Awarded", "رُسّيت"), cancelled: t("Cancelled", "أُلغي المزاد") }[phase];
  return (
    <div className="page page-compare" aria-busy={query.isPending}>
      <Bar house={data?.house} title={data?.task.title ?? t("Compare bids", "مقارنة العروض")} fact={fact}
        back={data
          ? <Link to="/auction-houses/$houseId" params={{ houseId: data.house.id }} className="btn btn-quiet back"><ChevronLeft size={18} /><span>{t("Board", "اللوحة")}</span></Link>
          : <Link to="/auction-houses" className="btn btn-quiet back"><ChevronLeft size={18} /><span>{t("Houses", "الدور")}</span></Link>}>
        {data && <TaskLink data={data} className="btn btn-plain">{t("Open the task", "افتح المهمة")}</TaskLink>}
        <LanguageButton />
      </Bar>
      {data ? <Bids data={data} offset={query.offset} /> : query.isPending ? <Waiting /> : missing ? (
        <Empty art="gavel" title={t("This task was never published", "لم تُطرح هذه المهمة في مزاد")}
          action={<Link to="/auction-houses/task/$taskId" params={{ taskId }} className="btn btn-solid">{t("Open the task", "افتح المهمة")}</Link>}>
          {t("Publish it for bids from the task, and the bids appear here.", "انشرها للعروض من داخل المهمة، وستظهر العروض هنا.")}
        </Empty>
      ) : <FailedWith error={query.error} onRetry={() => void query.refetch()} />}
    </div>
  );
}
const TaskLink = ({ data, className, children }: { data: Comparison; className: string; children: ReactNode }) => (
  <Link to="/auction-houses/$houseId" params={{ houseId: data.house.id }} search={{ task: data.task.id }} className={className}>{children}</Link>
);

function Bids({ data, offset }: { data: Comparison; offset: number }) {
  const { t } = useText();
  const [chosen, setChosen] = useState<string | null>(null);
  const { standing, withdrawn } = sortBids(data.bids);
  const phase = phaseOf(data.auction, Date.now() + offset);
  const live = phase === "open" || phase === "closed";
  const winner = standing.find((bid) => bid.state === "won");
  const reader = data.viewer === "reader", bidder = data.viewer === "bidder";
  // Opening the sealed bids takes the pressed button away, so the focus goes to what it revealed.
  const list = useRef<HTMLDivElement>(null);
  const read = () => requestAnimationFrame(() => list.current?.focus());
  const pick = live && reader ? standing.find((bid) => bid.id === chosen && !choiceOf(bid, data.rules).refused) : undefined;
  return (
    <>
      <Scale data={data} standing={standing} offset={offset} lit={pick?.id ?? winner?.id} />
      {bidder && <BidderNote />}
      {phase === "awarded" && winner && <Awarded data={data} winner={winner} />}
      {phase === "awarded" && bidder && !winner && (
        <div className="outcome" role="status"><div><h2>{t("This task went to someone else", "ذهبت هذه المهمة إلى شخص آخر")}</h2></div></div>
      )}
      {phase === "cancelled" && (
        <div className="outcome is-cancelled" role="status"><div><h2>{t("This auction was cancelled", "أُلغي هذا المزاد")}</h2>
          {data.auction.cancel_reason && <p dir="auto">{data.auction.cancel_reason}</p>}
          <p className="hint">{reader ? t("Nobody won. Open the task to publish it again or give it to someone.", "لم يفز أحد. افتح المهمة لنشرها من جديد أو إسنادها مباشرة.") : t("Nobody won.", "لم يفز أحد.")}</p></div>
          <TaskLink data={data} className="btn btn-solid">{t("Open the task", "افتح المهمة")}</TaskLink></div>
      )}
      {live && <AuctionControls data={data} offset={offset} />}
      {data.viewer === "may_bid" ? <SealedBids data={data} open={phase === "open"} onRead={read} /> : standing.length > 0 ? (
        <div className="bids" ref={list} tabIndex={-1} role="group" aria-label={bidder ? t("Your bid", "عرضك") : t("Bids", "العروض")}>
          {standing.map((bid) => (
            <BidCard key={bid.id} bid={bid} data={data} phase={phase} chosen={pick?.id === bid.id} onChoose={() => setChosen(bid.id)} />
          ))}
        </div>
      ) : live && reader && (
        <Empty art="envelope" title={phase === "open" ? t("No bids yet", "لا توجد عروض بعد") : t("The auction closed without a bid", "أُغلق المزاد دون عروض")}>
          {phase === "open"
            ? t("Each bid appears here as soon as it is sealed.", "يظهر كل عرض هنا فور إغلاقه.")
            : t("Open it again with more time, or cancel it and change the points or who may bid.", "أعد فتحه بوقت إضافي، أو ألغِه وغيّر النقاط أو من يحق له التقديم.")}
        </Empty>
      )}
      {withdrawn.length > 0 && <Withdrawn bids={withdrawn} own={bidder} />}
      {pick && <AwardBar key={pick.id} data={data} bid={pick} open={phase === "open"} low={standing[0]!.points} onLeave={() => setChosen(null)} />}
    </>
  );
}

/** The points line: where each bid stands between the two limits. */
function Scale({ data, standing, offset, lit }: { data: Comparison; standing: ManagedBid[]; offset: number; lit?: string }) {
  const { t, date, dateTime, count } = useText();
  const refresh = useRefreshAuction();
  const { auction, task } = data;
  const phase = phaseOf(auction, Date.now() + offset);
  const { low, high, marks, lanes } = scale(standing, auction.min_points, auction.max_points);
  const said = marks.map((mark) => `${mark.bids.map((bid) => bid.person.name).join(t(", ", "، "))}: ${shown(mark.points)}`).join(t("; ", "؛ "));
  return (
    <section className="compare-top" aria-label={t("The auction", "المزاد")}>
      {phase === "open"
        ? <Clock big to={Date.parse(auction.closes_at)} offset={offset} soonHours={auction.closing_soon_hours} onEnd={() => refresh(task.id)} />
        : <p className="compare-closed">{t(`Bids closed ${dateTime(auction.closes_at)}`, `أُغلق التقديم في ${dateTime(auction.closes_at)}`)}</p>}
      {marks.length > 0 && (
        <div className="axis" role="img" style={{ "--lanes": lanes } as CSSProperties}
          aria-label={t(`Points from ${shown(low)} to ${shown(high)}. ${said}`, `النقاط من ${shown(low)} إلى ${shown(high)}. ${said}`)}>
          <span className="axis-end num">{shown(low)}</span>
          <div className="axis-line">
            {marks.map((mark) => (
              <span key={mark.points} className={`axis-mark${mark.bids.some((bid) => bid.id === lit) ? " is-chosen" : ""}`}
                style={{ insetInlineStart: `${mark.at}%`, "--lane": mark.lane } as CSSProperties} data-raised={mark.lane > 0 || undefined}>
                <span className="faces">{mark.bids.slice(0, 3).map((bid) => <Face key={bid.id} who={bid.person} size={40} />)}</span>
                <b className="num">{shown(mark.points)}{mark.bids.length > 3 && ` ×${mark.bids.length}`}</b>
              </span>
            ))}
          </div>
          <span className="axis-end num">{shown(high)}</span>
        </div>
      )}
      <dl className="compare-facts">
        <div><dt>{t("Bids", "العروض")}</dt><dd><Envelopes count={data.viewer === "reader" ? standing.length : data.bid_count} /></dd></div>
        <div><dt>{t("May bid", "يحق لهم التقديم")}</dt><dd>{count(auction.invited_count, ["person", "people"], ["شخص واحد", "شخصان", "أشخاص", "شخصًا"])}
          {auction.audience !== "house" && <small dir="auto">{[...auction.teams, ...auction.people].slice(0, 4).map((one) => one.name).join(t(", ", "، "))}{auction.teams.length + auction.people.length > 4 && "…"}</small>}</dd></div>
        <div><dt>{t("Points", "النقاط")}</dt><dd><PointsRange min={auction.min_points} max={auction.max_points} /></dd></div>
        <div><dt>{t("Deadline", "موعد التسليم")}</dt><dd>{task.deadline ? date(task.deadline) : t("None", "بدون موعد")}{auction.negotiable && phase !== "awarded" && <small>{t("Negotiable", "قابل للتفاوض")}</small>}</dd></div>
      </dl>
    </section>
  );
}

function BidCard({ bid, data, phase, chosen, onChoose }: {
  bid: ManagedBid; data: Comparison; phase: Comparison["auction"]["state"]; chosen: boolean; onChoose: () => void;
}) {
  const { t, points, dateTime } = useText();
  const { refused, needsLimit } = choiceOf(bid, data.rules);
  const live = data.viewer === "reader" && (phase === "open" || phase === "closed");
  const { max_open_tasks: limit } = data.rules;
  const heading = useId();
  return (
    <article className={`bid${chosen || bid.state === "won" ? " is-chosen" : ""}${bid.state === "lost" && phase === "awarded" ? " is-lost" : ""}`} aria-labelledby={heading}>
      <header><Face who={bid.person} size={58} /><h2 id={heading} dir="auto">{bid.person.name}</h2>
        {bid.lowest && data.viewer === "reader" && <Badge tone="info">{t("Lowest", "الأقل")}</Badge>}</header>
      <p className="bid-price"><span className="num" aria-hidden="true">{shown(bid.points)}</span><small aria-hidden="true">{t(bid.points === 1 ? "point" : "points", "نقطة")}</small><span className="sr">{points(bid.points)}</span></p>
      <PromisedDate bid={bid} deadline={data.task.deadline} own={data.viewer === "bidder"} />
      <Proposal text={bid.proposal} />
      <BidLinks bid={bid} taskId={data.task.id} house={data.house} />
      <dl className="bid-record">
        {bid.open_tasks !== null && data.viewer === "reader" && (
          <div><dt>{t("Open tasks", "مهام مفتوحة")}</dt><dd className={bid.at_limit ? "ink-warn" : ""}><span className="num">{bid.open_tasks}</span>{bid.at_limit && limit !== null && t(`House limit is ${limit}`, `حد الدار ${limit}`)}</dd></div>
        )}
        <div><dt>{t("Sent", "وقت الإرسال")}</dt><dd>{dateTime(bid.sent_at)}</dd></div>
      </dl>
      {live && (refused || needsLimit) && (
        <p className="limit-note"><TriangleAlert size={16} />{refused === "left" ? t("No longer takes part in this house, so this bid cannot be chosen.", "لم يعد صاحب العرض مشاركًا في هذه الدار، فلا يمكن اختيار عرضه.")
          : refused === "limit" ? t("Cannot be chosen until one of these open tasks is finished.", "لا يمكن اختيار هذا العرض حتى تكتمل إحدى المهام المفتوحة.")
          : t("Already at the house limit. You can still choose this bid with a written reason.", "بلغ صاحب العرض حد الدار. ما زال بإمكانك اختيار العرض مع كتابة السبب.")}</p>
      )}
      {live && !refused && (
        <Button kind={chosen ? "solid" : "plain"} aria-pressed={chosen} aria-describedby={heading} onClick={onChoose}>{chosen ? t("Chosen", "تم الاختيار") : t("Choose this bid", "اختر هذا العرض")}</Button>
      )}
      {bid.state === "won" && <Badge tone="good" icon={<BadgeCheck size={14} />}>{t("Won", "فائز")}</Badge>}
    </article>
  );
}

/** The date this bidder promises, measured against the task's own. */
function PromisedDate({ bid, deadline, own }: { bid: ManagedBid; deadline: string | null; own: boolean }) {
  const { t, date, count } = useText();
  // The server sends the deadline bidders were shown, also after an award has moved the task's own.
  const shift = shiftOf(bid.proposed_deadline, deadline);
  const days = (n: number) => count(n, ["day", "days"], ["يوم واحد", "يومين", "أيام", "يومًا"]);
  const when = bid.proposed_deadline ?? deadline;
  return (
    <div className="bid-date">
      {when ? date(when) : t("No deadline", "بدون موعد تسليم")}
      {when && <span className={shift && shift > 0 ? "ink-warn" : shift && shift < 0 ? "ink-good" : ""}>
        {bid.proposed_deadline === null || shift === 0 ? (own ? t("The task's date", "موعد المهمة") : t("Your date", "الموعد الذي حددته"))
          : shift === null || own ? t("Proposed date", "موعد مقترح")
          : shift < 0 ? t(`${days(-shift)} earlier than your date`, `أبكر من موعدك بـ ${days(-shift)}`) : t(`${days(shift)} later than your date`, `بعد موعدك بـ ${days(shift)}`)}</span>}
      {bid.deadline_reason && <q dir="auto">{bid.deadline_reason}</q>}
    </div>
  );
}

function Proposal({ text }: { text: string | null }) {
  const { t } = useText();
  const [all, setAll] = useState(false);
  if (!text) return <p className="bid-text is-none">{t("No written proposal", "بدون نص مكتوب")}</p>;
  const long = text.length > 320 || text.split("\n").length > 7;
  return (
    <div className="bid-text">
      <p dir="auto" className={long && !all ? "is-cut" : ""}>{text}</p>
      {long && <Button kind="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t("Show less", "عرض أقل") : t("Read all of it", "اقرأ النص كاملًا")}</Button>}
    </div>
  );
}

function BidLinks({ bid, taskId, house }: { bid: ManagedBid; taskId: string; house: Comparison["house"] }) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const [saving, setSaving] = useState<string | null>(null);
  const link = safeLink(bid.link);
  const save = async (file: ManagedBid["files"][number]) => {
    if (saving) return;
    setSaving(file.id);
    try { await saveBidFile(taskId, bid.id, file.id, file.file_name); }
    catch (error) { notify({ bad: true, house, title: t("The file was not downloaded", "لم يُنزَّل الملف"), body: l(explain(error)) }); }
    finally { setSaving(null); }
  };
  return (
    <ul className="bid-links">
      {link && <li><a href={link.href} target="_blank" rel="noopener noreferrer" title={link.href}><Link2 size={15} /><bdi>{link.host}</bdi><span className="sr">{t("(opens in a new tab)", "(يُفتح في تبويب جديد)")}</span></a></li>}
      {!link && bid.link && <li><Link2 size={15} /><bdi>{bid.link}</bdi></li>}
      {bid.files.map((file) => (
        <li key={file.id}><button type="button" aria-busy={saving === file.id} aria-label={t(`Download ${file.file_name}`, `نزّل ${file.file_name}`)} onClick={() => void save(file)}><Download size={15} /><bdi>{file.file_name}</bdi></button></li>
      ))}
      {!bid.link && !bid.files.length && <li className="is-none">{t("No link or file", "لا يوجد رابط أو ملف")}</li>}
    </ul>
  );
}

function Withdrawn({ bids, own }: { bids: ManagedBid[]; own: boolean }) {
  const { t, points, dateTime } = useText();
  return (
    <section className="withdrawn" aria-label={t("Withdrawn bids", "عروض مسحوبة")}>
      <h2>{t("Withdrawn", "عروض مسحوبة")}</h2>
      <ul>{bids.map((bid) => (
        <li key={bid.id}><Face who={bid.person} size={32} /><strong dir="auto">{bid.person.name}</strong><span>{points(bid.points)}</span>
          {bid.withdrawn_at && <small>{t(`Withdrawn ${dateTime(bid.withdrawn_at)}`, `سُحب في ${dateTime(bid.withdrawn_at)}`)}</small>}</li>
      ))}</ul>
      <p className="hint">{own ? t("You withdrew this bid, so you cannot bid on this task again.", "سحبت هذا العرض، فلا يمكنك التقديم على هذه المهمة مرة أخرى.") : t("These can no longer be chosen, and the same person cannot bid on this task again.", "لا يمكن اختيار هذه العروض، ولا يمكن لأصحابها التقديم على هذه المهمة مرة أخرى.")}</p>
    </section>
  );
}

/** Stays in view once a bid is chosen: what is about to happen, and the reasons it needs. */
function AwardBar({ data, bid, open, low, onLeave }: { data: Comparison; bid: ManagedBid; open: boolean; low: number; onLeave: () => void }) {
  const { t, l, points } = useText();
  const { notify } = useAuction();
  const refresh = useRefreshAuction();
  const { award } = useAuctionActions(data.task.id);
  const [reasons, setReasons] = useState<Reasons>(NOTHING);
  const [asked, setAsked] = useState<Asked>({ choice: false, limit: false });
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [closing, setClosing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const busy = useRef(false);
  // Closing from here swaps the question for the award form, so the focus moves to its first control.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) form.current?.querySelector<HTMLElement>("input, button")?.focus();
    wasOpen.current = open;
  }, [open]);
  const own = choiceOf(bid, data.rules);
  const needs: Asked = { choice: own.needsChoice || asked.choice, limit: own.needsLimit || asked.limit };
  const errors: AwardErrors = tried ? checkReasons(needs, reasons) : {};
  const name = bid.person.name, limit = data.rules.max_open_tasks;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    setTried(true);
    setRefusal(undefined);
    if (Object.keys(checkReasons(needs, reasons)).length)
      return requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    busy.current = true;
    try {
      await award.mutateAsync(awardBody(bid.id, needs, reasons));
      notify({ title: t("Task awarded", "رُسّيت المهمة"), body: t(`${name} now holds “${data.task.title}” for ${points(bid.points)}.`, `أُسندت «${data.task.title}» إلى ${name} مقابل ${points(bid.points)}.`), house: data.house });
    } catch (error) {
      const more = error instanceof HouseError ? askedFor(error.code, error.details) : { choice: false, limit: false };
      if (more.choice || more.limit) {
        setAsked((now) => ({ choice: now.choice || more.choice, limit: now.limit || more.limit }));
        // The new question starts clean; the refusal above says why it appeared.
        setTried(false);
      }
      setRefusal(l(explain(error)));
      refresh(data.task.id);
    } finally {
      busy.current = false;
    }
  };
  const field = (key: keyof Reasons, label: string) => needs[key] && (
    <Field label={label} error={errors[key] && l(errors[key])} hint={t("Kept with the award. Bidders never see it.", "يُحفظ مع قرار الترسية ولا يراه المتقدمون.")}>
      {(id, note) => <input id={id} aria-describedby={note} aria-invalid={Boolean(errors[key])} aria-required maxLength={1000} className="input" dir="auto" value={reasons[key]}
        onChange={(event) => setReasons((now) => ({ ...now, [key]: event.target.value }))} />}
    </Field>
  );
  if (open)
    return (
      <div className="award-bar" role="region" aria-label={t("Your choice", "اختيارك")}>
        <div role="status"><strong>{t(`${name}, ${points(bid.points)}`, `${name}، ${points(bid.points)}`)}</strong>
          <p>{t("The auction is still open, so a better bid may arrive. It must close before you award the task.", "ما زال المزاد مفتوحًا وقد يصل عرض أفضل. يجب إغلاقه قبل ترسية المهمة.")}</p></div>
        {closing ? <CloseNow data={data} done={() => setClosing(false)} /> : (
          <div className="row"><Button kind="solid" onClick={() => setClosing(true)}>{t("Close now", "أغلق الآن")}</Button>
            <Button kind="quiet" onClick={onLeave}>{t("Wait for more bids", "انتظر عروضًا أخرى")}</Button></div>
        )}
      </div>
    );
  return (
    <form ref={form} className="award-bar" noValidate aria-label={t("Award the task", "ترسية المهمة")} aria-busy={award.isPending} onSubmit={(event) => void send(event)}>
      <div role="status"><strong>{t(`Award to ${name} for ${points(bid.points)}`, `الترسية على ${name} مقابل ${points(bid.points)}`)}</strong>
        {!needs.choice && !needs.limit && <p>{bid.lowest ? t("This is the lowest bid, so no reason is needed.", "هذا أقل عرض، فلا حاجة إلى ذكر السبب.") : t("This house does not ask for a reason.", "لا تطلب هذه الدار ذكر السبب.")}</p>}</div>
      {field("choice", low < bid.points ? t(`Why not the lowest bid of ${shown(low)}?`, `لماذا لم تختر أقل عرض (${shown(low)})؟`) : t("Why this bid and not a lower one?", "لماذا هذا العرض وليس عرضًا أقل؟"))}
      {field("limit", limit === null ? t(`Why should ${name} take one more task?`, `لماذا تُسند مهمة إضافية إلى ${name}؟`) : t(`Why ${name}, who is at the limit of ${limit}?`, `لماذا ${name} مع بلوغ الحد (${limit})؟`))}
      {refusal && <p className="field-error award-refused" role="alert">{refusal}</p>}
      <div className="row"><Button kind="solid" type="submit" aria-disabled={award.isPending}>{award.isPending ? t("Awarding", "جارٍ الترسية") : t("Award the task", "أرسِ المهمة")}</Button>
        <Button kind="quiet" onClick={onLeave}>{t("Keep comparing", "تابع المقارنة")}</Button></div>
    </form>
  );
}

function Awarded({ data, winner }: { data: Comparison; winner: ManagedBid }) {
  const { t, points } = useText();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone, so the result takes the focus. On a later visit it stays put.
  useEffect(() => { if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="outcome is-awarded">
      <Face who={winner.person} size={52} />
      <div><h2 ref={heading} tabIndex={-1}>{t(`Awarded to ${winner.person.name} for ${points(winner.points)}`, `رست على ${winner.person.name} مقابل ${points(winner.points)}`)}</h2>
        {winner.choice_reason && <p dir="auto"><b>{t("Why this bid: ", "سبب اختيار العرض: ")}</b>{winner.choice_reason}</p>}
        {winner.over_limit_reason && <p dir="auto"><b>{t("Why over the limit: ", "سبب تجاوز الحد: ")}</b>{winner.over_limit_reason}</p>}</div>
      <TaskLink data={data} className="btn btn-solid">{t("Open the task", "افتح المهمة")}</TaskLink>
    </div>
  );
}

function Waiting() {
  const { t } = useText();
  return (
    <><p className="sr" role="status">{t("Loading the bids", "جارٍ تحميل العروض")}</p>
      <div className="compare-top is-waiting" aria-hidden="true"><Skeleton style={{ width: 220, height: 84, borderRadius: 18 }} /><Skeleton style={{ width: "min(640px, 90%)", height: 6, marginBlock: 44 }} /><Skeleton style={{ width: 320 }} /></div>
      <div className="bids" aria-hidden="true">{[0, 1, 2].map((i) => (
        <div key={i} className="bid is-waiting"><Skeleton style={{ width: 58, height: 58, borderRadius: "50%" }} /><Skeleton style={{ width: 90, height: 62 }} /><Skeleton style={{ width: "60%" }} /><Skeleton style={{ width: "100%", height: 64 }} /><Skeleton style={{ width: "50%" }} /></div>
      ))}</div></>
  );
}
