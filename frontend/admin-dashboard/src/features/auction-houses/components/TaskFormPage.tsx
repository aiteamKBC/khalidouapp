import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { TaskCard } from "../employee/HouseBoard";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { BadgeCheck, CalendarDays, ChevronLeft, Coins, FileText, Gauge, Gavel, Link2, ListChecks, Paperclip, UserRound, Users, X } from "../kit/icons";
import { Button, Empty, Field, Skeleton, Switch } from "../kit/kit";
import { anyDeadline, auctionBody, checkNewAuction, deadlineSet, kindOf, negotiableOf } from "../model/auction-terms";
import { explain } from "../model/messages";
import {
  changeRule, checkNewTask, createBody, directAllowed, emptyDraft, fieldMode, metricsIn, pickFiles, refusedField, ruleValue, sameDraft, toNumber,
  type Draft, type ErrorField, type FormErrors, type RuleKey, type Rules,
} from "../model/task-form";
import { HouseError, type Card, type SettingValue, type TaskForm } from "../model/types";
import { useCreateTask, useTaskForm } from "../queries/tasks";
import { Ask } from "./Ask";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { Group, ListInput, PickList, focusFirstError } from "./form-parts";
import { KindPicker, OfferFields } from "./kind-fields";
import { LotPreview } from "./LotPreview";
import { AssignFields, DatesFields, DescriptionField, EstimateField, LabelsField, MetricsField, PriorityField, TitleField, shows } from "./task-fields";
import { AcceptanceField, AudienceField, LengthField, NegotiableField, RuleLayer, type RuleEditing } from "./terms-fields";

type Way = "publish" | "give";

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

const GIVE_ONLY: ErrorField[] = ["person", "points", "reason", "why"];
const AUCTION_ONLY: ErrorField[] = ["min", "max", "length", "audience", "units", "unit", "least", "most", "parts"];

function Editor({ form, onStale }: { form: TaskForm; onStale: () => void }) {
  const { t, l, dateTime } = useText();
  const { notify } = useAuction();
  const navigate = useNavigate();
  const { house, settings, members } = form;
  const create = useCreateTask(house.id);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [rules, setRules] = useState<Rules>({});
  const [files, setFiles] = useState<File[]>([]);
  const [left, setLeft] = useState({ big: [] as string[], empty: [] as string[], extra: [] as string[] });
  const [wanted, setWay] = useState<Way>("publish");
  const [attempt, setAttempt] = useState(0);
  /** What the server refused. Editing anything clears it, because the answer may no longer hold. */
  const [refused, setRefused] = useState<{ errors: FormErrors; general?: string }>({ errors: {} });
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const root = useRef<HTMLFormElement>(null);
  const done = useRef(false);
  const busy = useRef(false);

  // A house that never gives tasks directly has only one way.
  const way: Way = directAllowed(settings) ? wanted : "publish";
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const check = { settings, members, rules, fileCount: files.length, reasonNeeded };
  const problems = () => (way === "publish" ? checkNewAuction : checkNewTask)(draft, check);
  const errors: FormErrors = { ...(attempt ? problems() : {}), ...refused.errors };
  const dirty = files.length > 0 || Object.keys(rules).length > 0 || !sameDraft(draft, emptyDraft());
  const leaving = useBlocker({ shouldBlockFn: () => dirty && !done.current, enableBeforeUnload: () => dirty && !done.current, withResolver: true });
  useEffect(() => { if (attempt) focusFirstError(root.current); }, [attempt]);

  const touched = () => setRefused({ errors: {} });
  const set = (change: Partial<Draft>) => { touched(); setDraft((now) => ({ ...now, ...change })); };
  const rule = (key: RuleKey, value: SettingValue) => { touched(); setRules((now) => changeRule(settings, now, key, value)); };
  const editing: RuleEditing = {
    rules, setRule: rule,
    setScope: (key, scope) => setRules((now) => (now[key] ? { ...now, [key]: { ...now[key], scope } } : now)),
  };
  const layer = (key: RuleKey) => <RuleLayer of={key} settings={settings} {...editing} />;
  const addFiles = (picked: File[]) => {
    touched();
    const { files: kept, ...dropped } = pickFiles(files, picked);
    setLeft(dropped);
    setFiles(kept);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    setRefused({ errors: {} });
    if (Object.keys(problems()).length) return setAttempt((n) => n + 1);
    busy.current = true;
    try {
      const body = way === "publish" ? auctionBody(draft, settings, rules) : createBody(draft, settings, rules);
      const task = await create.mutateAsync({ body, files: shows(settings, "attachments") ? files : [] });
      done.current = true;
      if (way === "publish") {
        const until = task.auction && dateTime(task.auction.closes_at);
        notify({ title: t("Published", "نُشرت المهمة"), body: until ? t(`“${task.title}” is open for bids until ${until}.`, `«${task.title}» مفتوحة للعروض حتى ${until}.`) : task.title, house });
      } else {
        const holder = members.find((member) => member.id === draft.personId)?.name ?? "";
        notify({ title: t("Task given", "أُسندت المهمة"), body: t(`${holder} now holds “${task.title}”.`, `أُسندت «${task.title}» إلى ${holder}.`), house });
      }
      await navigate({ to: "/auction-houses/$houseId", params: { houseId: house.id }, search: {} });
    } catch (error) {
      const said = explain(error);
      const code = error instanceof HouseError ? error.code : "";
      const about = error instanceof HouseError ? refusedField(code, error.details) : null;
      // A refusal about something this way does not ask is said above the button instead of nowhere.
      const hidden = about && (way === "give" ? AUCTION_ONLY.includes(about) || about.startsWith("part.") : GIVE_ONLY.includes(about));
      const field = hidden ? null : about;
      if (code === "LIMIT_REASON_REQUIRED") setReasonFor(draft.personId);
      const unsure = code === "NETWORK_TIMEOUT" || code === "NETWORK_ERROR";
      setRefused({
        errors: field ? { [field]: said } : {},
        general: field ? undefined : unsure
          ? t("No answer came back, so the task may already exist. Look at the board before you create it again. Everything you typed is still here.", "لم يصل رد من الخادم، وقد تكون المهمة أُنشئت بالفعل. راجع اللوحة قبل إنشائها مرة أخرى. كل ما كتبته محفوظ هنا.")
          : l(said),
      });
      // The rules or the people changed while this form was open.
      if (field || code.startsWith("FIELD_") || code === "DIRECT_ASSIGNMENT_OFF" || code === "KIND_OFF") onStale();
      setAttempt((n) => n + 1);
    } finally {
      busy.current = false;
    }
  };

  if (house.status === "archived" && !dirty)
    return <Empty art="keys" title={t("This house is archived", "هذه الدار مؤرشفة")}>{t("It takes no new tasks. An admin can open it again in settings.", "لا تستقبل مهام جديدة. يمكن لأحد المسؤولين إعادة فتحها من الإعدادات.")}</Empty>;

  const shared = { draft, set, errors, settings, rules };
  const kind = kindOf(draft, settings);
  const say = (field: keyof FormErrors) => (errors[field] ? l(errors[field]) : undefined);
  const need = (field: Parameters<typeof fieldMode>[1], name: string) => (fieldMode(settings, field) === "required" ? t(`${name} (required)`, `${name} (إلزامي)`) : name);
  const metrics = metricsIn(settings, rules);
  const waits = ruleValue(settings, rules, "work.dependencies_block_start") === true;
  const working = create.isPending;
  const doing = files.length ? t("Sending the task and its files", "جارٍ إرسال المهمة وملفاتها") : way === "publish" ? t("Publishing", "جارٍ النشر") : t("Giving the task", "جارٍ إسناد المهمة");
  return (
    <div className="publish">
      <form ref={root} className="publish-form" noValidate onSubmit={(event) => void submit(event)} aria-busy={working}>
        {directAllowed(settings) && (
          <Ways value={way} onChange={(next) => { touched(); setWay(next); }} />
        )}
        {way === "publish" && <KindPicker {...shared} />}
        <Section icon={<FileText size={19} />} title={t("The task", "المهمة")}>
          <TitleField {...shared} />
          <DescriptionField {...shared} />
          {shows(settings, "attachments") && (
            <Group label={need("attachments", t("Photos and files", "الصور والملفات"))} error={say("attachments")}
              hint={t("Up to 20 files, 20 MB each.", "حتى 20 ملفًا، 20 ميجابايت لكل ملف.")}>
              <div className="files">
                <label className="btn btn-plain file"><Paperclip size={16} />{t("Add photos or files", "أضف صورًا أو ملفات")}
                  <input type="file" multiple onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>
                {files.length > 0 && <ul>{files.map((file, i) => (
                  <li key={`${file.name}-${i}`}><Paperclip size={14} /><bdi>{file.name}</bdi><small>{fileSize(file.size, t)}</small>
                    <button type="button" className="icon" aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)} onClick={() => setFiles((now) => now.filter((_, k) => k !== i))}><X size={16} /></button></li>
                ))}</ul>}
              </div>
              {left.big.length > 0 && <p className="field-error" role="alert">{t(`Not added, larger than 20 MB: ${left.big.join(", ")}`, `لم تُضف لأنها أكبر من 20 ميجابايت: ${left.big.join("، ")}`)}</p>}
              {left.empty.length > 0 && <p className="field-error" role="alert">{t(`Not added, empty files: ${left.empty.join(", ")}`, `لم تُضف لأنها ملفات فارغة: ${left.empty.join("، ")}`)}</p>}
              {left.extra.length > 0 && <p className="field-error" role="alert">{t(`Not added, a task takes 20 files: ${left.extra.join(", ")}`, `لم تُضف لأن الحد 20 ملفًا للمهمة: ${left.extra.join("، ")}`)}</p>}
            </Group>
          )}
          <LabelsField {...shared} />
          <PriorityField {...shared} />
        </Section>

        {way === "give" ? (
          <Section icon={<UserRound size={19} />} title={t("Who does it, and for how many points", "من ينفّذها ومقابل كم نقطة")}>
            <AssignFields {...shared} members={members} reasonNeeded={reasonNeeded} />
          </Section>
        ) : (
          <>
            <Section icon={<Coins size={19} />} title={kind === "bulk" ? t("Quantity and points", "الكمية والنقاط") : kind === "split" ? t("Parts and points", "الأجزاء والنقاط") : t("Points", "النقاط")}><OfferFields key={kind} {...shared} /></Section>
            <Section icon={<Gavel size={19} />} title={t("Auction", "المزاد")}>
              <LengthField {...shared} {...editing} deadline={deadlineSet(draft, settings) ? draft.deadline : null} />
              <AudienceField {...shared} {...editing} house={house} members={members} />
            </Section>
          </>
        )}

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
            {way === "publish" && shows(settings, "deadline") && (anyDeadline(draft, settings, deadlineSet(draft, settings))
              ? <div className="field"><NegotiableField settings={settings} {...editing} /></div>
              : <p className="hint">{t("Set a deadline to let bidders propose another date.", "حدد موعد التسليم ليتمكن المتقدمون من اقتراح موعد آخر.")}</p>)}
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

        <Section icon={<BadgeCheck size={19} />} title={t("Who accepts the work", "من يقبل العمل")}>
          <AcceptanceField settings={settings} {...editing} />
        </Section>

        {refused.general && <p className="form-refused" role="alert">{refused.general}</p>}
        <div className="row form-end">
          <Button kind="solid" type="submit" aria-disabled={working}>
            {!working ? (way === "publish" ? t("Publish", "انشر المزاد") : t("Give the task", "أسند المهمة")) : doing}
          </Button>
          <Link to="/auction-houses/$houseId" params={{ houseId: house.id }} className="btn btn-quiet">{t("Back to the board", "العودة إلى اللوحة")}</Link>
        </div>
        <p className="sr" role="status">{working ? doing : ""}</p>
      </form>
      <aside className="publish-preview" aria-label={t("Preview", "معاينة")}>
        <h2>{way === "publish" ? t("What bidders will see", "ما سيراه المتقدمون") : t("On the board", "على اللوحة")}</h2>
        {way === "publish"
          ? <LotPreview house={house} draft={draft} settings={settings} rules={rules} deadline={deadlineSet(draft, settings) ? draft.deadline : null} negotiable={negotiableOf(settings, rules)} />
          : <div className="preview-card" inert><TaskCard card={previewCard(draft, form, t("Your task title", "عنوان المهمة"))} onOpen={() => undefined} /></div>}
      </aside>
      {leaving.status === "blocked" && (
        <Ask title={t("Leave without creating the task?", "هل تغادر دون إنشاء المهمة؟")} body={t("What you typed is not saved anywhere.", "ما كتبته غير محفوظ في أي مكان.")}
          confirm={t("Leave and discard", "غادر وتجاهل ما كتبته")} cancel={t("Keep writing", "تابع الكتابة")} onConfirm={leaving.proceed} onCancel={leaving.reset} />
      )}
    </div>
  );
}

/** The first question of the form, because the rest of it depends on the answer. */
function Ways({ value, onChange }: { value: Way; onChange: (way: Way) => void }) {
  const { t } = useText();
  const ways: { id: Way; icon: ReactNode; name: string; about: string }[] = [
    { id: "publish", icon: <Users size={22} />, name: t("Publish for bids", "انشرها للعروض"), about: t("People send sealed bids and you choose the winner.", "تصلك عروض مغلقة وتختار الفائز.") },
    { id: "give", icon: <UserRound size={22} />, name: t("Give to a person", "أسندها لشخص"), about: t("One person gets it now, for points you set.", "تُسند فورًا إلى شخص واحد مقابل نقاط تحددها.") },
  ];
  return (
    <fieldset className="ways"><legend className="sr">{t("How is this task handed out?", "كيف تُسند هذه المهمة؟")}</legend>
      {ways.map((way) => (
        <label key={way.id} className="way"><input type="radio" name="way" checked={value === way.id} onChange={() => onChange(way.id)} />
          <span className="section-icon">{way.icon}</span><span><strong>{way.name}</strong><small>{way.about}</small></span></label>
      ))}
    </fieldset>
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
    checklist: { done: 0, total: draft.checklist.length }, mine: null, helpers: 0, open_tickets: 0, holder: form.members.find((member) => member.id === draft.personId) ?? null, can_move: false, auction: null, lot: null,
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
