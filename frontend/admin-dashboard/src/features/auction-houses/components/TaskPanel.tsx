import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { TaskBody } from "../employee/TaskBody";
import { useText } from "../kit/i18n";
import { Archive, Link2, Pencil, RefreshCw, Settings2, UserRound, X } from "../kit/icons";
import { Badge, Button, Field, Sheet, Skeleton } from "../kit/kit";
import { explain } from "../model/messages";
import {
  assignmentBody, checkAssignment, checkFields, draftFrom, emptyDraft, refusedField, sameDraft, updateBody,
  type Draft, type FormErrors,
} from "../model/task-form";
import { HouseError, type Card, type HouseCard, type TaskDetail } from "../model/types";
import { useRememberTask, useSendFiles, useSharedCalls, useTask, useTaskActions, useTaskForm } from "../queries/tasks";
import { Ask } from "./Ask";
import { FailedWith, PanelNotices, useAuction } from "./AuctionLayout";
import { Group, PickList, focusFirstError } from "./form-parts";
import { AssignFields, DatesFields, DescriptionField, EstimateField, LabelsField, MetricsField, PriorityField, TitleField } from "./task-fields";

type Mode = "view" | "edit" | "assign" | "depends" | "archive";

/** One task, opened over the board. What was typed lives here rather than inside the sheet, so closing by
 *  accident can be undone. */
export function TaskPanel({ house, taskId, card, onClose }: { house: HouseCard; taskId: string; card?: Card; onClose: () => void }) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const query = useTask(taskId);
  const remember = useRememberTask();
  const calls = useSharedCalls(l);
  const actions = useTaskActions(house.id);
  const task = query.data;
  const [mode, setMode] = useState<Mode>("view");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [before, setBefore] = useState<Draft>(emptyDraft);
  const [reason, setReason] = useState("");
  const [opened, setOpened] = useState(0);
  const gone = useRef(false);
  const manage = useRef<HTMLDivElement>(null);
  const came = useRef<Mode>("view");

  const dirty = mode === "archive" ? Boolean(reason.trim()) : (mode === "edit" || mode === "assign") && !sameDraft(draft, before);
  const leaving = useBlocker({ shouldBlockFn: () => dirty && !gone.current, enableBeforeUnload: () => dirty && !gone.current, withResolver: true });
  // Coming back from a form returns to the button that opened it.
  useEffect(() => {
    if (mode === "view" && came.current !== "view") manage.current?.querySelector<HTMLElement>(`[data-mode="${came.current}"]`)?.focus();
    came.current = mode;
  }, [mode]);

  const start = (next: Mode) => {
    if (!task) return;
    const now = draftFrom(task);
    setDraft(now); setBefore(now); setReason(""); setMode(next);
  };
  const back = () => setMode("view");
  const form = { house, draft, set: (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change })), before, back };
  const button = (to: Mode, icon: ReactNode, name: string, kind: "plain" | "danger" = "plain") => (
    <Button key={to} kind={kind} icon={icon} data-mode={to} onClick={() => start(to)}>{name}</Button>
  );
  return (
    <>
      <Sheet key={opened} title={task?.title ?? card?.title ?? t("Task", "المهمة")} house={house} onClose={onClose}>
        {task ? (
          <>
            <WaitingFiles task={task} />
            <div hidden={mode !== "view"} className="panel-view">
              <TaskBody task={task} calls={calls} onChange={remember} notify={(notice) => notify({ house, ...notice })}
                actions={(task.can.edit || task.can.assign || task.can.archive) && (
                  <div className="row panel-actions" ref={manage} role="group" aria-label={t("Manage this task", "إدارة المهمة")}>
                    {task.can.edit && button("edit", <Pencil size={16} />, t("Edit", "تعديل"))}
                    {task.can.assign && button("assign", <UserRound size={16} />, task.holder ? t("Reassign", "إعادة إسناد") : t("Assign", "إسناد"))}
                    {task.can.edit && button("depends", <Link2 size={16} />, t("Depends on", "تعتمد على"))}
                    {task.can.edit && <Link to="/auction-houses/settings" search={{ house: house.id, task: taskId }} className="btn btn-plain"><Settings2 size={16} />{t("Rules for this task", "قواعد هذه المهمة")}</Link>}
                    {task.can.archive && button("archive", <Archive size={16} />, t("Archive", "أرشفة"), "danger")}
                  </div>
                )} />
            </div>
            {mode === "edit" && <EditForm {...form} task={task} save={(body) => actions.update.mutateAsync({ taskId, body })} />}
            {mode === "assign" && <AssignForm {...form} task={task} save={() => actions.assign.mutateAsync({ taskId, body: assignmentBody(draft) })} />}
            {mode === "depends" && <DependsForm house={house} task={task} back={back} />}
            {mode === "archive" && <ArchiveForm reason={reason} setReason={setReason} back={back}
              save={async () => {
                await actions.archive.mutateAsync({ taskId, reason: reason.trim() });
                gone.current = true;
                notify({ title: t("Archived", "أُرشفت المهمة"), body: task.title, house });
                onClose();
              }} />}
          </>
        ) : query.isPending ? <PanelWaiting /> : <FailedWith error={query.error} onRetry={() => void query.refetch()} />}
        <PanelNotices />
      </Sheet>
      {leaving.status === "blocked" && (
        <Ask title={t("Close without saving?", "هل تغلق دون حفظ؟")} body={t("Your changes to this task are not saved yet.", "لم تُحفظ تغييراتك على هذه المهمة بعد.")}
          confirm={t("Discard changes", "تجاهل التغييرات")} cancel={t("Keep editing", "تابع التعديل")} onConfirm={leaving.proceed}
          onCancel={() => { leaving.reset(); setOpened((n) => n + 1); }} />
      )}
    </>
  );
}

/* ---------- the forms that take the panel's place ---------- */

function PanelForm({ title, submit, busyText, danger, error, attempt, onSubmit, back, children }: {
  title: string; submit?: string; busyText?: string; danger?: boolean; error?: string; attempt: number; onSubmit?: () => Promise<void>; back: () => void; children: ReactNode;
}) {
  const { t } = useText();
  const root = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => { if (attempt) focusFirstError(root.current); }, [attempt]);
  const run = async (event: FormEvent) => {
    event.preventDefault();
    if (guard.current || !onSubmit) return;
    guard.current = true;
    setBusy(true);
    try { await onSubmit(); } finally { guard.current = false; setBusy(false); }
  };
  return (
    <form ref={root} className="panel-form" noValidate onSubmit={(event) => void run(event)} aria-busy={busy}>
      <h3 ref={heading} tabIndex={-1}>{title}</h3>
      {children}
      {error && <p className="form-refused" role="alert">{error}</p>}
      <div className="row">
        {submit && <Button kind={danger ? "danger" : "solid"} type="submit" aria-disabled={busy}>{busy ? busyText : submit}</Button>}
        <Button kind="quiet" onClick={back}>{submit ? t("Cancel", "إلغاء") : t("Back to the task", "العودة إلى المهمة")}</Button>
      </div>
    </form>
  );
}
const PanelWaiting = () => {
  const { t } = useText();
  return <div className="panel-wait"><p className="sr" role="status">{t("Loading the task", "جارٍ تحميل المهمة")}</p>{["92%", "70%"].map((width) => <Skeleton key={width} style={{ width }} />)}<Skeleton style={{ height: 62 }} /><Skeleton style={{ height: 42 }} /><Skeleton style={{ height: 120 }} /></div>;
};

type FormProps = { house: HouseCard; task: TaskDetail; draft: Draft; set: (change: Partial<Draft>) => void; before: Draft; back: () => void };

/** Problems found here and refusals from the server, shown beside the field they are about. */
function useRefusals() {
  const { l } = useText();
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<{ errors: FormErrors; general?: string; code?: string }>({ errors: {} });
  return {
    attempt, refused,
    show: () => setAttempt((n) => n + 1),
    clear: () => setRefused({ errors: {} }),
    refuse: (error: unknown) => {
      const said = explain(error);
      const code = error instanceof HouseError ? error.code : undefined;
      const field = error instanceof HouseError ? refusedField(error.code, error.details) : null;
      setRefused(field ? { errors: { [field]: said }, code } : { errors: {}, general: l(said), code });
      setAttempt((n) => n + 1);
    },
  };
}

function EditForm({ house, task, draft, set, before, back, save }: FormProps & { save: (body: ReturnType<typeof updateBody>) => Promise<TaskDetail> }) {
  const { t } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals();
  if (!form.data) return form.isPending ? <PanelWaiting /> : <FailedWith error={form.error} onRetry={() => void form.refetch()} />;
  const { settings } = form.data;
  const problems = () => checkFields(draft, { settings, before });
  const errors = { ...(attempt ? problems() : {}), ...refused.errors };
  const shared = { draft, set: (change: Partial<Draft>) => { clear(); set(change); }, errors, settings };
  return (
    <PanelForm title={t("Edit the task", "تعديل المهمة")} submit={t("Save changes", "احفظ التغييرات")} busyText={t("Saving", "جارٍ الحفظ")} attempt={attempt} error={refused.general} back={back}
      onSubmit={async () => {
        clear();
        if (Object.keys(problems()).length) return show();
        const body = updateBody(before, draft, settings);
        if (!Object.keys(body).length) return back();
        try {
          await save(body);
          notify({ title: t("Changes saved", "حُفظت التغييرات"), house });
          back();
        } catch (error) { refuse(error); void form.refetch(); }
      }}>
      <TitleField {...shared} /><DescriptionField {...shared} /><LabelsField {...shared} /><PriorityField {...shared} />
      <DatesFields {...shared} /><EstimateField {...shared} /><MetricsField {...shared} />
    </PanelForm>
  );
}

function AssignForm({ house, task, draft, set, back, save }: FormProps & { save: () => Promise<TaskDetail> }) {
  const { t, points } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals();
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  if (!form.data) return form.isPending ? <PanelWaiting /> : <FailedWith error={form.error} onRetry={() => void form.refetch()} />;
  const { settings, members } = form.data;
  const holderId = task.holder?.id ?? null;
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const problems = () => checkAssignment(draft, { settings, members, holderId, reasonNeeded });
  const errors = { ...(attempt ? problems() : {}), ...refused.errors };
  return (
    <PanelForm title={task.holder ? t("Reassign the task", "إعادة إسناد المهمة") : t("Assign the task", "إسناد المهمة")}
      submit={task.holder ? t("Reassign", "أعد الإسناد") : t("Assign", "أسند المهمة")} busyText={t("Saving", "جارٍ الحفظ")} attempt={attempt} error={refused.general} back={back}
      onSubmit={async () => {
        clear();
        if (Object.keys(problems()).length) return show();
        try {
          const saved = await save();
          notify({ title: task.holder ? t("Reassigned", "أُعيد إسناد المهمة") : t("Assigned", "أُسندت المهمة"), body: saved.holder && saved.points !== null ? t(`${saved.holder.name} holds it for ${points(saved.points)}.`, `ينفّذها ${saved.holder.name} مقابل ${points(saved.points)}.`) : undefined, house });
          back();
        } catch (error) {
          if (error instanceof HouseError && error.code === "LIMIT_REASON_REQUIRED") setReasonFor(draft.personId);
          refuse(error);
          void form.refetch();
        }
      }}>
      {task.holder && <p className="hint">{t(`${task.holder.name} holds this task now. Reassigning takes it off their list.`, `ينفّذ ${task.holder.name} هذه المهمة الآن. إعادة الإسناد تزيلها من قائمته.`)}</p>}
      <AssignFields draft={draft} set={(change) => { clear(); set(change); }} errors={errors} settings={settings} members={members} holderId={holderId} reasonNeeded={reasonNeeded} />
    </PanelForm>
  );
}

function ArchiveForm({ reason, setReason, save, back }: { reason: string; setReason: (reason: string) => void; save: () => Promise<void>; back: () => void }) {
  const { t } = useText();
  const { attempt, refused, show, clear, refuse } = useRefusals();
  const empty = !reason.trim();
  return (
    <PanelForm danger title={t("Archive this task?", "هل تؤرشف هذه المهمة؟")} submit={t("Archive task", "أرشف المهمة")} busyText={t("Archiving", "جارٍ الأرشفة")} attempt={attempt} error={refused.general} back={back}
      onSubmit={async () => {
        clear();
        if (empty) return show();
        try { await save(); } catch (error) { refuse(error); }
      }}>
      <p>{t("It leaves the board and the list of the person doing it. Time already tracked on it stays.", "ستختفي من اللوحة ومن قائمة من ينفّذها، ويبقى الوقت المسجّل عليها محفوظًا.")}</p>
      <Field label={t("Reason (required)", "السبب (إلزامي)")} error={attempt && empty ? t("Write why this task is archived.", "اكتب سبب أرشفة المهمة.") : undefined} hint={t("Kept in the task's history.", "يُحفظ في سجل المهمة.")}>
        {(id, note) => <textarea id={id} aria-describedby={note} aria-invalid={Boolean(attempt && empty)} aria-required maxLength={1000} className="input" rows={3} dir="auto" value={reason} onChange={(e) => { clear(); setReason(e.target.value); }} />}
      </Field>
    </PanelForm>
  );
}

/** Each tick is saved at once, and undone on screen when the server refuses it. */
function DependsForm({ house, task, back }: { house: HouseCard; task: TaskDetail; back: () => void }) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { addDependency, removeDependency } = useTaskActions(house.id);
  const [error, setError] = useState<string>();
  const busy = addDependency.isPending || removeDependency.isPending;
  const chosen = task.dependencies.map((one) => one.task_id);
  const others = form.data?.tasks.filter((one) => one.id !== task.id) ?? [];
  // A task already chosen stays in the list even when the house no longer offers it.
  const items = [...task.dependencies.filter((one) => !others.some((other) => other.id === one.task_id)).map((one) => ({ id: one.task_id, title: one.title, done: one.done })), ...others];
  const change = async (next: string[]) => {
    if (busy) return;
    setError(undefined);
    const added = next.find((id) => !chosen.includes(id));
    const removed = task.dependencies.find((one) => !next.includes(one.task_id));
    const name = items.find((one) => one.id === (added ?? removed?.task_id))?.title;
    try {
      if (added) await addDependency.mutateAsync({ taskId: task.id, dependsOn: added });
      else if (removed) await removeDependency.mutateAsync({ taskId: task.id, dependencyId: removed.id });
      notify({ title: added ? t("Dependency added", "أُضيف الاعتماد") : t("Dependency removed", "أُزيل الاعتماد"), body: name, house });
    } catch (caught) { setError(l(explain(caught))); }
  };
  return (
    <PanelForm title={t("Tasks that finish first", "مهام تنتهي أولًا")} attempt={0} error={error} back={back}>
      {form.data || form.isPending ? (
        form.isPending ? <PanelWaiting /> : (
          <Group label={t("This task depends on", "تعتمد هذه المهمة على")} hint={busy ? t("Saving", "جارٍ الحفظ") : t("Each choice is saved at once.", "يُحفظ كل اختيار فورًا.")}>
            <PickList many label={t("This task depends on", "تعتمد هذه المهمة على")} value={chosen} onChange={(next) => void change(next)}
              search={t("Search tasks", "ابحث عن مهمة")} none={t("There are no other tasks in this house yet.", "لا توجد مهام أخرى في هذه الدار بعد.")}
              items={items.map((one) => ({ id: one.id, name: one.title, badge: one.done && <Badge tone="good">{t("Finished", "انتهت")}</Badge> }))} />
          </Group>
        )
      ) : <FailedWith error={form.error} onRetry={() => void form.refetch()} />}
    </PanelForm>
  );
}

/** Files chosen while creating the task that did not arrive. They wait here until sent or given up. */
function WaitingFiles({ task }: { task: TaskDetail }) {
  const { t, l } = useText();
  const { waitingFiles, setWaitingFiles, notify } = useAuction();
  const send = useSendFiles();
  const files = waitingFiles[task.id] ?? [];
  if (!files.length) return null;
  const retry = async () => {
    if (send.isPending) return;
    const { failed } = await send.mutateAsync({ task, files: files.map(({ file }) => file) });
    setWaitingFiles(task.id, failed);
    if (!failed.length) notify({ title: t("Files uploaded", "رُفعت الملفات"), body: task.title });
  };
  return (
    <section className="waiting-files" aria-label={t("Files not uploaded", "ملفات لم تُرفع")}>
      <h3>{t("These files were not uploaded", "لم تُرفع هذه الملفات")}</h3>
      <ul>{files.map(({ file, reason }, i) => <li key={`${file.name}-${i}`}><bdi>{file.name}</bdi><small>{l(reason)}</small></li>)}</ul>
      <div className="row">
        <Button kind="solid" icon={<RefreshCw size={16} />} aria-disabled={send.isPending} onClick={() => void retry()}>{send.isPending ? t("Uploading", "جارٍ الرفع") : t("Upload again", "أعد الرفع")}</Button>
        <Button kind="quiet" icon={<X size={16} />} onClick={() => setWaitingFiles(task.id, [])}>{t("Leave them out", "تخطَّ هذه الملفات")}</Button>
      </div>
    </section>
  );
}
