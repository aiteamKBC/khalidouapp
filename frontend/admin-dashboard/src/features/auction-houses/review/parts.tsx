import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Check, ChevronDown, FileText, Send, Sparkles } from "../kit/icons";
import { HiddenValue } from "../kit/routines";
import { Badge, Button, Face, Field, Who, useDraft } from "../kit/kit";
import { STEP_STATES, TICKET_STATES, explainWork, ticketOrder } from "../model/handing-in";
import { exact } from "../model/helper-shares";
import type {
  DeliveryFile,
  Name,
  Payout,
  Step,
  Submission,
  Ticket,
  TicketReplyDraft,
} from "../model/types";
import { fileSize } from "../model/work";
import "./review.css";

/** Everyone who accepts, in order. The last step belongs to whichever house manager takes it. */
export function Chain({ steps }: { steps: Step[] }) {
  const { t, l, dateTime } = useText();
  return (
    <ol
      className="chain chain-row"
      aria-label={t("Who accepts, in order", "من يقبل العمل، بالترتيب")}
    >
      {steps.map((step, i) => {
        const done = step.state === "accepted";
        return (
          <li
            key={i}
            className={done ? "is-done" : step.state === "now" ? "is-now" : ""}
            aria-current={step.state === "now" ? "step" : undefined}
          >
            <span className="chain-dot" aria-hidden="true">
              {done ? <Check size={14} /> : <span className="num">{i + 1}</span>}
            </span>
            <span>
              <strong dir="auto">{step.person?.name ?? t("A house manager", "إدارة الدار")}</strong>
              <small>
                {l(STEP_STATES[step.state])}
                {step.decided_at && (
                  <>
                    {t(", ", "، ")}
                    {dateTime(step.decided_at)}
                  </>
                )}
              </small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Delivered({
  one,
  onOpen,
}: {
  one: Submission;
  onOpen: (fileId: string, name: string) => void;
}) {
  const { t } = useText();
  return (
    <>
      {one.note ? (
        <p className="lead task-text" dir="auto">
          {one.note}
        </p>
      ) : (
        one.files.length === 0 && (
          <p className="hint">
            {t("Nothing was written with this delivery.", "لا توجد ملاحظة مع هذا التسليم.")}
          </p>
        )
      )}
      {one.creativity && (
        <div className="said-creative">
          <strong>
            <Sparkles size={15} />
            {t("What is creative here", "الجانب الإبداعي")}
          </strong>
          <p className="task-text" dir="auto">
            {one.creativity}
          </p>
        </div>
      )}
      <DeliveryFiles files={one.files} onOpen={onOpen} />
    </>
  );
}
export function DeliveryFiles({
  files,
  onOpen,
}: {
  files: DeliveryFile[];
  onOpen: (fileId: string, name: string) => void;
}) {
  if (!files.length) return null;
  return (
    <ul className="task-files">
      {files.map((file) => (
        <li key={file.id}>
          <button type="button" onClick={() => onOpen(file.id, file.file_name)}>
            <FileText size={18} />
            <span>
              <strong dir="auto">{file.file_name}</strong>
              <small>
                <bdi>{fileSize(file.size_bytes)}</bdi>
              </small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const SUBMISSION_STATES: Record<
  Submission["state"],
  { tone: "info" | "warn" | "good" | "quiet"; name: Name }
> = {
  review: { tone: "info", name: { en: "Being checked", ar: "قيد المراجعة" } },
  returned: { tone: "warn", name: { en: "Sent back", ar: "أُعيد للتعديل" } },
  accepted: { tone: "good", name: { en: "Accepted", ar: "مقبول" } },
  ended: { tone: "quiet", name: { en: "Ended", ar: "انتهى" } },
};
/** The newest delivery in full, the ones before it folded under it. */
export function SubmissionList({
  submissions,
  onOpen,
}: {
  submissions: Submission[];
  onOpen: (submissionId: string, fileId: string, name: string) => void;
}) {
  const { t, l, dateTime } = useText();
  const [newest, ...before] = submissions;
  if (!newest) return null;
  const title = (one: Submission) => t(`Delivery ${one.revision}`, `التسليم ${one.revision}`);
  const state = (one: Submission) => (
    <Badge tone={SUBMISSION_STATES[one.state].tone}>{l(SUBMISSION_STATES[one.state].name)}</Badge>
  );
  return (
    <div className="deliveries">
      <div className="delivery">
        <div className="delivery-head">
          <Who
            who={newest.by}
            sub={
              <>
                {title(newest)}
                {t(", ", "، ")}
                {dateTime(newest.submitted_at)}
              </>
            }
          />
          {state(newest)}
        </div>
        <Delivered one={newest} onOpen={(fileId, name) => onOpen(newest.id, fileId, name)} />
      </div>
      {before.map((one) => (
        <details key={one.id} className="delivery is-before">
          <summary>
            <strong>{title(one)}</strong>
            <small>{dateTime(one.submitted_at)}</small>
            {state(one)}
            <ChevronDown size={18} className="fold" />
          </summary>
          <div className="delivery">
            <Delivered one={one} onOpen={(fileId, name) => onOpen(one.id, fileId, name)} />
          </div>
        </details>
      ))}
    </div>
  );
}

/** Who receives what, to the cent. The figures never roll: a wrong one is not shown even for a moment. */
export function PayoutList({ payouts }: { payouts: Payout[] }) {
  const { t } = useText();
  return (
    <ul className="payout">
      {payouts.map((one) => (
        <li key={one.person.id}>
          <Face who={one.person} size={36} />
          <span>
            <strong dir="auto">{one.person.name}</strong>
            <span>
              {one.points === null ? <HiddenValue /> : <b className="num">{exact(one.points)}</b>}{" "}
              <small>
                {one.points !== null && t(one.points === 1 ? "point" : "points", "نقطة")}
                {payouts.length > 1 && (
                  <>
                    {one.points !== null && t(", ", "، ")}
                    <bdi>{one.percent}%</bdi>
                  </>
                )}
              </small>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ---------- tickets ---------- */

/** Tickets as rows that open in place, so the same list fits the review page and the narrow task panel.
 *  Reads and, where `ticket.can` allows, answers. `onReply` left out makes it read-only. */
export function TicketDesk({
  tickets,
  onReply,
}: {
  tickets: Ticket[];
  onReply?: (ticketId: string, body: TicketReplyDraft) => Promise<void>;
}) {
  const { t, l } = useText();
  const base = useId();
  // A house that hides who else helps leaves names out.
  const someone = t("Someone on this task", "شخص يعمل على المهمة");
  const ordered = ticketOrder(tickets);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // Until someone chooses, the first ticket that still needs work is open.
  const shown =
    picked === undefined ? (ordered.find((one) => one.state !== "closed")?.id ?? null) : picked;
  if (!tickets.length) return null;
  // An answer changes the order; the ticket being worked on stays open.
  const reply =
    onReply &&
    (async (id: string, body: TicketReplyDraft) => {
      setPicked(id);
      await onReply(id, body);
    });
  return (
    <ul className="tickets">
      {ordered.map((ticket) => {
        const open = ticket.id === shown;
        return (
          <li key={ticket.id} className="ticket-item" data-state={ticket.state}>
            <button
              type="button"
              className="ticket-row"
              aria-expanded={open}
              aria-controls={`${base}-${ticket.id}`}
              onClick={() => setPicked(open ? null : ticket.id)}
            >
              <span className="ticket-no num">
                <span className="sr">{t("Ticket ", "تذكرة ")}</span>
                {ticket.number}
              </span>
              <span>
                <strong dir="auto">{ticket.title}</strong>
                <small dir="auto">{ticket.opened_by?.name ?? someone}</small>
              </span>
              <Badge tone={TICKET_STATES[ticket.state].tone}>
                {l(TICKET_STATES[ticket.state].name)}
              </Badge>
              <ChevronDown size={18} className="fold" />
            </button>
            {/* Kept while folded, so half a reply is not lost by looking at another ticket. */}
            <div id={`${base}-${ticket.id}`} className="ticket-body" hidden={!open}>
              <Thread ticket={ticket} {...(reply && { onReply: reply })} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Thread({
  ticket,
  onReply,
}: {
  ticket: Ticket;
  onReply?: (ticketId: string, body: TicketReplyDraft) => Promise<void>;
}) {
  const { t, l, dateTime } = useText();
  const [words, setWords] = useDraft(`reply:${ticket.id}`);
  const [sending, setSending] = useState<TicketReplyDraft["action"] | "reply" | "">("");
  const [problem, setProblem] = useState<Name | null>(null);
  const [said, setSaid] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const { can } = ticket;
  // A house that hides who else helps leaves names out.
  const nobody = {
    name: t("Someone else on this task", "شخص آخر في المهمة"),
    arms: null,
    avatar_url: null,
  };
  const send = async (action: TicketReplyDraft["action"]) => {
    if (!onReply || sending) return;
    const body = words.trim();
    if (!body && !action) {
      setProblem({ en: "Write your reply first.", ar: "اكتب الرد أولًا." });
      box.current?.focus();
      return;
    }
    setProblem(null);
    setSending(action ?? "reply");
    try {
      await onReply(ticket.id, { body: body || null, action });
      setWords((now) => (now.trim() === body ? "" : now));
      setSaid(
        action === "fixed"
          ? t("Marked fixed", "حُدّدت كمُصلَحة")
          : action === "close"
            ? t("Ticket closed", "أُغلقت التذكرة")
            : action === "reopen"
              ? t("Ticket opened again", "أُعيد فتح التذكرة")
              : t("Reply sent", "أُرسل الرد"),
      );
      requestAnimationFrame(() => box.current?.focus());
    } catch (error) {
      setProblem(explainWork(error));
    }
    setSending("");
  };
  const writes = Boolean(onReply) && (can.reply || can.mark_fixed || can.close || can.reopen);
  const label = (action: "fixed" | "close" | "reopen" | "reply", idle: string) =>
    sending === action ? t("Sending…", "جارٍ الإرسال…") : idle;
  return (
    <>
      <ol className="thread">
        {ticket.messages.map((message) => (
          <li key={message.id} className={message.mine ? "is-me" : ""}>
            <Face who={message.author ?? nobody} size={32} />
            <div>
              <p>
                <strong dir="auto">{(message.author ?? nobody).name}</strong>
                <small>{dateTime(message.created_at)}</small>
              </p>
              <p className="task-text" dir="auto">
                {message.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <p className="sr" role="status">
        {said}
      </p>
      {writes && (
        <form
          className="composer"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void send(null);
          }}
        >
          {can.reply && (
            <Field
              label={t("Your reply", "ردك")}
              error={problem ? l(problem) : undefined}
              hint={
                can.mark_fixed
                  ? t(
                      "Say what you changed, then mark it fixed.",
                      "اذكر ما غيّرته ثم حدّدها كمُصلَحة.",
                    )
                  : undefined
              }
            >
              {(id, note) => (
                <textarea
                  ref={box}
                  id={id}
                  aria-describedby={note}
                  aria-invalid={Boolean(problem)}
                  className="input"
                  rows={2}
                  dir="auto"
                  maxLength={4000}
                  value={words}
                  onChange={(event) => {
                    setProblem(null);
                    setWords(event.target.value);
                  }}
                />
              )}
            </Field>
          )}
          {!can.reply && problem && (
            <p className="field-error" role="alert">
              {l(problem)}
            </p>
          )}
          <div className="row" aria-busy={sending !== ""}>
            {can.mark_fixed && (
              <Button
                kind="solid"
                icon={<Check size={16} />}
                aria-disabled={sending !== ""}
                onClick={() => void send("fixed")}
              >
                {label("fixed", t("Mark fixed", "حدّدها كمُصلَحة"))}
              </Button>
            )}
            {can.close && (
              <Button
                kind="solid"
                icon={<Check size={16} />}
                aria-disabled={sending !== ""}
                onClick={() => void send("close")}
              >
                {label("close", t("Close ticket", "أغلق التذكرة"))}
              </Button>
            )}
            {can.reopen && (
              <Button aria-disabled={sending !== ""} onClick={() => void send("reopen")}>
                {label("reopen", t("Still broken", "لم تُحل بعد"))}
              </Button>
            )}
            {can.reply && (
              <Button type="submit" icon={<Send size={15} />} aria-disabled={sending !== ""}>
                {label("reply", t("Send reply", "أرسل الرد"))}
              </Button>
            )}
          </div>
        </form>
      )}
      <p className="hint">
        {ticket.state === "closed"
          ? t("This ticket is closed.", "أُغلقت هذه التذكرة.")
          : can.close
            ? t("You can close this ticket when it is solved.", "يمكنك إغلاق هذه التذكرة عند حلها.")
            : ticket.opened_by
              ? t(
                  `Only ${ticket.opened_by.name} can close this ticket.`,
                  `لا يغلق هذه التذكرة إلا ${ticket.opened_by.name}.`,
                )
              : t(
                  "Only the person who opened this ticket can close it.",
                  "لا يغلق هذه التذكرة إلا من فتحها.",
                )}
      </p>
    </>
  );
}

/** A named part of the review, as a plain group: the portal animates every <section> and would hide it. */
export function Part({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="review-part" role="group" aria-labelledby={id}>
      <div className="review-part-head">
        <h3 id={id}>{title}</h3>
        {note && <span className="task-note">{note}</span>}
      </div>
      {children}
    </div>
  );
}

/** Runs `then` once, when the element is close to being seen. */
export function useSeen<E extends Element>(then: () => void) {
  const ref = useRef<E>(null);
  const latest = useRef(then);
  useEffect(() => {
    latest.current = then;
  });
  useEffect(() => {
    if (!ref.current) return;
    const eye = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        eye.disconnect();
        latest.current();
      },
      { rootMargin: "160px" },
    );
    eye.observe(ref.current);
    return () => eye.disconnect();
  }, []);
  return ref;
}
