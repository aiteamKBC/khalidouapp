import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { TaskBody } from "../employee/TaskBody";
import { useText } from "../kit/i18n";
import {
  Archive,
  ChevronRight,
  Coins,
  Gavel,
  Link2,
  Mail,
  Pencil,
  Repeat2,
  Ruler,
  Settings2,
  ShieldAlert,
  Undo2,
  UserRound,
} from "../kit/icons";
import { Badge, Button, Field, Popup } from "../kit/kit";
import { useUnits } from "../kit/lots";
import { Veil } from "../kit/routines";
import { presentStep } from "../model/delivery";
import { explain } from "../model/messages";
import { closesIn, type Closes } from "../model/routines";
import { rowsFrom, sameRows, type ShareRow } from "../model/shares";
import {
  assignmentBody,
  changesAgreed,
  changesTerms,
  checkAssignment,
  checkTermsReason,
  checkFields,
  draftFrom,
  emptyDraft,
  refusedField,
  sameDraft,
  termsClosed,
  updateBody,
  type Draft,
  type ErrorField,
  type FormErrors,
  type Rules,
} from "../model/task-form";
import { HouseError, type Card, type HouseCard, type Name, type TaskDetail } from "../model/types";
import {
  useRememberTask,
  useSharedCalls,
  useTask,
  useTaskActions,
  useTaskForm,
} from "../queries/tasks";
import { Ask } from "./Ask";
import { FailedWith, PanelNotices, useAuction } from "./AuctionLayout";
import { AuctionSection, RestSection } from "./AuctionSection";
import { CrewSection } from "./CrewSection";
import { DeliverySection, SkipForm } from "./DeliverySection";
import { Group, PickList } from "./form-parts";
import { OwnTerms, WhyTerms } from "./OwnTerms";
import { PanelForm, PanelWaiting, useRefusals } from "./panel-form";
import { PublishForm } from "./PublishForm";
import { CameBack, TakeBackForm } from "./ReturnedWork";
import { MakeRoutineForm, RoutineLine } from "./routine-parts";
import { SharesForm } from "./SharesForm";
import { GiveStrike } from "./strike-forms";
import {
  AssignFields,
  DatesFields,
  DescriptionField,
  EstimateField,
  LabelsField,
  MetricsField,
  PriorityField,
  TitleField,
} from "./task-fields";

type Mode =
  | "view"
  | "publish"
  | "edit"
  | "assign"
  | "depends"
  | "archive"
  | "shares"
  | "skip"
  | "routine"
  | "takeback";

/** One task, opened over the board. What was typed lives here rather than inside the pop-up, so closing by
 *  accident can be undone. */
export function TaskPanel({
  house,
  taskId,
  card,
  onClose,
}: {
  house: HouseCard;
  taskId: string;
  card?: Card;
  onClose: () => void;
}) {
  const { t, lang } = useText();
  const { notify } = useAuction();
  const query = useTask(taskId);
  const remember = useRememberTask();
  const calls = useSharedCalls(lang);
  const actions = useTaskActions(house.id);
  const task = query.data;
  const [mode, setMode] = useState<Mode>("view");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [before, setBefore] = useState<Draft>(emptyDraft);
  /** Giving work that came back to someone, on the task itself. */
  const [give, setGive] = useState<Draft>(emptyDraft);
  const [striking, setStriking] = useState(false);
  const [rules, setRules] = useState<Rules>({});
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<ShareRow[]>([]);
  const [rowsBefore, setRowsBefore] = useState<ShareRow[]>([]);
  const [name, setName] = useState<Name>({ en: "", ar: "" });
  const [opened, setOpened] = useState(0);
  const gone = useRef(false);
  const manage = useRef<HTMLDivElement>(null);
  const came = useRef<Mode>("view");

  const dirty =
    mode === "archive" || mode === "skip" || mode === "takeback"
      ? Boolean(reason.trim())
      : mode === "routine"
        ? Boolean(name.en.trim() || name.ar.trim())
        : mode === "shares"
          ? Boolean(reason.trim()) || !sameRows(rows, rowsBefore)
          : mode === "view"
            ? Boolean(give.reason.trim())
            : (mode === "edit" || mode === "assign" || mode === "publish") &&
              (!sameDraft(draft, before) || Object.keys(rules).length > 0);
  const leaving = useBlocker({
    shouldBlockFn: () => dirty && !gone.current,
    enableBeforeUnload: () => dirty && !gone.current,
    withResolver: true,
  });
  // Coming back from a form returns to the button that opened it.
  useEffect(() => {
    // The button may be gone with what it did, and then the task itself takes the focus.
    if (mode === "view" && came.current !== "view")
      (
        manage.current?.querySelector<HTMLElement>(`[data-mode="${came.current}"]`) ??
        manage.current
      )?.focus();
    came.current = mode;
  }, [mode]);

  const start = (next: Mode) => {
    if (!task) return;
    const now = draftFrom(task);
    const shared = rowsFrom(task.shares);
    setDraft(now);
    setBefore(now);
    setRules({});
    setReason("");
    setName({ en: "", ar: "" });
    setRows(shared);
    setRowsBefore(shared);
    setMode(next);
  };
  const back = () => setMode("view");
  // Managers get every entry, so this says whether there were ever bids to read.
  const hadAuction = task?.activity.some(
    (one) => one.action === "published" || one.action === "awarded",
  );
  // Nobody holds a task that is still open for bids, so there is nothing to share or to accept.
  const held = Boolean(task?.holder) && task?.meaning !== "auction";
  const crew = held && !task?.delivery.posted && Boolean(task?.shares.helpers.length);
  // With nothing handed in and nothing in the way, who will accept is background, so it comes after the work.
  const early = task?.delivery.state === "none" && !task.delivery.waiting_for.length;
  const step = task && presentStep(task.delivery);
  // The person a strike would be about: whoever holds the work, or had it last.
  const last = task?.returned?.person ?? task?.holder;
  const strike = task?.can.strike && last && (
    <Button
      kind={task.returned ? "quiet" : "plain"}
      icon={<ShieldAlert size={16} />}
      onClick={() => setStriking(true)}
    >
      {t("Give a strike", "أعطِ إنذارًا")}
    </Button>
  );
  const closed = termsClosed(task?.can);
  const form = {
    house,
    draft,
    set: (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change })),
    before,
    back,
  };
  const button = (
    to: Mode,
    icon: ReactNode,
    name: string,
    kind: "solid" | "plain" | "danger" = "plain",
  ) => (
    <Button key={to} kind={kind} icon={icon} data-mode={to} onClick={() => start(to)}>
      {name}
    </Button>
  );
  const change =
    task?.can.edit_shares &&
    button("shares", <Coins size={16} />, t("Change shares", "تعديل الحصص"));
  const delivery = held && task && (
    <DeliverySection
      task={task}
      skip={
        task.can.skip_step &&
        step?.id &&
        !step.last &&
        button(
          "skip",
          <ChevronRight size={16} className="flips" />,
          t("Skip this step", "تخطَّ هذه الخطوة"),
        )
      }
    />
  );
  return (
    <>
      <Popup
        key={opened}
        title={task?.title ?? card?.title ?? t("Task", "المهمة")}
        house={house}
        onClose={onClose}
      >
        {task ? (
          <>
            <div hidden={mode !== "view"} className="panel-view" ref={manage} tabIndex={-1}>
              {task.lot?.from?.task_id && (
                <p className="cut-from">
                  <Ruler size={16} />
                  <span>
                    {t("Cut from ", "جزء من ")}
                    <Link
                      to="/auction-houses/$houseId"
                      params={{ houseId: house.id }}
                      search={{ task: task.lot.from.task_id }}
                    >
                      {task.lot.from.title}
                    </Link>
                  </span>
                </p>
              )}
              {task.routine && <RoutineLine routine={task.routine} />}
              {task.points_hidden && <Veil />}
              {task.returned && (
                <CameBack
                  house={house}
                  task={task}
                  returned={task.returned}
                  strike={strike}
                  draft={give}
                  set={(change) => setGive((now) => ({ ...now, ...change }))}
                  edit={
                    task.can.edit &&
                    button(
                      "edit",
                      <Pencil size={16} />,
                      t("Edit the task first", "عدّل المهمة أولًا"),
                    )
                  }
                  publish={
                    task.can.publish &&
                    button(
                      "publish",
                      <Gavel size={16} />,
                      t("Put it back in auction", "أعدها إلى المزاد"),
                    )
                  }
                  onGiven={() => {
                    setGive(emptyDraft());
                    manage.current?.focus();
                  }}
                />
              )}
              {task.can.rest && <RestSection task={task} />}
              {(task.can.run_auction || task.auction) && (
                <AuctionSection task={task} house={house} />
              )}
              {!early && delivery}
              {crew && <CrewSection task={task} change={change} />}
              <TaskBody
                task={task}
                calls={calls}
                onChange={remember}
                notify={(notice) => notify({ house, ...notice })}
                actions={
                  (task.can.edit ||
                    task.can.assign ||
                    task.can.archive ||
                    task.can.publish ||
                    task.can.make_routine ||
                    task.can.take_back ||
                    strike ||
                    hadAuction ||
                    (change && !crew)) && (
                    <div
                      className="row panel-actions"
                      role="group"
                      aria-label={t("Manage this task", "إدارة المهمة")}
                    >
                      {task.can.publish &&
                        !task.returned &&
                        button(
                          "publish",
                          <Gavel size={16} />,
                          t("Publish for bids", "انشرها للعروض"),
                          "solid",
                        )}
                      {hadAuction && !task.auction && (
                        <Link
                          to="/auction-houses/task/$taskId/bids"
                          params={{ taskId }}
                          className="btn btn-plain"
                        >
                          <Mail size={16} />
                          {t("See the bids", "اعرض العروض")}
                        </Link>
                      )}
                      {task.can.edit &&
                        !task.returned &&
                        button("edit", <Pencil size={16} />, t("Edit", "تعديل"))}
                      {task.can.assign &&
                        !task.returned &&
                        button(
                          "assign",
                          <UserRound size={16} />,
                          task.holder ? t("Reassign", "إعادة إسناد") : t("Assign", "إسناد"),
                        )}
                      {!crew && change}
                      {task.can.edit &&
                        button("depends", <Link2 size={16} />, t("Depends on", "تعتمد على"))}
                      {task.can.make_routine &&
                        button(
                          "routine",
                          <Repeat2 size={16} />,
                          t("Make it a routine", "اجعلها متكررة"),
                        )}
                      {closed && (
                        <Button
                          icon={<Settings2 size={16} />}
                          disabled
                          aria-describedby="own-terms"
                        >
                          {t("Rules for this task", "قواعد هذه المهمة")}
                        </Button>
                      )}
                      {task.can.edit && !closed && (
                        <Link
                          to="/auction-houses/settings"
                          search={{ house: house.id, task: taskId }}
                          className="btn btn-plain"
                        >
                          <Settings2 size={16} />
                          {t("Rules for this task", "قواعد هذه المهمة")}
                        </Link>
                      )}
                      {task.can.take_back &&
                        button(
                          "takeback",
                          <Undo2 size={16} />,
                          t("Take the work back", "استرجع العمل"),
                        )}
                      {!task.returned && strike}
                      {task.can.archive &&
                        button("archive", <Archive size={16} />, t("Archive", "أرشفة"), "danger")}
                      {closed && <OwnTerms id="own-terms" />}
                    </div>
                  )
                }
              />
              {early && delivery}
            </div>
            {mode === "publish" && (
              <PublishForm {...form} task={task} rules={rules} setRules={setRules} />
            )}
            {mode === "edit" && (
              <EditForm
                {...form}
                task={task}
                save={(body) => actions.update.mutateAsync({ taskId, body })}
              />
            )}
            {mode === "assign" && (
              <AssignForm
                {...form}
                task={task}
                save={(withWhy) =>
                  actions.assign.mutateAsync({ taskId, body: assignmentBody(draft, withWhy) })
                }
              />
            )}
            {mode === "depends" && <DependsForm house={house} task={task} back={back} />}
            {mode === "shares" && (
              <SharesForm
                house={house}
                task={task}
                draft={{ rows, reason }}
                before={rowsBefore}
                back={back}
                set={(next) => {
                  if (next.rows) setRows(next.rows);
                  if (next.reason !== undefined) setReason(next.reason);
                }}
              />
            )}
            {mode === "skip" &&
              (step && !step.last ? (
                <SkipForm
                  house={house}
                  task={task}
                  step={step}
                  reason={reason}
                  setReason={setReason}
                  back={back}
                />
              ) : (
                <PanelForm
                  title={t("This step is over", "انتهت هذه الخطوة")}
                  attempt={0}
                  back={back}
                >
                  <p>
                    {t(
                      "The work has already moved on, so there is nothing to skip.",
                      "انتقل العمل بالفعل، فلا توجد خطوة لتخطيها.",
                    )}
                  </p>
                </PanelForm>
              ))}
            {mode === "routine" && (
              <MakeRoutineForm
                house={house}
                task={task}
                name={name}
                setName={setName}
                back={back}
              />
            )}
            {mode === "takeback" && (
              <TakeBackForm
                house={house}
                task={task}
                reason={reason}
                setReason={setReason}
                back={back}
              />
            )}
            {mode === "archive" && (
              <ArchiveForm
                task={task}
                reason={reason}
                setReason={setReason}
                back={back}
                save={async (confirmed) => {
                  await actions.archive.mutateAsync({
                    taskId,
                    body: { reason: reason.trim(), ...(confirmed ? { confirm_closes: true } : {}) },
                  });
                  gone.current = true;
                  notify({ title: t("Archived", "أُرشفت المهمة"), body: task.title, house });
                  onClose();
                }}
              />
            )}
          </>
        ) : query.isPending ? (
          <PanelWaiting />
        ) : (
          <FailedWith error={query.error} onRetry={() => void query.refetch()} />
        )}
        <PanelNotices />
      </Popup>
      {striking && last && task && (
        <GiveStrike
          who={last}
          house={task.house}
          task={{ id: task.id, title: task.title }}
          {...(task.returned ? { returned: task.returned.strikes } : {})}
          onClose={() => setStriking(false)}
        />
      )}
      {leaving.status === "blocked" && (
        <Ask
          title={t("Close without saving?", "هل تغلق دون حفظ؟")}
          body={t(
            "Your changes to this task are not saved yet.",
            "لم تُحفظ تغييراتك على هذه المهمة بعد.",
          )}
          confirm={t("Discard changes", "تجاهل التغييرات")}
          cancel={t("Keep editing", "تابع التعديل")}
          onConfirm={leaving.proceed}
          onCancel={() => {
            leaving.reset();
            setOpened((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

/* ---------- the forms that take the panel's place ---------- */

type FormProps = {
  house: HouseCard;
  task: TaskDetail;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  before: Draft;
  back: () => void;
};

function EditForm({
  house,
  task,
  draft,
  set,
  before,
  back,
  save,
}: FormProps & { save: (body: ReturnType<typeof updateBody>) => Promise<TaskDetail> }) {
  const { t } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals();
  const [clock, setClock] = useState(task.deadline_time ?? "");
  const [seen] = useState(task.seen_at);
  if (!form.data)
    return form.isPending ? (
      <PanelWaiting />
    ) : (
      <FailedWith error={form.error} onRetry={() => void form.refetch()} />
    );
  const { settings } = form.data;
  const clockChanged = Boolean(draft.deadline) && clock !== (task.deadline_time ?? "");
  const whyNeeded =
    changesTerms(updateBody(before, draft, settings), Boolean(task.holder)) ||
    (clockChanged && Boolean(task.holder));
  const problems = (): FormErrors => {
    const why = whyNeeded ? checkTermsReason(draft.why) : undefined;
    return { ...checkFields(draft, { settings, before }), ...(why && { why }) };
  };
  const errors = { ...(attempt ? problems() : {}), ...refused.errors };
  const shared = {
    draft,
    set: (change: Partial<Draft>) => {
      clear();
      set(change);
    },
    errors,
    settings,
  };
  return (
    <PanelForm
      title={t("Edit the task", "تعديل المهمة")}
      submit={t("Save changes", "احفظ التغييرات")}
      busyText={t("Saving", "جارٍ الحفظ")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (Object.keys(problems()).length) return show();
        const body = {
          ...updateBody(before, draft, settings),
          ...(clockChanged && { deadline_time: clock || null }),
        };
        if (!Object.keys(body).length) return back();
        try {
          await save({ ...body, seen_at: seen, ...(whyNeeded && { reason: draft.why.trim() }) });
          notify({ title: t("Changes saved", "حُفظت التغييرات"), house });
          back();
        } catch (error) {
          refuse(error);
          void form.refetch();
        }
      }}
    >
      {termsClosed(task.can) && <OwnTerms />}
      {task.can.edit_terms && draft.deadline && settings["task_form.deadline"] !== "off" && (
        <label>
          {t("Time in Cairo", "الوقت بتوقيت القاهرة")}{" "}
          <input
            className="input"
            type="time"
            value={clock}
            onChange={(e) => setClock(e.target.value)}
          />
        </label>
      )}
      <TitleField {...shared} />
      <DescriptionField {...shared} />
      <LabelsField {...shared} />
      <PriorityField {...shared} />
      <DatesFields {...shared} closed={termsClosed(task.can)} />
      <EstimateField {...shared} />
      <MetricsField {...shared} closed={termsClosed(task.can)} />
      {whyNeeded && (
        <WhyTerms value={draft.why} error={errors.why} onChange={(why) => shared.set({ why })} />
      )}
    </PanelForm>
  );
}

const ASSIGN_ASKS: ErrorField[] = ["person", "points", "reason", "why"];
function AssignForm({
  house,
  task,
  draft,
  set,
  back,
  save,
}: FormProps & { save: (withWhy: boolean) => Promise<TaskDetail> }) {
  const { t, points } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals((field) =>
    ASSIGN_ASKS.includes(field),
  );
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [whyAsked, setWhyAsked] = useState(false);
  if (!form.data)
    return form.isPending ? (
      <PanelWaiting />
    ) : (
      <FailedWith error={form.error} onRetry={() => void form.refetch()} />
    );
  const { settings, members } = form.data;
  const holderId = task.holder?.id ?? null;
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  // The server may know of newer points than this form was opened with, and then it asks for the reason itself.
  const whyNeeded = whyAsked && draft.personId === holderId;
  const problems = () =>
    checkAssignment(draft, {
      settings,
      members,
      holderId,
      reasonNeeded,
      agreed: task.points,
      whyNeeded,
    });
  const errors = { ...(attempt ? problems() : {}), ...refused.errors };
  return (
    <PanelForm
      title={
        task.holder
          ? t("Reassign the task", "إعادة إسناد المهمة")
          : t("Assign the task", "إسناد المهمة")
      }
      submit={task.holder ? t("Reassign", "أعد الإسناد") : t("Assign", "أسند المهمة")}
      busyText={t("Saving", "جارٍ الحفظ")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (Object.keys(problems()).length) return show();
        try {
          const saved = await save(whyNeeded || changesAgreed(draft, holderId, task.points));
          notify({
            title: task.holder
              ? t("Reassigned", "أُعيد إسناد المهمة")
              : t("Assigned", "أُسندت المهمة"),
            body:
              saved.holder && saved.points !== null
                ? t(
                    `${saved.holder.name} holds it for ${points(saved.points)}.`,
                    `ينفّذها ${saved.holder.name} مقابل ${points(saved.points)}.`,
                  )
                : undefined,
            house,
          });
          back();
        } catch (error) {
          if (error instanceof HouseError && error.code === "LIMIT_REASON_REQUIRED")
            setReasonFor(draft.personId);
          if (error instanceof HouseError && refusedField(error.code, error.details) === "why")
            setWhyAsked(true);
          refuse(error);
          void form.refetch();
        }
      }}
    >
      {task.holder && (
        <p className="hint">
          {t(
            `${task.holder.name} holds this task now. Reassigning takes it off their list.`,
            `ينفّذ ${task.holder.name} هذه المهمة الآن. إعادة الإسناد تزيلها من قائمته.`,
          )}
        </p>
      )}
      <AssignFields
        draft={draft}
        set={(change) => {
          clear();
          set(change);
        }}
        errors={errors}
        settings={settings}
        members={members}
        holderId={holderId}
        reasonNeeded={reasonNeeded}
        agreed={task.points}
        whyNeeded={whyNeeded}
      />
    </PanelForm>
  );
}

/** Archiving also closes what nobody took of a larger task. That is named here first, and the answer says it was read. */
function ArchiveForm({
  task,
  reason,
  setReason,
  save,
  back,
}: {
  task: TaskDetail;
  reason: string;
  setReason: (reason: string) => void;
  save: (confirmed: boolean) => Promise<void>;
  back: () => void;
}) {
  const { t } = useText();
  const { attempt, refused, show, clear, refuse } = useRefusals();
  // Something changed after this form was opened: the server's refusal carries the newer list.
  const [newer, setNewer] = useState<Closes | null>(null);
  const closes = newer ?? task.archive_closes;
  const empty = !reason.trim();
  return (
    <PanelForm
      danger
      title={t("Archive this task?", "هل تؤرشف هذه المهمة؟")}
      submit={
        closes?.units || closes?.parts
          ? t("Archive and close the rest", "أرشف المهمة وأغلق المتبقي")
          : t("Archive task", "أرشف المهمة")
      }
      busyText={t("Archiving", "جارٍ الأرشفة")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (empty) return show();
        try {
          await save(Boolean(closes));
        } catch (error) {
          if (error instanceof HouseError && error.code === "CONFIRM_CLOSES")
            setNewer(closesIn(error.details));
          refuse(error);
        }
      }}
    >
      <p>
        {t(
          "It leaves the board and the list of the person doing it. Time already tracked on it stays.",
          "ستختفي من اللوحة ومن قائمة من ينفّذها، ويبقى الوقت المسجّل عليها محفوظًا.",
        )}
      </p>
      {closes && <WillClose closes={closes} task={task} />}
      <Field
        label={t("Reason (required)", "السبب (إلزامي)")}
        error={
          attempt && empty
            ? t("Write why this task is archived.", "اكتب سبب أرشفة المهمة.")
            : undefined
        }
        hint={t("Kept in the task's history.", "يُحفظ في سجل المهمة.")}
      >
        {(id, note) => (
          <textarea
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(attempt && empty)}
            aria-required
            maxLength={1000}
            className="input"
            rows={3}
            dir="auto"
            value={reason}
            onChange={(e) => {
              clear();
              setReason(e.target.value);
            }}
          />
        )}
      </Field>
    </PanelForm>
  );
}

function WillClose({ closes, task }: { closes: Closes; task: TaskDetail }) {
  const { t, count } = useText();
  const units = useUnits();
  const { waiting } = closes;
  const rest = closes.units
    ? units(closes.units, task.lot?.unit ?? null)
    : closes.parts
      ? count(closes.parts, ["part", "parts"], ["جزء واحد", "جزءان", "أجزاء", "جزءًا"])
      : null;
  return (
    <div
      className="closes"
      role="group"
      aria-label={t("What else this closes", "ما تغلقه الأرشفة أيضًا")}
    >
      {rest && (
        <p>
          {t("Nobody has taken ", "لم يأخذ أحد: ")}
          <strong>{rest}</strong>
          {t(
            ". Archiving closes them for good. Work already given out carries on.",
            ". تُغلق نهائيًا مع الأرشفة، ويستمر العمل الذي أُسند بالفعل.",
          )}
        </p>
      )}
      {waiting.length > 0 && (
        <>
          <p>
            {t(
              `${count(waiting.length, ["task stops", "tasks stop"], ["", "", "", ""])} waiting for this one and can start:`,
              `لن تنتظر هذه المهام بعد الآن ويمكن بدؤها (${waiting.length}):`,
            )}
          </p>
          <ul>
            {waiting.map((one) => (
              <li key={one.id} dir="auto">
                {one.title}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Each tick is saved at once, and undone on screen when the server refuses it. */
function DependsForm({
  house,
  task,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  back: () => void;
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { addDependency, removeDependency } = useTaskActions(house.id);
  const [error, setError] = useState<string>();
  const busy = addDependency.isPending || removeDependency.isPending;
  const chosen = task.dependencies.map((one) => one.task_id);
  const others = form.data?.tasks.filter((one) => one.id !== task.id) ?? [];
  // A task already chosen stays in the list even when the house no longer offers it.
  const items = [
    ...task.dependencies
      .filter((one) => !others.some((other) => other.id === one.task_id))
      .map((one) => ({ id: one.task_id, title: one.title, done: one.done })),
    ...others,
  ];
  const change = async (next: string[]) => {
    if (busy) return;
    setError(undefined);
    const added = next.find((id) => !chosen.includes(id));
    const removed = task.dependencies.find((one) => !next.includes(one.task_id));
    const name = items.find((one) => one.id === (added ?? removed?.task_id))?.title;
    try {
      if (added) await addDependency.mutateAsync({ taskId: task.id, dependsOn: added });
      else if (removed)
        await removeDependency.mutateAsync({ taskId: task.id, dependencyId: removed.id });
      notify({
        title: added
          ? t("Dependency added", "أُضيف الاعتماد")
          : t("Dependency removed", "أُزيل الاعتماد"),
        body: name,
        house,
      });
    } catch (caught) {
      setError(l(explain(caught)));
    }
  };
  return (
    <PanelForm
      title={t("Tasks that finish first", "مهام تنتهي أولًا")}
      attempt={0}
      error={error}
      back={back}
    >
      {form.data || form.isPending ? (
        form.isPending ? (
          <PanelWaiting />
        ) : (
          <Group
            label={t("This task depends on", "تعتمد هذه المهمة على")}
            hint={
              busy
                ? t("Saving", "جارٍ الحفظ")
                : t("Each choice is saved at once.", "يُحفظ كل اختيار فورًا.")
            }
          >
            <PickList
              many
              label={t("This task depends on", "تعتمد هذه المهمة على")}
              value={chosen}
              onChange={(next) => void change(next)}
              search={t("Search tasks", "ابحث عن مهمة")}
              none={t(
                "There are no other tasks in this house yet.",
                "لا توجد مهام أخرى في هذه الدار بعد.",
              )}
              items={items.map((one) => ({
                id: one.id,
                name: one.title,
                badge: one.done && <Badge tone="good">{t("Finished", "انتهت")}</Badge>,
              }))}
            />
          </Group>
        )
      ) : (
        <FailedWith error={form.error} onRetry={() => void form.refetch()} />
      )}
    </PanelForm>
  );
}
