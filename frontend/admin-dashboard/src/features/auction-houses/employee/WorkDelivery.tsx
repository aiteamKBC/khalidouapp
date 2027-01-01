import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  BadgeCheck,
  FileText,
  HeartHandshake,
  Paperclip,
  RefreshCw,
  SearchCheck,
  Send,
  Ticket as TicketIcon,
  X,
} from "../kit/icons";
import { Badge, Button, Face, Field, type Notice } from "../kit/kit";
import { Pennons } from "../kit/shares";
import { toHouseError } from "../model/errors";
import {
  WAITING,
  addDelivered,
  explainWork,
  handInBody,
  handInProblems,
  unclosed,
  type HandIn,
  type HandInField,
} from "../model/handing-in";
import { known, SHARE_STATES, exact } from "../model/helper-shares";
import type { EmployeeClient, MyPoints, Name, TaskDetail, WaitingFor } from "../model/types";
import { fileSize } from "../model/work";
import { Chain, PayoutList, SubmissionList, TicketDesk } from "../review/parts";
import { ShareChange } from "./ShareWork";
import { Group } from "./TaskBody";
import "./employee.css";

type Notify = (notice: Omit<Notice, "id">) => void;

/** Inside a task of one's own: tickets to fix, who shares the points, and where the delivery stands. */
export function WorkDelivery({
  task,
  client,
  onChange,
  onStale,
  onShare,
  notify,
}: {
  task: TaskDetail;
  client: EmployeeClient;
  onChange: (task: TaskDetail) => void;
  onStale: () => void;
  onShare: () => void;
  notify: Notify;
}) {
  const { t, l, dateTime } = useText();
  const { delivery, shares } = task;
  const left = unclosed(delivery.tickets).length;
  const open = (submissionId: string, fileId: string, name: string) =>
    void client.openDeliveryFile(task.id, submissionId, fileId, name).catch((error: unknown) =>
      notify({
        title: t(`${name} was not opened`, `تعذّر فتح ${name}`),
        body: l(explainWork(error)),
        house: task.house,
        bad: true,
      }),
    );
  return (
    <>
      {delivery.tickets.length > 0 && (
        <Group
          icon={TicketIcon}
          title={t("Tickets", "التذاكر")}
          note={left ? t(`${left} to settle`, `المتبقي: ${left}`) : t("All closed", "أُغلقت كلها")}
        >
          {delivery.state === "returned" && task.can.hand_in && (
            <p className="hint">
              {t(
                "Fix each ticket and mark it fixed, then hand in the work again.",
                "أصلح كل تذكرة وحدّدها كمُصلَحة، ثم سلّم العمل من جديد.",
              )}
            </p>
          )}
          <TicketDesk
            tickets={delivery.tickets}
            onReply={async (ticketId, body) => {
              try {
                onChange(await client.replyToTicket(task.id, ticketId, body));
              } catch (error) {
                onStale();
                throw error;
              }
            }}
          />
        </Group>
      )}
      {delivery.posted && (
        <Group
          icon={BadgeCheck}
          title={t("Points added", "أُضيفت النقاط")}
          note={dateTime(delivery.posted.posted_at)}
        >
          <PayoutList payouts={delivery.posted.payouts} />
          {delivery.posted.bonus_percent > 0 && (
            <p className="hint">
              {t(
                `Includes a ${delivery.posted.bonus_percent}% bonus.`,
                `تشمل مكافأة ${delivery.posted.bonus_percent}%.`,
              )}
              {delivery.posted.bonus_reason && (
                <>
                  {" "}
                  <span dir="auto">{delivery.posted.bonus_reason}</span>
                </>
              )}
            </p>
          )}
        </Group>
      )}
      {(delivery.submissions.length > 0 || delivery.chain.length > 0) && (
        <Group
          icon={SearchCheck}
          title={
            delivery.submissions.length
              ? task.mine?.role === "helper"
                ? t("What was handed in", "ما تم تسليمه")
                : t("What you handed in", "ما تم تسليمه")
              : t("Who checks the work", "من يراجع العمل")
          }
        >
          {delivery.chain.length > 0 && <Chain steps={delivery.chain} />}
          <SubmissionList submissions={delivery.submissions} onOpen={open} />
        </Group>
      )}
      {(shares.helpers.length > 0 || task.can.share) && (
        <Group
          icon={HeartHandshake}
          title={t("Who shares the points", "كيف تُقسَّم النقاط")}
          end={
            task.can.share && (
              <Button onClick={onShare}>
                {task.can.choose_plan
                  ? task.can.plan_confirmed
                    ? t("Review team & points", "راجع الفريق والنقاط")
                    : t("Solo or team", "فردي أو فريق")
                  : shares.helpers.length
                    ? t("Change the shares", "غيّر الحصص")
                    : t("Share this work", "شارك هذا العمل")}
              </Button>
            )
          }
        >
          {shares.helpers.length === 0 ? (
            <p className="hint">
              {task.can.choose_plan
                ? t(
                    task.can.plan_confirmed
                      ? "Solo work confirmed. You can still invite teammates before hand-in."
                      : "Choose solo or team and confirm the points before hand-in.",
                    task.can.plan_confirmed
                      ? "تم تأكيد العمل الفردي. يمكنك دعوة زملاء قبل التسليم."
                      : "اختر فردي أو فريق وأكد النقاط قبل التسليم.",
                  )
                : t(
                    "Someone in this house can help you for a share of the points.",
                    "يمكن لشخص من الدار مساعدتك مقابل حصة من النقاط.",
                  )}
            </p>
          ) : (
            <>
              <Pennons low shares={shares} />
              <ul className="crew">
                {shares.helpers.map((line) => {
                  const at = line.now ?? line.offer!;
                  return (
                    <li key={line.person.id}>
                      <Face who={line.person} size={30} />
                      <span>
                        <strong dir="auto">{line.person.name}</strong>
                        {at.job && <small dir="auto">{at.job}</small>}
                        {line.now && line.offer && <ShareChange offer={known(line.offer)} />}
                      </span>
                      <Badge tone={SHARE_STATES[at.state].tone}>
                        {l(SHARE_STATES[at.state].name)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
              {shares.hidden && (
                <p className="hint">
                  {t("This house shows you only your own share.", "تعرض هذه الدار حصتك فقط.")}
                </p>
              )}
            </>
          )}
        </Group>
      )}
    </>
  );
}

/** Handing in. What still has to be settled stands first, each with the way to settle it. */
export function HandInForm({
  task,
  client,
  draft,
  onDraft,
  onDone,
  onStale,
  onShare,
  onClose,
  notify,
}: {
  task: TaskDetail;
  client: EmployeeClient;
  draft: HandIn;
  onDraft: (draft: HandIn) => void;
  onDone: (task: TaskDetail) => void;
  /** The server refused because the task is not as it is shown here. */
  onStale: () => void;
  onShare: () => void;
  onClose: () => void;
  notify: Notify;
}) {
  const { t, l } = useText();
  const id = useId();
  const { form, waiting_for: waiting, state } = task.delivery;
  const problems = handInProblems(draft, form);
  const [left, setLeft] = useState<Set<HandInField>>(new Set());
  const [filesNote, setFilesNote] = useState<Name | null>(null);
  const [refused, setRefused] = useState<Name | null>(null);
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const settle = useRef<HTMLDivElement>(null);
  const boxes = useRef<Partial<Record<HandInField, HTMLElement | null>>>({});
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
    box.current?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  }, []);
  const problem = (field: HandInField) =>
    left.has(field) && problems[field] ? l(problems[field]) : undefined;
  const leave = (field: HandInField) => setLeft((all) => new Set(all).add(field));
  const set = (patch: Partial<HandIn>) => {
    setRefused(null);
    onDraft({ ...draft, ...patch });
  };
  const within = (selector: string) => {
    const target = box.current?.closest(".task-body")?.querySelector<HTMLElement>(selector);
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  };
  const ways: Record<WaitingFor, { name: string; go: () => void }> = {
    blocked: {
      name: t("Remove the block", "أزل سبب التوقف"),
      go: () => within(".task-blocked button"),
    },
    dependencies: { name: t("Check again", "تحقق مرة أخرى"), go: onStale },
    tickets: {
      name: t("Go to the tickets", "انتقل إلى التذاكر"),
      go: () => within('.ticket-item[data-state="open"] .ticket-row'),
    },
    shares: { name: t("Settle the shares", "احسم الحصص"), go: onShare },
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setTried(true);
    if (waiting.length) {
      settle.current?.focus();
      return;
    }
    setLeft(new Set(["note", "files", "creativity"]));
    const first = (["note", "files", "creativity"] as const).find((field) => problems[field]);
    if (first) return boxes.current[first]?.focus();
    setSending(true);
    setRefused(null);
    try {
      const fresh = await client.handIn(
        task.id,
        handInBody(draft, form),
        form.documentation === "off" ? [] : draft.files,
      );
      const next = fresh.delivery.chain.find((step) => step.state === "now")?.person;
      notify({
        title: t("Work handed in", "سُلّم العمل"),
        body: next
          ? t(`${next.name} checks it next.`, `المراجعة التالية لدى ${next.name}.`)
          : t("A house manager checks it next.", "المراجعة التالية لدى إدارة الدار."),
        house: task.house,
      });
      onDone(fresh);
    } catch (error) {
      const { code } = toHouseError(error);
      setRefused(
        code.startsWith("NETWORK")
          ? {
              en: "We could not confirm that your work arrived. Everything you wrote is still here. Check the task, then try again.",
              ar: "تعذّر التأكد من وصول العمل. كل ما كتبته ما زال هنا. راجع حالة المهمة ثم حاول مرة أخرى.",
            }
          : explainWork(error, form),
      );
      setSending(false);
      // The work may have arrived and only the answer been lost, or something else changed.
      if (
        !["ATTACHMENT_TOO_LARGE", "TOO_MANY_FILES", "EMPTY_ATTACHMENT", "FILE_UNREADABLE"].includes(
          code,
        )
      )
        onStale();
    }
  };
  const optional = (rule: "off" | "shown" | "optional" | "required", en: string, ar: string) =>
    rule === "required" ? t(en, ar) : t(`${en} (optional)`, `${ar} (اختياري)`);
  const filesProblem = problem("files") ?? (filesNote ? l(filesNote) : undefined);
  return (
    <form
      ref={box}
      className="hand-in"
      noValidate
      onSubmit={(event) => void send(event)}
      aria-busy={sending}
    >
      <h3 tabIndex={-1}>
        {state === "returned"
          ? t("Hand in the work again", "أعد تسليم العمل")
          : t("Hand in the work", "سلّم العمل")}
      </h3>
      {waiting.length > 0 && (
        <div
          ref={settle}
          className="settle"
          tabIndex={-1}
          role="group"
          aria-labelledby={`${id}-settle`}
        >
          <strong id={`${id}-settle`} role={tried ? "alert" : undefined}>
            {tried
              ? t("Settle this first, then hand in the work.", "احسم ما يلي أولًا ثم سلّم العمل.")
              : t("Before you can hand it in", "قبل التسليم")}
          </strong>
          <ul>
            {waiting.map((one) => (
              <li key={one}>
                <p>
                  {l(WAITING[one])}
                  {one === "dependencies" && (
                    <small>
                      {task.dependencies
                        .filter((it) => !it.done)
                        .map((it) => (
                          <bdi key={it.id}>{it.title}</bdi>
                        ))}
                    </small>
                  )}
                </p>
                <Button
                  icon={one === "dependencies" ? <RefreshCw size={15} /> : undefined}
                  onClick={ways[one].go}
                >
                  {ways[one].name}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {form.documentation !== "off" && (
        <>
          <Field
            label={optional(form.documentation, "What you did", "ما أُنجز")}
            error={problem("note")}
            hint={
              form.documentation === "required"
                ? t(
                    "Write it here, attach a file, or both.",
                    "يمكن الكتابة هنا أو إرفاق ملف أو كلاهما.",
                  )
                : undefined
            }
          >
            {(field, note) => (
              <textarea
                ref={(el) => {
                  boxes.current.note = el;
                }}
                id={field}
                aria-describedby={note}
                aria-invalid={Boolean(problem("note"))}
                className="input"
                rows={4}
                dir="auto"
                maxLength={8000}
                value={draft.note}
                onChange={(event) => set({ note: event.target.value })}
              />
            )}
          </Field>
          <div className="files" role="group" aria-label={t("Files", "الملفات")}>
            <label className="btn btn-plain file">
              <Paperclip size={16} />
              {t("Attach files", "إرفاق ملفات")}
              <input
                ref={(el) => {
                  boxes.current.files = el;
                }}
                type="file"
                multiple
                aria-describedby={`${id}-files`}
                aria-invalid={Boolean(problem("files"))}
                onChange={(event) => {
                  const result = addDelivered(
                    draft.files,
                    Array.from(event.target.files ?? []),
                    form,
                  );
                  event.target.value = "";
                  setFilesNote(result.left);
                  set({ files: result.files });
                }}
              />
            </label>
            <span
              id={`${id}-files`}
              className={filesProblem ? "field-error" : "hint"}
              role={filesProblem ? "alert" : undefined}
              dir="auto"
            >
              {filesProblem ??
                t(
                  `${draft.files.length} of ${form.max_files} files, up to ${form.max_file_mb} MB each.`,
                  `${draft.files.length} من ${form.max_files} ملفات، حتى ${form.max_file_mb} ميغابايت لكل ملف.`,
                )}
            </span>
            {draft.files.length > 0 && (
              <ul>
                {draft.files.map((file, i) => (
                  <li key={`${file.name}${i}`}>
                    <FileText size={15} />
                    <bdi>{file.name}</bdi>
                    <small>
                      <bdi>{fileSize(file.size)}</bdi>
                    </small>
                    <button
                      type="button"
                      className="icon"
                      aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)}
                      onClick={() => {
                        setFilesNote(null);
                        set({ files: draft.files.filter((_, j) => j !== i) });
                        boxes.current.files?.focus();
                      }}
                    >
                      <X size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {form.creativity !== "off" && (
        <Field
          label={optional(form.creativity, "What is creative in it", "الجانب الإبداعي")}
          error={problem("creativity")}
          hint={t("It is read when a bonus is decided.", "يُقرأ عند تقرير المكافأة.")}
        >
          {(field, note) => (
            <textarea
              ref={(el) => {
                boxes.current.creativity = el;
              }}
              id={field}
              aria-describedby={note}
              aria-invalid={Boolean(problem("creativity"))}
              required={form.creativity === "required"}
              className="input"
              rows={2}
              dir="auto"
              maxLength={4000}
              value={draft.creativity}
              onBlur={() => {
                if (draft.creativity) leave("creativity");
              }}
              onChange={(event) => set({ creativity: event.target.value })}
            />
          )}
        </Field>
      )}
      {refused && (
        <p className="field-error" role="alert">
          {l(refused)}
        </p>
      )}
      <div className="row">
        <Button kind="solid" type="submit" icon={<Send size={16} />} aria-disabled={sending}>
          {sending
            ? t("Handing in…", "جارٍ التسليم…")
            : state === "returned"
              ? t("Hand in again", "أعد التسليم")
              : t("Hand in the work", "سلّم العمل")}
        </Button>
        {!sending && (
          <Button kind="quiet" onClick={onClose}>
            {t("Not yet", "ليس الآن")}
          </Button>
        )}
      </div>
      {sending && draft.files.length > 0 && (
        <p className="hint" role="status">
          {t(
            "Your files go with the work. Large ones can take a few minutes.",
            "تُرسل الملفات مع العمل، وقد تستغرق الكبيرة منها بضع دقائق.",
          )}
        </p>
      )}
    </form>
  );
}

/** The balance, what is still being checked, and where the points come from. */
/** `children`: more ways in, beside the points. */
export function PointsLine({
  mine,
  onOpen,
  children,
}: {
  mine: MyPoints | null;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const { t, l } = useText();
  if (!mine) return children ? <div className="points-row">{children}</div> : null;
  const houses = mine.houses.filter((one) => one.points || one.pending);
  const line = (
    <dl className="points-line" aria-label={t("Your points", "نقاطك")}>
      <div>
        <dt>{t("Your points", "نقاطك")}</dt>
        <dd className="num">{exact(mine.balance)}</dd>
      </div>
      <div className="is-pending">
        <dt>{t("Waiting for acceptance", "بانتظار القبول")}</dt>
        <dd className="num">{exact(mine.pending)}</dd>
      </div>
      {houses.map((one) => (
        <div key={one.house.id} className="is-house">
          <dt dir="auto">{l(one.house.name)}</dt>
          <dd className="num">{exact(one.points)}</dd>
        </div>
      ))}
    </dl>
  );
  return onOpen ? (
    <div className="points-row">
      {line}
      <Button kind="quiet" onClick={onOpen}>
        {t("My points", "نقاطي")}
        <ArrowRight size={16} className="flip" />
      </Button>
      {children}
    </div>
  ) : (
    line
  );
}
