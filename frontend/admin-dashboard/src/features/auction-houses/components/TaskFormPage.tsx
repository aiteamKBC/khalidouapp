import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { TaskCard } from "../employee/HouseBoard";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { CalendarDays, ChevronLeft, FileText, Gauge, Link2, ListChecks, Paperclip, UserRound, X } from "../kit/icons";
import { Button, Empty, Field, Skeleton, Switch } from "../kit/kit";
import { explain } from "../model/messages";
import {
  MAX_FILE_BYTES, changeRule, checkNewTask, createBody, directAllowed, emptyDraft, fieldMode, metricsIn, refusedField, ruleValue, sameDraft, toNumber,
  type Draft, type FormErrors, type RuleKey, type Rules,
} from "../model/task-form";
import { HouseError, type Card, type SettingValue, type TaskForm } from "../model/types";
import { useCreateTask, useTaskForm } from "../queries/tasks";
import { Ask } from "./Ask";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { Group, Layer, ListInput, PickList, focusFirstError } from "./form-parts";
import { AssignFields, DatesFields, DescriptionField, EstimateField, LabelsField, MetricsField, PriorityField, TitleField, shows } from "./task-fields";

export function TaskFormPage({ houseId }: { houseId: string }) {
  const { t, l } = useText();
  const form = useTaskForm(houseId);
  const house = form.data?.house;
  return (
    <div className="page" aria-busy={form.isPending}>
      <Bar house={house} title={t("New task", "مهمة جديدة")} fact={house && <bdi>{l(house.name)}</bdi>}
        back={<Link to="/auction-houses/$houseId" params={{ houseId }} className="btn btn-quiet back"><ChevronLeft size={18} /><span>{t("Board", "اللوحة")}</span></Link>}>
        <LanguageButton />
      </Bar>
      {form.data ? <Editor key={houseId} form={form.data} onStale={() => void form.refetch()} />
        : form.isPending ? <FormWaiting />
        : <><FailedWith error={form.error} onRetry={() => void form.refetch()} />
            <p className="mid"><Link to="/auction-houses" className="btn btn-quiet">{t("See your houses", "عرض دورك")}</Link></p></>}
    </div>
  );
}

const Section = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => (
  <section className="form-card"><h2 className="section-title"><span className="section-icon">{icon}</span>{title}</h2>{children}</section>
);

function Editor({ form, onStale }: { form: TaskForm; onStale: () => void }) {
  const { t, l } = useText();
  const { notify, setWaitingFiles } = useAuction();
  const navigate = useNavigate();
  const { house, settings, members } = form;
  const create = useCreateTask(house.id);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [rules, setRules] = useState<Rules>({});
  const [files, setFiles] = useState<File[]>([]);
  const [tooBig, setTooBig] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  /** What the server refused. Editing anything clears it, because the answer may no longer hold. */
  const [refused, setRefused] = useState<{ errors: FormErrors; general?: string }>({ errors: {} });
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [sending, setSending] = useState(0);
  const root = useRef<HTMLFormElement>(null);
  const done = useRef(false);
  const busy = useRef(false);

  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const check = { settings, members, rules, fileCount: files.length, reasonNeeded };
  const errors: FormErrors = { ...(attempt ? checkNewTask(draft, check) : {}), ...refused.errors };
  const dirty = files.length > 0 || Object.keys(rules).length > 0 || !sameDraft(draft, emptyDraft());
  const leaving = useBlocker({ shouldBlockFn: () => dirty && !done.current, enableBeforeUnload: () => dirty && !done.current, withResolver: true });
  useEffect(() => { if (attempt) focusFirstError(root.current); }, [attempt]);

  const touched = () => setRefused({ errors: {} });
  const set = (change: Partial<Draft>) => { touched(); setDraft((now) => ({ ...now, ...change })); };
  const rule = (key: RuleKey, value: SettingValue) => { touched(); setRules((now) => changeRule(settings, now, key, value)); };
  const layer = (key: RuleKey) => rules[key] && (
    <Layer scope={rules[key].scope} onUndo={() => rule(key, settings[key] ?? null)}
      onScope={(scope) => setRules((now) => (now[key] ? { ...now, [key]: { ...now[key], scope } } : now))} />
  );
  const addFiles = (picked: File[]) => {
    touched();
    setTooBig(picked.filter((file) => file.size > MAX_FILE_BYTES).map((file) => file.name));
    setFiles((now) => [...now, ...picked.filter((file) => file.size <= MAX_FILE_BYTES)]);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const problems = checkNewTask(draft, check);
    setRefused({ errors: {} });
    if (Object.keys(problems).length) return setAttempt((n) => n + 1);
    busy.current = true;
    try {
      const { task, failed } = await create.mutateAsync({ body: createBody(draft, settings, rules), files: shows(settings, "attachments") ? files : [], onFile: setSending });
      done.current = true;
      const holder = members.find((member) => member.id === draft.personId)?.name ?? "";
      notify({ title: t("Task created", "أُنشئت المهمة"), body: t(`${holder} now holds “${task.title}”.`, `أُسندت «${task.title}» إلى ${holder}.`), house });
      if (failed.length) {
        setWaitingFiles(task.id, failed);
        const names = failed.map(({ file }) => file.name).join(t(", ", "، "));
        notify({ bad: true, house, title: t("Some files were not uploaded", "لم تُرفع بعض الملفات"), body: t(`${names}. Send them again from the task.`, `${names}. أعد إرسالها من داخل المهمة.`) });
      }
      await navigate({ to: "/auction-houses/$houseId", params: { houseId: house.id }, search: failed.length ? { task: task.id } : {} });
    } catch (error) {
      const said = explain(error);
      const code = error instanceof HouseError ? error.code : "";
      const field = error instanceof HouseError ? refusedField(code, error.details) : null;
      if (code === "LIMIT_REASON_REQUIRED") setReasonFor(draft.personId);
      const unsure = code === "NETWORK_TIMEOUT" || code === "NETWORK_ERROR";
      setRefused({
        errors: field ? { [field]: said } : {},
        general: field ? undefined : unsure
          ? t("No answer came back, so the task may already exist. Look at the board before you create it again. Everything you typed is still here.", "لم يصل رد من الخادم، وقد تكون المهمة أُنشئت بالفعل. راجع اللوحة قبل إنشائها مرة أخرى. كل ما كتبته محفوظ هنا.")
          : l(said),
      });
      // The rules or the people changed while this form was open.
      if (field || code.startsWith("FIELD_") || code === "DIRECT_ASSIGNMENT_OFF") onStale();
      setAttempt((n) => n + 1);
    } finally {
      busy.current = false;
      setSending(0);
    }
  };

  const settingsLink = (group: string) => (
    <Link to="/auction-houses/settings" search={{ house: house.id, group }} className="btn btn-solid">{t("Open the house settings", "افتح إعدادات الدار")}</Link>
  );
  if (house.status === "archived" && !dirty)
    return <Empty art="keys" title={t("This house is archived", "هذه الدار مؤرشفة")}>{t("It takes no new tasks. An admin can open it again in settings.", "لا تستقبل مهام جديدة. يمكن لأحد المسؤولين إعادة فتحها من الإعدادات.")}</Empty>;
  if (!directAllowed(settings) && !dirty)
    return (
      <Empty art="keys" title={t("This house does not give tasks directly", "هذه الدار لا تُسند المهام مباشرة")} action={house.can_manage ? settingsLink("award") : undefined}>
        {t("The rule “Managers may assign without an auction” is off. Turn it on to give a task to someone for points.", "قاعدة «يمكن للمدير الإسناد دون مزاد» متوقفة. فعّلها لإسناد مهمة لأحد الأعضاء مقابل نقاط.")}
      </Empty>
    );

  const shared = { draft, set, errors, settings, rules };
  const say = (field: keyof FormErrors) => (errors[field] ? l(errors[field]) : undefined);
  const need = (field: Parameters<typeof fieldMode>[1], name: string) => (fieldMode(settings, field) === "required" ? t(`${name} (required)`, `${name} (إلزامي)`) : name);
  const metrics = metricsIn(settings, rules);
  const waits = ruleValue(settings, rules, "work.dependencies_block_start") === true;
  const working = create.isPending;
  return (
    <div className="publish">
      <form ref={root} className="publish-form" noValidate onSubmit={(event) => void submit(event)} aria-busy={working}>
        <Section icon={<FileText size={19} />} title={t("The task", "المهمة")}>
          <TitleField {...shared} />
          <DescriptionField {...shared} />
          {shows(settings, "attachments") && (
            <Group label={need("attachments", t("Photos and files", "الصور والملفات"))} error={say("attachments")}
              hint={t("Up to 20 MB each. They are uploaded when you create the task.", "حتى 20 ميجابايت لكل ملف، وتُرفع عند إنشاء المهمة.")}>
              <div className="files">
                <label className="btn btn-plain file"><Paperclip size={16} />{t("Add photos or files", "أضف صورًا أو ملفات")}
                  <input type="file" multiple onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>
                {files.length > 0 && <ul>{files.map((file, i) => (
                  <li key={`${file.name}-${i}`}><Paperclip size={14} /><bdi>{file.name}</bdi><small>{fileSize(file.size, t)}</small>
                    <button type="button" className="icon" aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)} onClick={() => setFiles((now) => now.filter((_, k) => k !== i))}><X size={16} /></button></li>
                ))}</ul>}
              </div>
              {tooBig.length > 0 && <p className="field-error" role="alert">{t(`Not added, larger than 20 MB: ${tooBig.join(", ")}`, `لم تُضف لأنها أكبر من 20 ميجابايت: ${tooBig.join("، ")}`)}</p>}
            </Group>
          )}
          <LabelsField {...shared} />
          <PriorityField {...shared} />
        </Section>

        <Section icon={<UserRound size={19} />} title={t("Who does it, and for how many points", "من ينفّذها ومقابل كم نقطة")}>
          <AssignFields {...shared} members={members} reasonNeeded={reasonNeeded} />
        </Section>

        {shows(settings, "metrics") && (
          <Section icon={<Gauge size={19} />} title={t("Metrics", "المقاييس")}>
            <MetricsField {...shared}>
              {metrics.length > 0 && (
                <div className="ticks" role="group" aria-label={t("Metrics on this task", "مقاييس هذه المهمة")}>
                  {metrics.map((metric) => (
                    <label key={metric.id} className="check"><input type="checkbox" checked={metric.active}
                      onChange={(e) => rule("metrics.list", metrics.map((one) => (one.id === metric.id ? { ...one, active: e.target.checked } : one)))} /><span dir="auto">{l(metric.name)}</span></label>
                  ))}
                </div>
              )}
            </MetricsField>
            {layer("metrics.list")}
          </Section>
        )}

        {(shows(settings, "deadline") || shows(settings, "estimate")) && (
          <Section icon={<CalendarDays size={19} />} title={t("Dates and time", "المواعيد والوقت")}>
            <DatesFields {...shared} />
            <EstimateField {...shared} />
          </Section>
        )}

        {shows(settings, "checklist") && (
          <Section icon={<ListChecks size={19} />} title={t("Checklist", "قائمة التحقق")}>
            <Field label={need("checklist", t("Steps to tick off", "خطوات تُعلَّم عند إنجازها"))} error={say("checklist")} hint={t("Press Enter to add the next one.", "اضغط Enter لإضافة الخطوة التالية.")}>
              {(id, note) => <ListInput id={id} describedBy={note} invalid={Boolean(errors.checklist)} limit={500} add={t("Add step", "أضف خطوة")}
                items={draft.checklist} text={draft.checkText} onChange={(checklist, checkText) => set({ checklist, checkText })} />}
            </Field>
          </Section>
        )}

        {shows(settings, "dependencies") && (
          <Section icon={<Link2 size={19} />} title={t("Depends on", "تعتمد على")}>
            <Group label={need("dependencies", t("Tasks that finish first", "مهام تنتهي أولًا"))} error={say("dependencies")}>
              <PickList many label={t("Tasks that finish first", "مهام تنتهي أولًا")} value={draft.dependsOn} onChange={(dependsOn) => set({ dependsOn })}
                search={t("Search tasks", "ابحث عن مهمة")} none={t("There are no other tasks in this house yet.", "لا توجد مهام أخرى في هذه الدار بعد.")}
                items={form.tasks.map((task) => ({ id: task.id, name: task.title, sub: task.done ? t("Finished", "انتهت") : undefined }))} />
            </Group>
            {(draft.dependsOn.length > 0 || rules["work.dependencies_block_start"]) && (
              <><Switch on={waits} onChange={(on) => rule("work.dependencies_block_start", on)} label={t("Work cannot start until they are finished", "لا يبدأ العمل قبل انتهائها")} />
                {layer("work.dependencies_block_start")}</>
            )}
          </Section>
        )}

        {refused.general && <p className="form-refused" role="alert">{refused.general}</p>}
        <div className="row form-end">
          <Button kind="solid" type="submit" aria-disabled={working}>
            {!working ? t("Create task", "أنشئ المهمة") : sending ? t(`Uploading file ${sending} of ${files.length}`, `جارٍ رفع الملف ${sending} من ${files.length}`) : t("Creating the task", "جارٍ إنشاء المهمة")}
          </Button>
          <Link to="/auction-houses/$houseId" params={{ houseId: house.id }} className="btn btn-quiet">{t("Back to the board", "العودة إلى اللوحة")}</Link>
        </div>
        <p className="sr" role="status">{working ? t("Creating the task", "جارٍ إنشاء المهمة") : ""}</p>
      </form>
      <aside className="publish-preview" aria-label={t("Preview", "معاينة")}>
        <h2>{t("On the board", "على اللوحة")}</h2>
        <div className="preview-card" inert><TaskCard card={previewCard(draft, form, t("Your task title", "عنوان المهمة"))} onOpen={() => undefined} /></div>
      </aside>
      {leaving.status === "blocked" && (
        <Ask title={t("Leave without creating the task?", "هل تغادر دون إنشاء المهمة؟")} body={t("What you typed is not saved anywhere.", "ما كتبته غير محفوظ في أي مكان.")}
          confirm={t("Leave and discard", "غادر وتجاهل ما كتبته")} cancel={t("Keep writing", "تابع الكتابة")} onConfirm={leaving.proceed} onCancel={leaving.reset} />
      )}
    </div>
  );
}

const fileSize = (bytes: number, t: (en: string, ar: string) => string) =>
  bytes < 1024 * 1024 ? t(`${Math.max(1, Math.round(bytes / 1024))} KB`, `${Math.max(1, Math.round(bytes / 1024))} ك.ب`)
    : t(`${(bytes / 1024 / 1024).toFixed(1)} MB`, `${(bytes / 1024 / 1024).toFixed(1)} م.ب`);

/** The card as the board will draw it, so the title and the deadline can be judged at their real size. */
function previewCard(draft: Draft, form: TaskForm, placeholder: string): Card {
  return {
    id: "preview", house_id: form.house.id, title: draft.title.trim() || placeholder, meaning: "held", column_id: "", position: 0,
    priority: shows(form.settings, "priority") ? draft.priority : null, labels: draft.labels, blocked: false,
    deadline: shows(form.settings, "deadline") ? draft.deadline || null : null, points: toNumber(draft.points),
    checklist: { done: 0, total: draft.checklist.length }, holder: form.members.find((member) => member.id === draft.personId) ?? null, can_move: false,
  };
}

function FormWaiting() {
  const { t } = useText();
  return (
    <div className="publish">
      <p className="sr" role="status">{t("Loading the form", "جارٍ تحميل النموذج")}</p>
      <div className="publish-form" aria-hidden="true">
        {[3, 4, 2].map((rows, i) => (
          <div key={i} className="form-card"><Skeleton style={{ width: 40, height: 40, borderRadius: 12, justifySelf: "center" }} />
            {Array.from({ length: rows }, (_, k) => <Skeleton key={k} style={{ height: 44 }} />)}</div>
        ))}
      </div>
      <div className="publish-preview" aria-hidden="true"><Skeleton style={{ width: 264, height: 190, borderRadius: 13, justifySelf: "center" }} /></div>
    </div>
  );
}
