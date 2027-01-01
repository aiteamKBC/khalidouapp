import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { daysUntil, useText } from "../kit/i18n";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Clock,
  Gauge,
  Hourglass,
  Layers,
  ListChecks,
  Lock,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
  type Icon,
} from "../kit/icons";
import { Badge, Button, Face, Field, MetricBars, Who, useDraft, type Notice } from "../kit/kit";
import { KindLine } from "../kit/lots";
import { activitySentence } from "../model/activity";
import { explain } from "../model/errors";
import type { SharedTaskCalls, TaskDetail } from "../model/types";
import { MEANING_NAMES, PRIORITY_NAMES, columnOf, due, duration, sharedPart } from "../model/work";
import { exact } from "../model/helper-shares";
import { FileList } from "./FileList";
import { MEANING_LOOK } from "./HouseBoard";
import { PartsList } from "./PartsList";
import { RequestedMark, VersionFact } from "./Versions";

type Notify = (notice: Omit<Notice, "id">) => void;
type Item = TaskDetail["checklist_items"][number];
/** Sends one change. Answers whether it was saved; a failure has already been shown. */
type Run = (call: () => Promise<TaskDetail>, failed: string) => Promise<boolean>;
type Part = { task: TaskDetail; calls: SharedTaskCalls; run: Run; say: (text: string) => void };

const MAX_FILE = 20 * 1024 * 1024;

/** The inside of a task panel, the same for the person doing the work and for a manager. What each one
 *  may do comes from `task.can`. `actions` is the host's own buttons, shown under the facts.
 *  Parts are plain groups, not <section>: the portal animates every section on scroll and would hide them. */
export function TaskBody({
  task,
  calls,
  onChange,
  notify,
  actions,
  children,
}: {
  task: TaskDetail;
  calls: SharedTaskCalls;
  onChange: (task: TaskDetail) => void;
  notify: Notify;
  actions?: ReactNode;
  /** The host's own parts, shown before the description. */
  children?: ReactNode;
}) {
  const { t, l } = useText();
  const [said, setSaid] = useState("");
  // One change at a time, in order: each answer carries the whole task, so a late one must not win.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const run: Run = (call, failed) => {
    const next = line.current.then(call).then(
      (fresh) => {
        onChange(fresh);
        return true;
      },
      (error: unknown) => {
        notify({ title: failed, body: l(explain(error)), house: task.house, bad: true });
        return false;
      },
    );
    line.current = next;
    return next;
  };
  const part: Part = { task, calls, run, say: setSaid };
  const waiting = task.dependencies.filter((one) => !one.done).length;
  return (
    <div className="task-body" data-lenis-prevent="">
      <p className="sr" role="status">
        {said}
      </p>
      <Blocking {...part} notify={notify} />
      <Facts task={task} />
      <DeliveryTerms {...part} />
      {actions && <div className="row task-actions">{actions}</div>}
      {children}
      {task.description && (
        <p className="lead task-text" dir="auto">
          {task.description}
        </p>
      )}
      {task.parts.length > 0 && (
        <Group icon={Layers} title={t("Parts", "الأجزاء")}>
          <PartsList parts={task.parts} />
        </Group>
      )}
      {(task.checklist_items.length > 0 || task.can.edit_checklist) && <Checklist {...part} />}
      {task.dependencies.length > 0 && (
        <Group
          icon={Hourglass}
          title={t("Waits for", "تنتظر")}
          note={waiting ? undefined : t("All finished", "اكتملت كلها")}
        >
          <ul className="task-list">
            {task.dependencies.map((one) => (
              <li key={one.id}>
                <span dir="auto">{one.title}</span>
                <Badge tone={one.done ? "good" : "warn"}>
                  {one.done ? t("Finished", "مكتملة") : t("Not finished", "لم تكتمل")}
                </Badge>
              </li>
            ))}
          </ul>
        </Group>
      )}
      {(task.attachments.length > 0 || task.can.attach) && <Files {...part} notify={notify} />}
      {task.metrics.length > 0 && (
        <Group icon={Gauge} title={t("Metrics", "المقاييس")}>
          <MetricBars metrics={task.metrics} />
        </Group>
      )}
      {(task.comments.length > 0 || task.can.comment) && <Comments {...part} />}
      {task.activity.length > 0 && <Activity task={task} />}
    </div>
  );
}

export function Group({
  icon: Mark,
  title,
  note,
  end,
  children,
}: {
  icon: Icon;
  title: string;
  note?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="task-part" role="group" aria-labelledby={id}>
      <div className="task-part-head">
        <Mark size={18} />
        <h3 id={id}>{title}</h3>
        {note && <span className="task-note">{note}</span>}
        {end}
      </div>
      {children}
    </div>
  );
}

function Facts({ task }: { task: TaskDetail }) {
  const { t, l, date, points } = useText();
  const column = columnOf(task, task.columns);
  const shared = sharedPart(task);
  const Mark = MEANING_LOOK[task.meaning].icon;
  const when = task.deadline ? due(daysUntil(task.deadline), task.meaning) : null;
  return (
    <dl className="facts">
      <div>
        <dt>{t("Status", "الحالة")}</dt>
        <dd>
          <span className="card-stage" data-meaning={task.meaning}>
            <Mark size={13} />
            {l(column?.name ?? MEANING_NAMES[task.meaning])}
          </span>
        </dd>
      </div>
      <div>
        <dt>{t("House", "الدار")}</dt>
        <dd>
          <span dir="auto">{l(task.house.name)}</span>
        </dd>
      </div>
      <VersionFact routine={task.routine} title={task.title} />
      {task.requested && (
        <div>
          <dt>{t("Came from", "المصدر")}</dt>
          <dd>
            <RequestedMark requested />
          </dd>
        </div>
      )}
      {task.lot && (
        <div>
          <dt>
            {task.lot.units !== null
              ? t("Quantity", "الكمية")
              : task.lot.from
                ? t("Part", "الجزء")
                : t("Parts", "الأجزاء")}
          </dt>
          <dd>
            <KindLine lot={task.lot} />
          </dd>
        </div>
      )}
      {task.points_hidden && (
        <div>
          <dt>{t("Points", "النقاط")}</dt>
          <dd>{t("Hidden while you can still bid", "مخفية ما دام بإمكانك تقديم عرض")}</dd>
        </div>
      )}
      {task.points !== null && (
        <div>
          <dt>{shared ? t("Your points", "نقاطك") : t("Points", "النقاط")}</dt>
          <dd>
            {shared ? (
              <>
                {points(shared.points)}
                <small>
                  {t(
                    `${shared.percent}% of ${exact(task.points)}`,
                    `${shared.percent}% من ${exact(task.points)}`,
                  )}
                </small>
              </>
            ) : (
              points(task.points)
            )}
          </dd>
        </div>
      )}
      {task.deadline && (
        <div>
          <dt>{t("Deadline", "موعد التسليم")}</dt>
          <dd>
            {date(task.deadline)}{" "}
            {task.deadline_time && task.deadline_time + " " + t("Cairo", "القاهرة")}
            {when && (
              <small
                className={
                  when.tone === "late" ? "ink-bad" : when.tone === "soon" ? "ink-warn" : ""
                }
              >
                {l(when.text)}
              </small>
            )}
          </dd>
        </div>
      )}
      {task.start_date && (
        <div>
          <dt>{t("Start date", "تاريخ البدء")}</dt>
          <dd>{date(task.start_date)}</dd>
        </div>
      )}
      {task.priority && (
        <div>
          <dt>{t("Priority", "الأولوية")}</dt>
          <dd>{l(PRIORITY_NAMES[task.priority])}</dd>
        </div>
      )}
      <div>
        <dt>{t("Tracked time", "الوقت المسجّل")}</dt>
        <dd>
          {l(duration(task.tracked_seconds))}
          {task.estimated_minutes !== null && (
            <small>
              {t("Estimate: ", "التقدير: ")}
              {l(duration(task.estimated_minutes * 60))}
            </small>
          )}
        </dd>
      </div>
      {task.holder && (
        <div>
          <dt>{t("Held by", "المنفّذ")}</dt>
          <dd>
            <Who who={task.holder} />
          </dd>
        </div>
      )}
      {task.labels.length > 0 && (
        <div>
          <dt>{t("Labels", "التصنيفات")}</dt>
          <dd className="task-labels">
            {task.labels.map((label) => (
              <Badge key={label}>
                <span dir="auto">{label}</span>
              </Badge>
            ))}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** The notice while blocked, and the small form that blocks or unblocks. */
function Blocking({ task, calls, run, notify }: Part & { notify: Notify }) {
  const { t } = useText();
  const [open, setOpen] = useState(false);
  const [to, target] = useState("");
  const [words, setWords] = useDraft(`block:${task.id}`);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    setWords("");
    setMissing(false);
    requestAnimationFrame(() => opener.current?.focus());
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const said = words.trim();
    if (!task.blocked && !said) {
      setMissing(true);
      box.current?.focus();
      return;
    }
    setSaving(true);
    const wasBlocked = task.blocked;
    const saved = await run(
      () =>
        wasBlocked
          ? calls.unblock(task.id, said || undefined)
          : calls.block(task.id, said, to || undefined),
      wasBlocked
        ? t("The block was not removed", "لم يُزل سبب التوقف")
        : t("The task was not marked as blocked", "لم تُحدَّد المهمة كمتوقفة"),
    );
    setSaving(false);
    if (!saved) return;
    notify({
      title: wasBlocked
        ? t("Block removed", "أُزيل سبب التوقف")
        : t("Marked as blocked", "حُدّدت كمتوقفة"),
      body: task.title,
      house: task.house,
    });
    close();
  };
  if (!task.blocked && !task.can.block) return null;
  const form = open && (
    <form className="task-form" onSubmit={(event) => void send(event)} noValidate>
      {!task.blocked && (
        <Recipient
          task={task}
          value={to}
          change={target}
          label={t("Waiting on (optional)", "في انتظار مين؟ (اختياري)")}
        />
      )}
      <Field
        label={
          task.blocked
            ? t("How was it solved? (optional)", "كيف حُلّ الأمر؟ (اختياري)")
            : t("What is stopping the work?", "ما الذي يوقف العمل؟")
        }
        hint={
          task.blocked
            ? undefined
            : t("People following this task will read it.", "سيقرؤه من يتابعون المهمة.")
        }
        error={
          missing && !words.trim()
            ? t(
                "Write the reason, so others know how to help.",
                "اكتب السبب ليعرف الآخرون كيف يساعدون.",
              )
            : undefined
        }
      >
        {(id, note) => (
          <textarea
            ref={box}
            id={id}
            aria-describedby={note}
            aria-invalid={missing && !words.trim()}
            className="input"
            rows={2}
            dir="auto"
            maxLength={1000}
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
        )}
      </Field>
      <div className="row">
        <Button kind="solid" type="submit" aria-disabled={saving}>
          {task.blocked
            ? t("Remove the block", "أزل سبب التوقف")
            : t("Mark as blocked", "حدّدها كمتوقفة")}
        </Button>
        <Button kind="quiet" onClick={close}>
          {task.blocked ? t("Keep it blocked", "أبقها متوقفة") : t("Do not block", "لا توقفها")}
        </Button>
      </div>
    </form>
  );
  if (task.blocked)
    return (
      <div className="task-blocked">
        <strong>
          <Lock size={16} />
          {t("This task is blocked", "هذه المهمة متوقفة")}
        </strong>
        {task.blocked_reason && (
          <p className="task-text" dir="auto">
            {task.blocked_reason}
          </p>
        )}
        {task.can.block && !open && (
          <button
            ref={opener}
            type="button"
            className="btn btn-plain"
            onClick={() => setOpen(true)}
          >
            {t("Remove the block", "أزل سبب التوقف")}
          </button>
        )}
        {form}
      </div>
    );
  return open ? (
    <div className="task-part">{form}</div>
  ) : (
    <button
      ref={opener}
      type="button"
      className="btn btn-quiet task-block"
      onClick={() => setOpen(true)}
    >
      <Lock size={16} />
      {t("Report a block", "أبلِغ عن عائق")}
    </button>
  );
}

/** Ticking, adding and changing are three separate rights: a manager's steps can be ticked by the person
 *  doing the work, but only their own steps can be reworded, moved or removed. */
function Checklist({ task, calls, run, say }: Part) {
  const { t } = useText();
  const base = useId();
  const [editing, setEditing] = useState(false);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [title, setTitle] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  // Rows move and disappear, so focus is put back by name once the new order is on screen.
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    document.getElementById(wanted)?.focus();
    setWanted(null);
  }, [wanted]);
  const items = [...task.checklist_items].sort((a, b) => a.position - b.position);
  const isDone = (item: Item) => ticks[item.id] ?? item.completed;
  const done = items.filter(isDone).length;
  const mayAdd = task.can.edit_checklist;
  const changeable = items.some((item) => item.can_change);
  const edit = editing && changeable;
  const name = (item: Item, part: string) => `${base}-${item.id}-${part}`;

  const tick = async (item: Item, completed: boolean) => {
    setTicks((all) => ({ ...all, [item.id]: completed }));
    await run(
      () => calls.changeItem(task.id, item.id, { completed }),
      t("The checklist was not saved", "لم تُحفظ قائمة الخطوات"),
    );
    setTicks(({ [item.id]: _settled, ...rest }) => rest);
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const text = title.trim();
    if (!text) {
      setWanted(`${base}-new`);
      return;
    }
    setTitle("");
    if (
      await run(() => calls.addItem(task.id, text), t("The step was not added", "لم تُضف الخطوة"))
    )
      say(t(`Added: ${text}`, `أُضيفت: ${text}`));
    else setTitle((now) => now || text);
  };
  const move = async (index: number, by: 1 | -1) => {
    const item = items[index],
      other = items[index + by];
    if (!item || !other) return;
    const place = index + by;
    if (
      !(await run(
        () => calls.changeItem(task.id, item.id, { position: other.position }),
        t("The order was not saved", "لم يُحفظ الترتيب"),
      ))
    )
      return;
    say(
      t(
        `${item.title}: now step ${place + 1} of ${items.length}`,
        `${item.title}: أصبحت الخطوة ${place + 1} من ${items.length}`,
      ),
    );
    setWanted(
      name(
        item,
        place === 0 ? "down" : place === items.length - 1 ? "up" : by === 1 ? "down" : "up",
      ),
    );
  };
  const remove = async (index: number) => {
    const item = items[index];
    if (!item) return;
    const near = [...items.slice(index + 1), ...items.slice(0, index).reverse()].find(
      (one) => one.can_change,
    );
    setRemoving(null);
    if (
      !(await run(
        () => calls.removeItem(task.id, item.id),
        t("The step was not removed", "لم تُحذف الخطوة"),
      ))
    )
      return;
    say(t(`Removed: ${item.title}`, `حُذفت: ${item.title}`));
    setWanted(near ? name(near, "remove") : `${base}-new`);
  };

  return (
    <Group
      icon={ListChecks}
      title={t("Checklist", "قائمة الخطوات")}
      note={
        items.length > 0 && (
          <>
            <bdi className="num" aria-hidden="true">
              {done}/{items.length}
            </bdi>
            <span className="sr">
              {t(`${done} of ${items.length} done`, `اكتمل ${done} من ${items.length}`)}
            </span>
          </>
        )
      }
      end={
        changeable && (
          <Button
            kind="quiet"
            icon={edit ? <Check size={16} /> : <Pencil size={16} />}
            onClick={() => {
              setEditing(!edit);
              setRemoving(null);
            }}
          >
            {edit ? t("Finish editing", "أنهِ التعديل") : t("Edit steps", "عدّل الخطوات")}
          </Button>
        )
      }
    >
      {items.length > 0 && (
        <span className="bar" aria-hidden="true">
          <i style={{ width: `${(done / items.length) * 100}%` }} />
        </span>
      )}
      {items.length === 0 && (
        <p className="hint">
          {t(
            "Split the work into steps and tick them as you go.",
            "تقسيم العمل إلى خطوات يساعد على متابعته، وتُعلَّم كل خطوة عند إتمامها.",
          )}
        </p>
      )}
      <ul className="task-steps">
        {items.map((item, index) =>
          edit && item.can_change ? (
            <li key={item.id} className="is-editing">
              <StepName
                item={item}
                save={(next) =>
                  run(
                    () => calls.changeItem(task.id, item.id, { title: next }),
                    t("The step was not renamed", "لم يُغيَّر اسم الخطوة"),
                  )
                }
              />
              <span className="task-step-tools">
                <button
                  id={name(item, "up")}
                  type="button"
                  className="btn btn-quiet"
                  disabled={index === 0}
                  aria-label={t(`Move up: ${item.title}`, `انقل لأعلى: ${item.title}`)}
                  onClick={() => void move(index, -1)}
                >
                  <ArrowUp size={17} />
                </button>
                <button
                  id={name(item, "down")}
                  type="button"
                  className="btn btn-quiet"
                  disabled={index === items.length - 1}
                  aria-label={t(`Move down: ${item.title}`, `انقل لأسفل: ${item.title}`)}
                  onClick={() => void move(index, 1)}
                >
                  <ArrowDown size={17} />
                </button>
                <button
                  id={name(item, "remove")}
                  type="button"
                  className={`btn ${removing === item.id ? "btn-danger" : "btn-quiet"}`}
                  aria-label={
                    removing === item.id
                      ? t(
                          `Press again to remove: ${item.title}`,
                          `اضغط مرة أخرى للحذف: ${item.title}`,
                        )
                      : t(`Remove: ${item.title}`, `احذف: ${item.title}`)
                  }
                  onBlur={() => setRemoving(null)}
                  onClick={() => (removing === item.id ? void remove(index) : setRemoving(item.id))}
                >
                  <Trash2 size={17} />
                  {removing === item.id && t("Remove?", "حذف؟")}
                </button>
              </span>
            </li>
          ) : (
            <li key={item.id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={isDone(item)}
                  disabled={!task.can.tick_checklist}
                  onChange={(event) => void tick(item, event.target.checked)}
                />
                <span dir="auto" className={isDone(item) ? "is-done" : ""}>
                  {item.title}
                </span>
              </label>
              {edit && (
                <small className="task-step-lock">
                  <Lock size={13} />
                  {t("Added by a manager", "أضافتها إدارة الدار")}
                </small>
              )}
            </li>
          ),
        )}
      </ul>
      {task.can.tick_checklist && items.length > 0 && !changeable && (
        <p className="hint task-step-lock">
          <Lock size={13} />
          {mayAdd
            ? t(
                "A manager added these steps. You can tick them and add your own.",
                "أضافت إدارة الدار هذه الخطوات. يمكنك تعليمها وإضافة خطواتك.",
              )
            : t(
                "A manager added these steps. You can tick them.",
                "أضافت إدارة الدار هذه الخطوات. يمكنك تعليمها.",
              )}
        </p>
      )}
      {mayAdd && (
        <form className="task-add" onSubmit={(event) => void add(event)}>
          <div className="field">
            <label htmlFor={`${base}-new`}>{t("New step", "خطوة جديدة")}</label>
            <input
              id={`${base}-new`}
              className="input"
              dir="auto"
              maxLength={500}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <Button type="submit" icon={<Plus size={16} />}>
            {t("Add step", "أضف خطوة")}
          </Button>
        </form>
      )}
    </Group>
  );
}

/** Saves on Enter or when leaving the box. Escape puts the old name back without closing the panel. */
function StepName({ item, save }: { item: Item; save: (title: string) => Promise<boolean> }) {
  const { t } = useText();
  const [draft, setDraft] = useState<string | null>(null);
  const saving = useRef(false);
  const commit = async () => {
    const next = draft?.trim();
    if (draft === null || saving.current) return;
    if (!next || next === item.title) return setDraft(null);
    saving.current = true;
    if (await save(next)) setDraft(null);
    saving.current = false;
  };
  return (
    <input
      className="input"
      dir="auto"
      maxLength={500}
      aria-label={t(`Name of the step: ${item.title}`, `اسم الخطوة: ${item.title}`)}
      value={draft ?? item.title}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          void commit();
        }
        if (event.key === "Escape" && draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

function Files({ task, calls, run, notify }: Part & { notify: Notify }) {
  const { t, l, count, dateTime } = useText();
  const [sending, setSending] = useState<{ at: number; of: number; name: string } | null>(null);
  const add = async (files: File[]) => {
    let added = 0;
    for (const [index, file] of files.entries()) {
      const failed = t(`${file.name} was not added`, `لم يُضف الملف ${file.name}`);
      setSending({ at: index + 1, of: files.length, name: file.name });
      if (file.size > MAX_FILE) {
        notify({
          title: failed,
          body: l(explain({ code: "ATTACHMENT_TOO_LARGE", message: "Too large" })),
          house: task.house,
          bad: true,
        });
        continue;
      }
      if (await run(() => calls.attach(task.id, file), failed)) added++;
    }
    setSending(null);
    if (added)
      notify({
        title: count(
          added,
          ["file added", "files added"],
          ["أُضيف ملف واحد", "أُضيف ملفان", "ملفات أُضيفت", "ملفًا أُضيفت"],
        ),
        body: task.title,
        house: task.house,
      });
  };
  return (
    <Group
      icon={Paperclip}
      title={t("Files", "الملفات")}
      note={task.attachments.length > 0 && <span className="num">{task.attachments.length}</span>}
    >
      {task.attachments.length > 0 && (
        <FileList
          files={task.attachments}
          house={task.house}
          notify={notify}
          open={(file) => calls.openFile(task.id, file.id, file.file_name)}
          note={(file) => (
            <>
              {t(", ", "، ")}
              {dateTime(file.created_at)}
            </>
          )}
        />
      )}
      {task.can.attach && (
        <div className="row">
          <label className="btn btn-plain file" aria-disabled={sending !== null}>
            <Paperclip size={16} />
            {t("Add files", "أضف ملفات")}
            <input
              type="file"
              multiple
              aria-disabled={sending !== null}
              onClick={(event) => {
                if (sending) event.preventDefault();
              }}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length) void add(files);
              }}
            />
          </label>
          <span className="hint" role="status" dir="auto">
            {sending
              ? t(
                  `Adding ${sending.at} of ${sending.of}: ${sending.name}`,
                  `إضافة ${sending.at} من ${sending.of}: ${sending.name}`,
                )
              : t("Up to 20 MB each.", "حتى 20 ميغابايت لكل ملف.")}
          </span>
        </div>
      )}
    </Group>
  );
}

function Comments({ task, calls, run, say }: Part) {
  const { t, dateTime } = useText();
  const [reply, respond] = useState("");
  const [mention, target] = useState("");
  const [body, setBody] = useDraft(`comment:${task.id}`);
  const [sending, setSending] = useState(false);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const comments = [...task.comments].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const send = async () => {
    const text = body.trim();
    if (sending) return;
    if (!text) {
      box.current?.focus();
      return;
    }
    setSending(true);
    const saved = await run(
      () =>
        calls.comment(
          task.id,
          text,
          task.comment_private && shown,
          reply || undefined,
          mention || undefined,
        ),
      t("The comment was not sent", "لم يُرسل التعليق"),
    );
    setSending(false);
    if (!saved) return;
    // Anything typed while it was being sent stays.
    setBody((now) => (now.trim() === text ? "" : now));
    respond("");
    target("");
    setShown(false);
    say(t("Comment sent", "أُرسل التعليق"));
    box.current?.focus();
  };
  return (
    <Group
      icon={MessageSquare}
      title={t("Comments", "التعليقات")}
      note={comments.length > 0 && <span className="num">{comments.length}</span>}
    >
      {comments.length === 0 && (
        <p className="hint">
          {t(
            "Ask a question or leave a note about this task.",
            "اطرح سؤالًا أو اترك ملاحظة عن هذه المهمة.",
          )}
        </p>
      )}
      <ul className="task-comments">
        {comments.map((comment) => (
          <li key={comment.id}>
            <Face who={comment.author ?? { name: "?", arms: null, avatar_url: null }} size={30} />
            <div>
              <strong dir="auto">
                {comment.author?.name ?? t("Someone else on this task", "شخص آخر في المهمة")}
              </strong>{" "}
              <small>{dateTime(comment.created_at)}</small>
              {comment.private && (
                <small className="comment-private">
                  <Lock size={13} />
                  {t("Only managers see this", "يراه المديرون فقط")}
                </small>
              )}
              <p className="task-text" dir="auto">
                {comment.reply_to && (
                  <small className="hint" style={{ display: "block" }}>
                    ↳{" "}
                    {comments.find((x) => x.id === comment.reply_to)?.body.slice(0, 90) ??
                      t("Earlier comment", "تعليق سابق")}
                  </small>
                )}
                {comment.mention && (
                  <strong>
                    @
                    {task.targets?.find((x) => x.key === comment.mention)?.name ??
                      t("Participant", "مشارك")}{" "}
                  </strong>
                )}
                {comment.body}
              </p>
              <CommentTools
                {...{ task, calls, run, say, comment }}
                reply={() => {
                  respond(comment.id);
                  box.current?.focus();
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {task.can.comment && (
        <form
          className="task-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          {reply && (
            <button type="button" className="btn btn-plain" onClick={() => respond("")}>
              ↳ {comments.find((x) => x.id === reply)?.body.slice(0, 60)} ×
            </button>
          )}
          <Recipient
            task={task}
            value={mention}
            change={target}
            label={t("@ Mention a participant", "@ إشارة لمشارك")}
          />
          <Field label={t("Your comment", "تعليقك")}>
            {(id) => (
              <textarea
                ref={box}
                id={id}
                className="input"
                rows={2}
                dir="auto"
                maxLength={4000}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
            )}
          </Field>
          {task.comment_private && (
            <div className="comment-who">
              <label className="check">
                <input
                  type="checkbox"
                  checked={shown}
                  onChange={(event) => setShown(event.target.checked)}
                />
                {t("Show to the person doing the work", "أظهره لمن ينفّذ العمل")}
              </label>
              <p className="hint">
                {shown
                  ? t(
                      "Whoever gets this task next will read it.",
                      "سيقرؤه من يستلم هذه المهمة لاحقًا.",
                    )
                  : t(
                      "Only managers will read it, also after someone else gets the task.",
                      "سيقرؤه المديرون فقط، حتى بعد أن يستلم المهمة شخص آخر.",
                    )}
              </p>
            </div>
          )}
          <div className="row">
            <Button type="submit" icon={<Send size={16} />} aria-disabled={sending}>
              {t("Send comment", "أرسل التعليق")}
            </Button>
          </div>
        </form>
      )}
    </Group>
  );
}

const RECENT = 15;
function Activity({ task }: { task: TaskDetail }) {
  const { t, l, dateTime } = useText();
  const [all, setAll] = useState(false);
  const entries = [...task.activity].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <details className="task-part task-activity">
      <summary className="task-part-head">
        <Clock size={18} />
        <h3>{t("What happened so far", "ما حدث حتى الآن")}</h3>
        <span className="task-note num">{entries.length}</span>
        <ChevronDown size={18} className="task-chevron" />
      </summary>
      <ol>
        {(all ? entries : entries.slice(0, RECENT)).map((entry) => (
          <li key={entry.id}>
            <span className="task-text" dir="auto">
              {l(activitySentence(entry))}
            </span>
            <small>
              {entry.actor && (
                <>
                  <bdi>{entry.actor}</bdi>
                  {t(", ", "، ")}
                </>
              )}
              {dateTime(entry.created_at)}
            </small>
          </li>
        ))}
      </ol>
      {!all && entries.length > RECENT && (
        <Button kind="quiet" onClick={() => setAll(true)}>
          {t("Show everything", "اعرض الكل")}
        </Button>
      )}
    </details>
  );
}

function Recipient({
  task,
  label,
  value,
  change,
}: {
  task: TaskDetail;
  label: string;
  value: string;
  change: (v: string) => void;
}) {
  if (!task.targets?.length) return null;
  return (
    <label>
      <select
        aria-label={label}
        className="input"
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{label}</option>
        {task.targets.map((person) => (
          <option key={person.key} value={person.key}>
            {person.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function CommentTools({
  task,
  calls,
  run,
  comment,
  reply,
}: Part & { comment: TaskDetail["comments"][number]; reply: () => void }) {
  const { t, dateTime } = useText();
  const [edit, set] = useState<{ body: string; revision: number } | null>(null);
  const [versions, show] = useState<{ body: string; edited_at: string }[]>();
  const [error, fail] = useState(false);
  const [busy, wait] = useState(false);
  async function toggle() {
    if (busy) return;
    if (versions) return show(undefined);
    wait(true);
    fail(false);
    try {
      show(await calls.revisions(task.id, comment.id));
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (!edit?.body.trim() || busy) return;
    wait(true);
    const draft = edit;
    const ok = await run(
      () => calls.editComment(task.id, comment.id, draft.body.trim(), draft.revision),
      t("Refresh and retry", "حدث الصفحة وحاول تاني"),
    );
    if (ok) {
      set(null);
      show(undefined);
    }
    wait(false);
  }
  return (
    <>
      {edit && (
        <textarea
          className="input"
          rows={3}
          aria-label={t("Edit comment", "تعديل التعليق")}
          disabled={busy}
          maxLength={4000}
          value={edit.body}
          onChange={(e) => set({ ...edit, body: e.target.value })}
        />
      )}
      <div className="row">
        {task.can.comment && !comment.private && (
          <button className="btn btn-plain" type="button" onClick={reply}>
            {t("Reply", "رد")}
          </button>
        )}
        {task.can.comment &&
          comment.mine &&
          (edit ? (
            <>
              <button
                type="button"
                className="btn btn-solid"
                disabled={busy || !edit.body.trim()}
                onClick={() => void save()}
              >
                {t("Save", "حفظ")}
              </button>
              <button type="button" className="btn btn-plain" onClick={() => set(null)}>
                {t("Cancel", "إلغاء")}
              </button>
            </>
          ) : (
            <button
              className="btn btn-plain"
              type="button"
              onClick={() => set({ body: comment.body, revision: comment.revision ?? 0 })}
            >
              {t("Edit", "تعديل")}
            </button>
          ))}
        {!!comment.revision && (
          <button
            type="button"
            disabled={busy}
            className="btn btn-plain"
            aria-expanded={!!versions}
            onClick={() => void toggle()}
          >
            {t("Edited · history", "تم التعديل · السجل")}
          </button>
        )}
      </div>
      {error && <p role="alert">{t("Cannot load history", "تعذر تحميل السجل")}</p>}
      {versions?.map((v) => (
        <p key={v.edited_at} className="task-text">
          <small>{dateTime(v.edited_at)}</small> · {v.body}
        </p>
      ))}
    </>
  );
}

function DeliveryTerms({ task, calls, run }: Part) {
  const { t, dateTime } = useText();
  const [date, day] = useState("");
  const [clock, time] = useState(task.deadline_time ?? "");
  const [reason, type] = useState("");
  const [busy, wait] = useState(false);
  const ext = task.extension;
  const target = task.targets?.find((x) => x.key === task.waiting_on);
  const act = async (body: Parameters<SharedTaskCalls["extension"]>[1]) => {
    if (busy) return;
    wait(true);
    const ok = await run(
      () => calls.extension(task.id, body),
      t("Check the new deadline or refresh the task", "راجع الموعد الجديد أو حدث المهمة"),
    );
    wait(false);
    if (ok) {
      type("");
      day("");
    }
  };
  return (
    <>
      {task.deliverable && (
        <p className="hint">
          <strong>{t("Required for delivery", "مطلوب للتسليم")}</strong> ·{" "}
          {task.deliverable === "link"
            ? t("Include a link in your note", "أضف رابطا في ملاحظة التسليم")
            : task.deliverable === "file"
              ? t("Attach a file", "أرفق ملفا")
              : t("Finish the checklist", "أكمل القائمة")}
        </p>
      )}
      {task.blocked_at && (
        <p className="hint">
          {t("Blocked since", "متوقفة منذ")} {dateTime(task.blocked_at)}{" "}
          {task.waiting_on && " · " + (target?.name ?? t("Help requested", "تم طلب المساعدة"))}
        </p>
      )}
      {ext && (
        <div className="execution-plan">
          <strong>
            {ext.state === "approved"
              ? t("Extension approved", "تمت الموافقة على التمديد")
              : ext.state === "declined"
                ? t("Extension declined", "تم رفض التمديد")
                : t("Extension requested", "طلب تمديد")}
          </strong>
          <span dir="ltr">
            {ext.date} · {ext.time || "23:59"}
          </span>
          <span dir="auto">{ext.reason}</span>
          {ext.state === "pending" && !task.mine && task.can.edit_terms && (
            <div className="row">
              {[true, false].map((approve) => (
                <button
                  type="button"
                  key={String(approve)}
                  disabled={busy}
                  className={approve ? "btn btn-solid" : "btn btn-quiet"}
                  onClick={() => void act({ request_id: ext.id, approve })}
                >
                  {approve ? t("Approve", "موافقة") : t("Decline", "رفض")}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {task.can.hand_in && task.deadline && ext?.state !== "pending" && (
        <details className="task-form">
          <summary>{t("Request more time", "طلب تمديد الموعد")}</summary>
          <form
            className="execution-plan"
            onSubmit={(e) => {
              e.preventDefault();
              void act({ date_requested: date, time_requested: clock || undefined, reason });
            }}
          >
            <label>
              {t("New deadline", "موعد جديد")}
              <input
                className="input"
                type="date"
                min={task.deadline}
                required
                value={date}
                onChange={(e) => day(e.target.value)}
              />
            </label>
            <label>
              {t("Cairo time", "توقيت القاهرة")}
              <input
                className="input"
                type="time"
                value={clock}
                onChange={(e) => time(e.target.value)}
              />
            </label>
            <label>
              {t("Reason", "السبب")}
              <textarea
                required
                className="input"
                maxLength={1000}
                value={reason}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-solid" disabled={busy || !reason.trim()}>
              {t("Send request", "إرسال الطلب")}
            </button>
          </form>
        </details>
      )}
    </>
  );
}
