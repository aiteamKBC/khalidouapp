import { BatchReview } from "./BatchReview";
import { VoiceDraft } from "./VoiceDraft";
import { previewTeam } from "../model/plan";
import { Modes, SplitEditor } from "../kit/Execution";
import { complete, validWeight, suggested, type Crew, type Execution } from "../model/plan";
import { usesPoints } from "../model/auction-terms";
import { useRecovery } from "../queries/recovery";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { TaskCard } from "../employee/HouseBoard";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  BadgeCheck,
  CalendarDays,
  ChevronLeft,
  Coins,
  FileText,
  Gauge,
  Gavel,
  Link2,
  ListChecks,
  Paperclip,
  Repeat2,
  UserRound,
  Users,
  X,
} from "../kit/icons";
import { Button, Empty, Field, Skeleton, Switch } from "../kit/kit";
import {
  anyDeadline,
  auctionBody,
  checkNewAuction,
  deadlineSet,
  kindOf,
  negotiableOf,
} from "../model/auction-terms";
import { aboutRoutine, explain } from "../model/messages";
import {
  dayOf,
  differences,
  keptNow,
  putBack,
  startFrom,
  versionBody,
  type KeptFile,
  type Start,
} from "../model/next-version";
import { nameProblem, routineName } from "../model/routines";
import {
  changeRule,
  checkNewTask,
  createBody,
  directAllowed,
  emptyDraft,
  fieldMode,
  metricsIn,
  pickFiles,
  refusedField,
  ruleValue,
  sameDraft,
  toNumber,
  type Draft,
  type ErrorField,
  type FormErrors,
  type RuleKey,
  type Rules,
} from "../model/task-form";
import {
  HouseError,
  type Card,
  type Name,
  type RoutineNext,
  type SettingValue,
  type TaskForm,
} from "../model/types";
import { useRoutine, useRoutineNext } from "../queries/routines";
import { useCreateTask, useTaskForm } from "../queries/tasks";
import { Ask } from "./Ask";
import { LanguageButton, PageFailed, useAuction } from "./AuctionLayout";
import { Group, ListInput, PickList, focusFirstError } from "./form-parts";
import { KindPicker, OfferFields } from "./kind-fields";
import { LotPreview } from "./LotPreview";
import { Copied, LastTimes, RoutineName, waitsFor } from "./routine-parts";
import {
  AssignFields,
  DatesFields,
  DescriptionField,
  EstimateField,
  LabelsField,
  MetricsField,
  PriorityField,
  TitleField,
  shows,
} from "./task-fields";
import {
  AcceptanceField,
  AudienceField,
  LengthField,
  NegotiableField,
  RuleLayer,
  type RuleEditing,
} from "./terms-fields";

type Way = "publish" | "give";

export function TaskFormPage({ houseId }: { houseId: string }) {
  const { t, l } = useText();
  const form = useTaskForm(houseId);
  const house = form.data?.house;
  return (
    <div className="page" aria-busy={form.isPending}>
      <Bar
        house={house}
        title={t("New task", "مهمة جديدة")}
        fact={house && <bdi>{l(house.name)}</bdi>}
        back={
          <Link to="/auction-houses/$houseId" params={{ houseId }} className="btn btn-quiet back">
            <ChevronLeft size={18} />
            <span>{t("Board", "اللوحة")}</span>
          </Link>
        }
      >
        <LanguageButton />
      </Bar>
      {form.data ? (
        <Editor key={houseId} form={form.data} onStale={() => void form.refetch()} />
      ) : form.isPending ? (
        <FormWaiting />
      ) : (
        <PageFailed error={form.error} onRetry={() => void form.refetch()} />
      )}
    </div>
  );
}

/** The same form for the next version of a routine task, filled in from the last one. */
export function NextVersionPage({ routineId }: { routineId: string }) {
  const { t, l } = useText();
  const routine = useRoutine(routineId);
  const next = useRoutineNext(routineId);
  const house = routine.data?.house;
  const form = useTaskForm(house?.id ?? "", undefined, Boolean(house));
  const back = { to: "/auction-houses/routines/$routineId", params: { routineId } } as const;
  const failed = routine.data ? (next.data ? form : next) : routine;
  const stopped = next.error instanceof HouseError && next.error.code === "ROUTINE_STOPPED";
  // What an earlier visit read may be a version behind, and the form starts from it only once.
  const ready = next.isFetchedAfterMount || next.isError;
  return (
    <div className="page page-routine" aria-busy={failed.isPending}>
      <Bar
        house={house}
        title={
          next.data
            ? t(
                `Publish version ${next.data.routine.number}`,
                `انشر النسخة ${next.data.routine.number}`,
              )
            : t("Publish the next version", "انشر النسخة التالية")
        }
        fact={
          routine.data && (
            <>
              <bdi>{l(routine.data.name)}</bdi>
              {t(", ", "، ")}
              <bdi>{l(routine.data.house.name)}</bdi>
            </>
          )
        }
        back={
          <Link {...back} className="btn btn-quiet back">
            <ChevronLeft size={18} />
            <span>{t("All versions", "كل النسخ")}</span>
          </Link>
        }
      >
        <LanguageButton />
      </Bar>
      {form.data && next.data && ready ? (
        <Editor
          form={form.data}
          next={next.data}
          onStale={() => {
            void form.refetch();
            void next.refetch();
          }}
        />
      ) : stopped ? (
        <Empty
          art="banners"
          title={t("This task no longer repeats", "توقف تكرار هذه المهمة")}
          action={
            <Link {...back} className="btn btn-solid">
              {t("See all versions", "اعرض كل النسخ")}
            </Link>
          }
        >
          {t(
            "Start it again on the page of its versions, then publish the next one.",
            "استأنف التكرار من صفحة النسخ، ثم انشر النسخة التالية.",
          )}
        </Empty>
      ) : failed.isError ? (
        <PageFailed error={aboutRoutine(failed.error)} onRetry={() => void failed.refetch()} />
      ) : (
        <FormWaiting />
      )}
    </div>
  );
}

const Section = ({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) => (
  <section className="form-card">
    <h2 className="section-title">
      <span className="section-icon">{icon}</span>
      {title}
    </h2>
    {children}
  </section>
);

const GIVE_ONLY: ErrorField[] = ["person", "points", "reason", "why"];
const AUCTION_ONLY: ErrorField[] = [
  "min",
  "max",
  "length",
  "audience",
  "units",
  "unit",
  "least",
  "most",
  "parts",
];

const NEW: Start = { draft: emptyDraft(), rules: {}, files: [], carried: {} };
/** What a routine refuses as a whole. The form then reads again what the next version starts from. */
const ROUTINE_CODES = [
  "ROUTINE_STOPPED",
  "VERSION_EXISTS",
  "VERSION_UNFINISHED",
  "UNKNOWN_FILE",
  "KIND_OFF",
];

/** `next`: this is another version of a routine task, so the form starts from the last one. */
function Editor({
  form,
  next,
  onStale,
}: {
  form: TaskForm;
  next?: RoutineNext;
  onStale: () => void;
}) {
  const { t, l, dateTime } = useText();
  const { notify } = useAuction();
  const navigate = useNavigate();
  const { house, settings, members } = form;
  const create = useCreateTask(house.id);
  const [start] = useState<Start>(() =>
    next ? startFrom(next, settings, dayOf(new Date())) : NEW,
  );
  const [draft, setDraft] = useState<Draft>(start.draft);
  const [rules, setRules] = useState<Rules>(start.rules);
  const [files, setFiles] = useState<File[]>([]);
  const [copied, setCopied] = useState<KeptFile[]>(start.files);
  const [routine, setRoutine] = useState<{ on: boolean; name: Name }>({
    on: false,
    name: { en: "", ar: "" },
  });
  const [left, setLeft] = useState({
    big: [] as string[],
    empty: [] as string[],
    extra: [] as string[],
  });
  const [reviewed, review] = useState<boolean | null>(null);
  const [batch, setBatch] = useState<import("../model/plan").BatchSuggestion | null>(null);
  const [weight, setWeight] = useState("");
  const [creationToken, token] = useState(() => crypto.randomUUID());
  const [clock, time] = useState("");
  const [cadence, frequency] = useState<"" | "daily" | "weekly" | "monthly">("");
  const [until, ending] = useState("");
  const [proof, requirement] = useState<"" | "file" | "checklist" | "link">("");
  const [directTeam, setDirectTeam] = useState<boolean | "either">("either");
  const [auctionMode, setAuctionMode] = useState<Execution>("either");
  const [crew, setCrew] = useState<Crew>();
  const [wanted, setWay] = useState<Way>("publish");
  const [attempt, setAttempt] = useState(0);
  /** What the server refused. Editing anything clears it, because the answer may no longer hold. */
  const [refused, setRefused] = useState<{ errors: FormErrors; general?: string }>({ errors: {} });
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const root = useRef<HTMLFormElement>(null);
  const done = useRef(false);
  const busy = useRef(false);

  const recovery = useRecovery(
    house.id,
    {
      draft,
      routine,
      weight,
      creationToken,
      directTeam,
      auctionMode,
      crew,
      wanted,
      clock,
      cadence,
      until,
      proof,
      reviewed,
    },
    !sameDraft(draft, start.draft) || !!weight || !!proof || routine.on || !!crew,
    !next,
  );
  function restore() {
    const local = recovery.saved;
    if (!local) return;
    setDraft(local.draft);
    setRoutine(local.routine);
    setWeight(local.weight);
    token(local.creationToken);
    setDirectTeam(local.directTeam);
    setAuctionMode(local.auctionMode);
    setCrew(local.crew);
    setWay(local.wanted);
    time(local.clock);
    frequency(local.cadence);
    ending(local.until);
    requirement(local.proof);
    review(false);
    recovery.accept();
  }
  // A house that never gives tasks directly has only one way.
  const way: Way = directAllowed(settings) ? wanted : "publish";
  const planned = way === "give" || kindOf(draft, settings) === "single";
  const allowTeam = settings["helpers.allowed"] !== false;
  const execution: Execution = !allowTeam
    ? "solo"
    : way === "publish"
      ? auctionMode
      : directTeam === "either"
        ? "either"
        : directTeam
          ? "team"
          : "solo";
  const minKept = Math.max(1, Number(settings["helpers.keep_percent"] ?? 10));
  const maxHelpers = Math.min(20, Number(settings["helpers.max_people"] ?? 20));
  const grouped = way === "give" && execution === "team";
  const weightError =
    planned &&
    ((weight !== "" && !validWeight(toNumber(weight))) ||
      (way === "give"
        ? !validWeight(toNumber(draft.points))
        : (usesPoints(settings, "minimum") && !validWeight(toNumber(draft.min))) ||
          (usesPoints(settings, "maximum") && !validWeight(toNumber(draft.max)))));
  const crewError =
    grouped &&
    (!complete(crew, draft.personId, minKept, maxHelpers) ||
      crew?.members.some((row) => !members.some((m) => m.id === row.employee_id && !m.is_you)));
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const kept: KeptFile[] = shows(settings, "attachments") ? keptNow(copied, next?.files ?? []) : [];
  const repeats = !next && settings["routine.allowed"] !== false && routine.on;
  const check = { settings, members, rules, fileCount: files.length + kept.length, reasonNeeded };
  const problems = (): FormErrors => {
    const found = (way === "publish" ? checkNewAuction : checkNewTask)(draft, check);
    const name = repeats ? nameProblem(routine.name, draft.title) : null;
    // Without a title there is nothing for the name to follow, and the title already says so.
    return name && !found.title ? { ...found, routine: name } : found;
  };
  const errors: FormErrors = { ...(attempt ? problems() : {}), ...refused.errors };
  const dirty =
    Boolean(batch || weight) ||
    directTeam !== "either" ||
    auctionMode !== "either" ||
    Boolean(crew) ||
    files.length > 0 ||
    copied.length !== start.files.length ||
    routine.on ||
    JSON.stringify(rules) !== JSON.stringify(start.rules) ||
    !sameDraft(draft, start.draft);
  const leaving = useBlocker({
    shouldBlockFn: () => dirty && !done.current,
    enableBeforeUnload: () => dirty && !done.current,
    withResolver: true,
  });
  useEffect(() => {
    if (attempt) focusFirstError(root.current);
  }, [attempt]);

  const touched = () => setRefused({ errors: {} });
  const set = (change: Partial<Draft>) => {
    touched();
    setDraft((now) => ({ ...now, ...change }));
  };
  const rule = (key: RuleKey, value: SettingValue) => {
    touched();
    setRules((now) => changeRule(settings, now, key, value));
  };
  const editing: RuleEditing = {
    rules,
    setRule: rule,
    setScope: (key, scope) =>
      setRules((now) => (now[key] ? { ...now, [key]: { ...now[key], scope } } : now)),
  };
  const layer = (key: RuleKey) => <RuleLayer of={key} settings={settings} {...editing} />;
  const addFiles = (picked: File[]) => {
    touched();
    const { files: fit, ...dropped } = pickFiles(files, picked, kept.length);
    setLeft(dropped);
    setFiles(fit);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current || batch) return;
    if (reviewed === false) {
      root.current?.querySelector<HTMLInputElement>("[data-review-draft]")?.focus();
      return;
    }
    setRefused({ errors: {} });
    if (Object.keys(problems()).length) return setAttempt((n) => n + 1);
    if (weightError || crewError) {
      setAttempt((n) => n + 1);
      requestAnimationFrame(() =>
        root.current?.querySelector<HTMLElement>(".execution-plan")?.focus(),
      );
      return;
    }
    const waits = next && waitsFor(next);
    if (waits) {
      setRefused({
        errors: {},
        general: t(
          `Version ${waits.number} has to be accepted before you can publish this one.`,
          `يجب قبول النسخة ${waits.number} قبل نشر هذه النسخة.`,
        ),
      });
      return onStale();
    }
    busy.current = true;
    try {
      const plain =
        way === "publish"
          ? auctionBody(draft, settings, rules)
          : createBody(draft, settings, rules);
      const body = next
        ? versionBody(plain, next, kept, start.carried)
        : repeats
          ? { ...plain, new_routine: routineName(routine.name, draft.title) }
          : plain;
      const task = await create.mutateAsync({
        body: {
          ...body,
          creation_token: creationToken,
          ...(clock && body.deadline ? { deadline_time: clock } : {}),
          ...(proof ? { deliverable: proof } : {}),
          ...(repeats && cadence ? { repeat: { frequency: cadence, until } } : {}),
          ...(planned && size !== null && validWeight(size) ? { estimated_points: size } : {}),
          ...(planned ? { execution_mode: execution, ...(grouped ? { crew } : {}) } : {}),
        },
        files: shows(settings, "attachments") ? files : [],
      });
      recovery.finish();
      done.current = true;
      if (way === "publish") {
        const until = task.auction && dateTime(task.auction.closes_at);
        notify({
          title: next
            ? t(`Version ${next.routine.number} published`, `نُشرت النسخة ${next.routine.number}`)
            : t("Published", "نُشرت المهمة"),
          body: until
            ? t(
                `“${task.title}” is open for bids until ${until}.`,
                `«${task.title}» مفتوحة للعروض حتى ${until}.`,
              )
            : task.title,
          house,
        });
      } else {
        const holder = members.find((member) => member.id === draft.personId)?.name ?? "";
        notify({
          title: t("Task given", "أُسندت المهمة"),
          body: t(`${holder} now holds “${task.title}”.`, `أُسندت «${task.title}» إلى ${holder}.`),
          house,
        });
      }
      if (next)
        await navigate({
          to: "/auction-houses/routines/$routineId",
          params: { routineId: next.routine.id },
        });
      else
        await navigate({
          to: "/auction-houses/$houseId",
          params: { houseId: house.id },
          search: {},
        });
    } catch (caught) {
      // One task is always offered, so for that kind the house can only have turned routines off.
      const error =
        (next || repeats) && kindOf(draft, settings) === "single" ? aboutRoutine(caught) : caught;
      const said = explain(error);
      const code = error instanceof HouseError ? error.code : "";
      const about = error instanceof HouseError ? refusedField(code, error.details) : null;
      // A refusal about something this way does not ask is said above the button instead of nowhere.
      const hidden =
        about &&
        (way === "give"
          ? AUCTION_ONLY.includes(about) || about.startsWith("part.")
          : GIVE_ONLY.includes(about));
      const field = hidden ? null : about;
      if (code === "LIMIT_REASON_REQUIRED") setReasonFor(draft.personId);
      const unsure = code === "NETWORK_TIMEOUT" || code === "NETWORK_ERROR";
      setRefused({
        errors: field ? { [field]: said } : {},
        general: field
          ? undefined
          : unsure
            ? t(
                "No answer came back, so the task may already exist. Look at the board before you create it again. Everything you typed is still here.",
                "لم يصل رد من الخادم، وقد تكون المهمة أُنشئت بالفعل. راجع اللوحة قبل إنشائها مرة أخرى. كل ما كتبته محفوظ هنا.",
              )
            : l(said),
      });
      // The rules or the people changed while this form was open.
      if (
        field ||
        code.startsWith("FIELD_") ||
        code === "DIRECT_ASSIGNMENT_OFF" ||
        code === "ROUTINES_OFF" ||
        ROUTINE_CODES.includes(code)
      )
        onStale();
      setAttempt((n) => n + 1);
    } finally {
      busy.current = false;
    }
  };

  if (house.status === "archived" && !dirty)
    return (
      <Empty art="keys" title={t("This house is archived", "هذه الدار مؤرشفة")}>
        {t(
          "It takes no new tasks. An admin can open it again in settings.",
          "لا تستقبل مهام جديدة. يمكن لأحد المسؤولين إعادة فتحها من الإعدادات.",
        )}
      </Empty>
    );

  const shared = { draft, set, errors, settings, rules };
  const kind = kindOf(draft, settings);
  const say = (field: keyof FormErrors) => (errors[field] ? l(errors[field]) : undefined);
  const need = (field: Parameters<typeof fieldMode>[1], name: string) =>
    fieldMode(settings, field) === "required" ? t(`${name} (required)`, `${name} (إلزامي)`) : name;
  const metrics = metricsIn(settings, rules);
  const estimate = suggested(
    Object.fromEntries(
      metrics
        .filter(
          (m) =>
            m.active &&
            !/urgency|priority|استعجال|إلحاح/i.test(m.name.en + " " + m.name.ar) &&
            draft.scores[m.id] !== undefined,
        )
        .map((m) => [m.id, draft.scores[m.id]!]),
    ),
    draft.checklist.length,
  );
  const size = weight
    ? toNumber(weight)
    : (estimate ??
      (way === "give"
        ? toNumber(draft.points)
        : usesPoints(settings, "maximum")
          ? toNumber(draft.max)
          : null));
  const waits = ruleValue(settings, rules, "work.dependencies_block_start") === true;
  const working = create.isPending;
  const doing = files.length
    ? t("Sending the task and its files", "جارٍ إرسال المهمة وملفاتها")
    : way === "publish"
      ? t("Publishing", "جارٍ النشر")
      : t("Giving the task", "جارٍ إسناد المهمة");
  return (
    <div className="publish">
      <div className="publish-form">
        {recovery.saved ? (
          <div className="execution-plan">
            <strong>
              {t("Continue your draft?", "تكمل المسودة؟")} {recovery.saved.draft.title}
            </strong>
            <small>
              {t(
                "Review recipients, rules and files before sending. Reattach files manually.",
                "راجع الأشخاص والإعدادات وأرفق الملفات من جديد قبل النشر.",
              )}
            </small>
            <div className="row">
              <button type="button" className="btn btn-solid" onClick={restore}>
                {t("Restore", "استعادة")}
              </button>
              <button type="button" className="btn btn-quiet" onClick={recovery.discard}>
                {t("Discard draft", "حذف المسودة")}
              </button>
            </div>
          </div>
        ) : recovery.failed ? (
          <small role="alert">
            {t(
              "Local draft unavailable. Keep this tab open.",
              "تعذر حفظ المسودة. اترك الصفحة مفتوحة.",
            )}
          </small>
        ) : (
          recovery.stored && (
            <small role="status">
              {t(
                "Draft saved on this browser for 24h · files excluded",
                "تم حفظ المسودة على المتصفح لمدة ٢٤ ساعة بدون الملفات",
              )}
            </small>
          )
        )}
        <div hidden={Boolean(batch)}>
          {" "}
          {!next && (
            <VoiceDraft
              key={house.id}
              batch={setBatch}
              house={house.id}
              apply={(answer) => {
                setWeight(String(answer.points));
                const direct = answer.method === "direct" && directAllowed(settings);
                const people = previewTeam(
                  answer,
                  members.filter((m) => !m.is_you),
                );
                review(false);
                setWay(direct ? "give" : answer.method === "auction" ? "publish" : way);
                setDirectTeam(
                  direct && (answer.execution === "team" || answer.participants.length > 0)
                    ? true
                    : answer.execution === "solo"
                      ? false
                      : "either",
                );
                setAuctionMode(answer.execution === "unspecified" ? "either" : answer.execution);
                setCrew(direct ? people.crew : undefined);
                set({
                  title: answer.title,
                  description: answer.description,
                  checklist: answer.checklist,
                  checkText: "",
                  kind: "single",
                  points: String(answer.points),
                  personId: direct ? people.lead : null,
                  min: "1",
                  max: String(answer.points),
                  deadline: answer.deadline ?? "",
                });
              }}
            />
          )}
        </div>
        {batch && (
          <BatchReview
            batch={batch}
            form={form}
            cancel={() => setBatch(null)}
            finish={(n) => {
              done.current = true;
              notify({ title: t("Tasks published", "تم نشر المهام"), body: String(n), house });
              void navigate({ to: "/auction-houses/$houseId", params: { houseId: house.id } });
            }}
          />
        )}
        <div hidden={Boolean(batch)}>
          <form
            ref={root}
            className="publish-form"
            noValidate
            onSubmit={(event) => void submit(event)}
            aria-busy={working}
          >
            {next && (
              <Copied
                next={next}
                edited={differences(
                  start,
                  { draft, rules, kept, added: files.length },
                  settings,
                  way === "publish",
                )}
                onUndo={(undo) => {
                  touched();
                  const back = putBack({ draft, rules }, start, undo);
                  setDraft(back.draft);
                  setRules(back.rules);
                  if (undo.files) {
                    setCopied(start.files);
                    setFiles([]);
                  }
                }}
              />
            )}
            {directAllowed(settings) && (
              <Ways
                value={way}
                onChange={(next) => {
                  touched();
                  setWay(next);
                }}
              />
            )}
            {way === "publish" && <KindPicker {...shared} />}
            <Section icon={<FileText size={19} />} title={t("The task", "المهمة")}>
              <TitleField {...shared} />
              <DescriptionField {...shared} />
              {shows(settings, "attachments") && (
                <Group
                  label={need("attachments", t("Photos and files", "الصور والملفات"))}
                  error={say("attachments")}
                  hint={t("Up to 20 files, 20 MB each.", "حتى 20 ملفًا، 20 ميجابايت لكل ملف.")}
                >
                  <div className="files">
                    <label className="btn btn-plain file">
                      <Paperclip size={16} />
                      {t("Add photos or files", "أضف صورًا أو ملفات")}
                      <input
                        type="file"
                        multiple
                        onChange={(e) => {
                          addFiles([...(e.target.files ?? [])]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {files.length + kept.length > 0 && (
                      <ul>
                        {kept.map((file) => (
                          <li key={file.id}>
                            <Paperclip size={14} />
                            <bdi>{file.file_name}</bdi>
                            <small>
                              {fileSize(file.size_bytes, t)}
                              {t(", from the last version", "، من النسخة السابقة")}
                            </small>
                            <button
                              type="button"
                              className="icon"
                              aria-label={t(`Remove ${file.file_name}`, `إزالة ${file.file_name}`)}
                              onClick={() => {
                                touched();
                                setCopied(kept.filter((one) => one.id !== file.id));
                              }}
                            >
                              <X size={16} />
                            </button>
                          </li>
                        ))}
                        {files.map((file, i) => (
                          <li key={`${file.name}-${i}`}>
                            <Paperclip size={14} />
                            <bdi>{file.name}</bdi>
                            <small>{fileSize(file.size, t)}</small>
                            <button
                              type="button"
                              className="icon"
                              aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)}
                              onClick={() => setFiles((now) => now.filter((_, k) => k !== i))}
                            >
                              <X size={16} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {left.big.length > 0 && (
                    <p className="field-error" role="alert">
                      {t(
                        `Not added, larger than 20 MB: ${left.big.join(", ")}`,
                        `لم تُضف لأنها أكبر من 20 ميجابايت: ${left.big.join("، ")}`,
                      )}
                    </p>
                  )}
                  {left.empty.length > 0 && (
                    <p className="field-error" role="alert">
                      {t(
                        `Not added, empty files: ${left.empty.join(", ")}`,
                        `لم تُضف لأنها ملفات فارغة: ${left.empty.join("، ")}`,
                      )}
                    </p>
                  )}
                  {left.extra.length > 0 && (
                    <p className="field-error" role="alert">
                      {t(
                        `Not added, a task takes 20 files: ${left.extra.join(", ")}`,
                        `لم تُضف لأن الحد 20 ملفًا للمهمة: ${left.extra.join("، ")}`,
                      )}
                    </p>
                  )}
                </Group>
              )}
              <LabelsField {...shared} />
              <PriorityField {...shared} />
            </Section>

            {way === "give" ? (
              <Section
                icon={<UserRound size={19} />}
                title={t("Who does it, and for how many points", "من ينفّذها ومقابل كم نقطة")}
              >
                <AssignFields {...shared} members={members} reasonNeeded={reasonNeeded} />
              </Section>
            ) : (
              <>
                <Section
                  icon={<Coins size={19} />}
                  title={
                    kind === "bulk"
                      ? t("Quantity and points", "الكمية والنقاط")
                      : kind === "split"
                        ? t("Parts and points", "الأجزاء والنقاط")
                        : t("Points", "النقاط")
                  }
                >
                  <OfferFields key={kind} {...shared} />
                  {next && <LastTimes next={next} />}
                </Section>
                <Section icon={<Gavel size={19} />} title={t("Auction", "المزاد")}>
                  <LengthField
                    {...shared}
                    {...editing}
                    deadline={deadlineSet(draft, settings) ? draft.deadline : null}
                  />
                  <AudienceField {...shared} {...editing} house={house} members={members} />
                </Section>
              </>
            )}

            {planned && (
              <section
                className="execution-plan"
                tabIndex={-1}
                aria-label={t("Execution plan", "خطة التنفيذ")}
              >
                <div className="crew-head">
                  <strong>{t("Execution · 1–100 points", "التنفيذ · من ١ إلى ١٠٠ نقطة")}</strong>
                  {allowTeam && (
                    <Modes
                      value={execution}
                      flexible
                      assignee={way === "give"}
                      set={(mode) =>
                        way === "publish"
                          ? setAuctionMode(mode)
                          : setDirectTeam(mode === "either" ? "either" : mode === "team")
                      }
                    />
                  )}
                </div>
                <small>
                  {way === "give" && execution === "either"
                    ? t(
                        "Choose one lead and a fixed total. They confirm solo work or invite teammates to share those points.",
                        "اختر المسؤول وحدد مجموع النقاط. يؤكد العمل فرديا أو يدعو زملاءه ويقسم نفس النقاط.",
                      )
                    : way === "give"
                      ? t(
                          "Set the total for the whole delivery. Choose a lead above.",
                          "حدد إجمالي نقاط التسليم واختر المسؤول بالأعلى.",
                        )
                      : t(
                          "Audience controls who can bid. Execution controls who delivers. The winning bid sets the total.",
                          "الجمهور يحدد من يستطيع التقدم. طريقة التنفيذ تحدد من يسلم. العرض الفائز يحدد الإجمالي.",
                        )}
                </small>
                <label className="crew-head">
                  <strong>{t("Estimated size · 1–100", "حجم المهمة التقديري · ١–١٠٠")}</strong>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    placeholder={size ? String(size) : t("Optional", "اختياري")}
                    value={weight}
                    onChange={(e) => {
                      touched();
                      setWeight(e.target.value);
                    }}
                  />
                </label>
                <small>
                  {t(
                    "For planning only. Only the agreed points and approved bonus go to the balance.",
                    "للتخطيط فقط. يضاف للرصيد الاتفاق والمكافأة المعتمدة فقط.",
                  )}
                </small>
                {estimate !== null && (
                  <div className="crew-head">
                    <span>
                      {t(
                        "Suggested from checklist and effort ratings",
                        "مقترح من خطوات التسليم ومقاييس الجهد",
                      )}{" "}
                      · {estimate}/100
                    </span>
                    {way === "give" && (
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => set({ points: String(estimate) })}
                      >
                        {t("Use estimate", "استخدم التقدير")}
                      </button>
                    )}
                  </div>
                )}
                {grouped && (
                  <SplitEditor
                    lead={members.find((m) => m.id === draft.personId)?.name}
                    total={toNumber(draft.points) ?? 0}
                    people={members.filter((m) => !m.is_you && m.id !== draft.personId)}
                    max={maxHelpers}
                    keep={minKept}
                    crew={crew}
                    set={setCrew}
                  />
                )}
                {attempt > 0 && weightError && (
                  <div role="alert" className="crew-bad">
                    {t("Use whole points from 1 to 100.", "استخدم نقاطا صحيحة من ١ إلى ١٠٠.")}
                  </div>
                )}
                {attempt > 0 && crewError && (
                  <div role="alert" className="crew-bad">
                    {t(
                      "Choose distinct people, enter each responsibility and check the percentages.",
                      "اختر أشخاصا مختلفين وحدد دور كل شخص وراجع نسب التوزيع.",
                    )}
                  </div>
                )}
              </section>
            )}

            {shows(settings, "metrics") && (
              <Section icon={<Gauge size={19} />} title={t("Metrics", "المقاييس")}>
                <MetricsField {...shared}>
                  {metrics.length > 0 && (
                    <div
                      className="ticks"
                      role="group"
                      aria-label={t("Metrics on this task", "مقاييس هذه المهمة")}
                    >
                      {metrics.map((metric) => (
                        <label key={metric.id} className="check">
                          <input
                            type="checkbox"
                            checked={metric.active}
                            onChange={(e) =>
                              rule(
                                "metrics.list",
                                metrics.map((one) =>
                                  one.id === metric.id ? { ...one, active: e.target.checked } : one,
                                ),
                              )
                            }
                          />
                          <span dir="auto">{l(metric.name)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </MetricsField>
                {layer("metrics.list")}
              </Section>
            )}

            {(shows(settings, "deadline") || shows(settings, "estimate")) && (
              <Section
                icon={<CalendarDays size={19} />}
                title={t("Dates and time", "المواعيد والوقت")}
              >
                <DatesFields {...shared} />
                {way === "publish" &&
                  shows(settings, "deadline") &&
                  (anyDeadline(draft, settings, deadlineSet(draft, settings)) ? (
                    <div className="field">
                      <NegotiableField settings={settings} {...editing} />
                    </div>
                  ) : (
                    <p className="hint">
                      {t(
                        "Set a deadline to let bidders propose another date.",
                        "حدد موعد التسليم ليتمكن المتقدمون من اقتراح موعد آخر.",
                      )}
                    </p>
                  ))}
                <EstimateField {...shared} />
              </Section>
            )}

            {shows(settings, "checklist") && (
              <Section icon={<ListChecks size={19} />} title={t("Checklist", "قائمة التحقق")}>
                <Field
                  label={need("checklist", t("Steps to tick off", "خطوات تُعلَّم عند إنجازها"))}
                  error={say("checklist")}
                  hint={t("Press Enter to add the next one.", "اضغط Enter لإضافة الخطوة التالية.")}
                >
                  {(id, note) => (
                    <ListInput
                      id={id}
                      describedBy={note}
                      invalid={Boolean(errors.checklist)}
                      limit={500}
                      add={t("Add step", "أضف خطوة")}
                      items={draft.checklist}
                      text={draft.checkText}
                      onChange={(checklist, checkText) => set({ checklist, checkText })}
                    />
                  )}
                </Field>
              </Section>
            )}

            {shows(settings, "dependencies") && (
              <Section icon={<Link2 size={19} />} title={t("Depends on", "تعتمد على")}>
                <Group
                  label={need("dependencies", t("Tasks that finish first", "مهام تنتهي أولًا"))}
                  error={say("dependencies")}
                >
                  <PickList
                    many
                    label={t("Tasks that finish first", "مهام تنتهي أولًا")}
                    value={draft.dependsOn}
                    onChange={(dependsOn) => set({ dependsOn })}
                    search={t("Search tasks", "ابحث عن مهمة")}
                    none={t(
                      "There are no other tasks in this house yet.",
                      "لا توجد مهام أخرى في هذه الدار بعد.",
                    )}
                    items={form.tasks.map((task) => ({
                      id: task.id,
                      name: task.title,
                      sub: task.done ? t("Finished", "انتهت") : undefined,
                    }))}
                  />
                </Group>
                {(draft.dependsOn.length > 0 || rules["work.dependencies_block_start"]) && (
                  <>
                    <Switch
                      on={waits}
                      onChange={(on) => rule("work.dependencies_block_start", on)}
                      label={t(
                        "Work cannot start until they are finished",
                        "لا يبدأ العمل قبل انتهائها",
                      )}
                    />
                    {layer("work.dependencies_block_start")}
                  </>
                )}
              </Section>
            )}

            <Section
              icon={<BadgeCheck size={19} />}
              title={t("Who accepts the work", "من يقبل العمل")}
            >
              <AcceptanceField settings={settings} {...editing} />
            </Section>

            <div className="execution-plan">
              {draft.deadline && shows(settings, "deadline") && (
                <label>
                  {t("Delivery time in Cairo (optional)", "ساعة التسليم بتوقيت القاهرة (اختياري)")}
                  <input
                    type="time"
                    className="input"
                    value={clock}
                    onChange={(e) => time(e.target.value)}
                  />
                </label>
              )}
              <label>
                {t("Delivery requirement", "مطلوب للتسليم")}
                <select
                  className="input"
                  value={proof}
                  onChange={(e) => requirement(e.target.value as typeof proof)}
                >
                  <option value="">{t("House rules only", "قواعد الفريق فقط")}</option>
                  {settings["acceptance.documentation"] !== "off" && (
                    <>
                      <option value="file">{t("File", "ملف")}</option>
                      <option value="link">
                        {t("Link in the delivery note", "رابط في الملاحظة")}
                      </option>
                    </>
                  )}
                  {shows(settings, "checklist") && (
                    <option value="checklist">
                      {t("Completed checklist", "قائمة تحقق مكتملة")}
                    </option>
                  )}
                </select>
              </label>
            </div>
            {!next && settings["routine.allowed"] !== false && (
              <Section icon={<Repeat2 size={19} />} title={t("Does it come back?", "هل تتكرر؟")}>
                <Switch
                  on={routine.on}
                  onChange={(on) => {
                    touched();
                    setRoutine((now) => ({ ...now, on }));
                  }}
                  label={t("Make this a routine task", "اجعلها مهمة متكررة")}
                />
                {routine.on && (
                  <div className="execution-plan">
                    <label>
                      {t("Publish", "النشر")}
                      <select
                        className="input"
                        value={cadence}
                        onChange={(e) => frequency(e.target.value as typeof cadence)}
                      >
                        <option value="">{t("Manually", "يدوي")}</option>
                        <option value="daily">{t("Daily", "يوميا")}</option>
                        <option value="weekly">{t("Weekly", "أسبوعيا")}</option>
                        <option value="monthly">{t("Monthly", "شهريا")}</option>
                      </select>
                    </label>
                    {cadence && (
                      <>
                        <label>
                          {t("Repeat through", "تكرار حتى")}
                          <input
                            className="input"
                            type="date"
                            required
                            value={until}
                            onChange={(e) => ending(e.target.value)}
                          />
                        </label>
                        <small>
                          {t(
                            "At 09:00 Cairo. Uses the original instructions and audience. Skips open work. Stop in Routines.",
                            "٩ صباحا بتوقيت القاهرة بنفس التفاصيل والمستلمين. نتخطى التكرار لو المهمة مفتوحة. الإيقاف من المهام المتكررة.",
                          )}
                        </small>
                      </>
                    )}
                  </div>
                )}
                {routine.on && (
                  <RoutineName
                    value={routine.name}
                    title={draft.title}
                    error={errors.routine}
                    onChange={(name) => {
                      touched();
                      setRoutine({ on: true, name });
                    }}
                  />
                )}
              </Section>
            )}

            {refused.general && (
              <p className="form-refused" role="alert">
                {refused.general}
              </p>
            )}
            {reviewed !== null && (
              <label className="row">
                <input
                  data-review-draft
                  type="checkbox"
                  checked={reviewed}
                  onChange={(event) => review(event.target.checked)}
                />
                {t(
                  "I checked the draft, recipients, points and deadline.",
                  "راجعت المسودة والأشخاص والنقاط والموعد.",
                )}
              </label>
            )}
            <div className="row form-end">
              <Button kind="solid" type="submit" aria-disabled={working || reviewed === false}>
                {!working
                  ? way === "publish"
                    ? next
                      ? t(
                          `Publish version ${next.routine.number}`,
                          `انشر النسخة ${next.routine.number}`,
                        )
                      : t("Publish", "انشر المزاد")
                    : t("Give the task", "أسند المهمة")
                  : doing}
              </Button>
              {next ? (
                <Link
                  to="/auction-houses/routines/$routineId"
                  params={{ routineId: next.routine.id }}
                  className="btn btn-quiet"
                >
                  {t("Back to all versions", "العودة إلى كل النسخ")}
                </Link>
              ) : (
                <Link
                  to="/auction-houses/$houseId"
                  params={{ houseId: house.id }}
                  className="btn btn-quiet"
                >
                  {t("Back to the board", "العودة إلى اللوحة")}
                </Link>
              )}
            </div>
            <p className="sr" role="status">
              {working ? doing : ""}
            </p>
          </form>
        </div>
      </div>
      <aside
        hidden={Boolean(batch)}
        className="publish-preview"
        aria-label={t("Preview", "معاينة")}
      >
        <h2>
          {way === "publish"
            ? t("What bidders will see", "ما سيراه المتقدمون")
            : t("On the board", "على اللوحة")}
        </h2>
        {way === "publish" ? (
          <LotPreview
            house={house}
            draft={draft}
            settings={settings}
            rules={rules}
            deadline={deadlineSet(draft, settings) ? draft.deadline : null}
            negotiable={negotiableOf(settings, rules)}
            routine={next?.routine ?? null}
          />
        ) : (
          <div className="preview-card" inert>
            <TaskCard
              card={{
                ...previewCard(draft, form, t("Your task title", "عنوان المهمة")),
                routine: next?.routine ?? null,
              }}
              onOpen={() => undefined}
            />
          </div>
        )}
      </aside>
      {leaving.status === "blocked" && (
        <Ask
          title={t("Leave without creating the task?", "هل تغادر دون إنشاء المهمة؟")}
          body={t("What you typed is not saved anywhere.", "ما كتبته غير محفوظ في أي مكان.")}
          confirm={t("Leave and discard", "غادر وتجاهل ما كتبته")}
          cancel={t("Keep writing", "تابع الكتابة")}
          onConfirm={leaving.proceed}
          onCancel={leaving.reset}
        />
      )}
    </div>
  );
}

/** The first question of the form, because the rest of it depends on the answer. */
function Ways({ value, onChange }: { value: Way; onChange: (way: Way) => void }) {
  const { t } = useText();
  const ways: { id: Way; icon: ReactNode; name: string; about: string }[] = [
    {
      id: "publish",
      icon: <Users size={22} />,
      name: t("Publish for bids", "انشرها للعروض"),
      about: t(
        "People send sealed bids and you choose the winner.",
        "تصلك عروض مغلقة وتختار الفائز.",
      ),
    },
    {
      id: "give",
      icon: <UserRound size={22} />,
      name: t("Give to a person", "أسندها لشخص"),
      about: t(
        "Choose a lead, participants and their shares.",
        "حدد المسؤول والمشاركين وحصة كل منهم.",
      ),
    },
  ];
  return (
    <fieldset className="ways">
      <legend className="sr">{t("How is this task handed out?", "كيف تُسند هذه المهمة؟")}</legend>
      {ways.map((way) => (
        <label key={way.id} className="way">
          <input
            type="radio"
            name="way"
            checked={value === way.id}
            onChange={() => onChange(way.id)}
          />
          <span className="section-icon">{way.icon}</span>
          <span>
            <strong>{way.name}</strong>
            <small>{way.about}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const fileSize = (bytes: number, t: (en: string, ar: string) => string) =>
  bytes < 1024 * 1024
    ? t(
        `${Math.max(1, Math.round(bytes / 1024))} KB`,
        `${Math.max(1, Math.round(bytes / 1024))} ك.ب`,
      )
    : t(`${(bytes / 1024 / 1024).toFixed(1)} MB`, `${(bytes / 1024 / 1024).toFixed(1)} م.ب`);

/** The card as the board will draw it, so the title and the deadline can be judged at their real size. */
function previewCard(draft: Draft, form: TaskForm, placeholder: string): Card {
  return {
    id: "preview",
    house_id: form.house.id,
    title: draft.title.trim() || placeholder,
    meaning: "held",
    column_id: "",
    position: 0,
    priority: shows(form.settings, "priority") ? draft.priority : null,
    labels: draft.labels,
    blocked: false,
    deadline: shows(form.settings, "deadline") ? draft.deadline || null : null,
    points: toNumber(draft.points),
    checklist: { done: 0, total: draft.checklist.length },
    mine: null,
    helpers: 0,
    open_tickets: 0,
    holder: form.members.find((member) => member.id === draft.personId) ?? null,
    can_move: false,
    auction: null,
    lot: null,
    routine: null,
    requested: false,
    points_hidden: false,
    came_back: false,
  };
}

function FormWaiting() {
  const { t } = useText();
  return (
    <div className="publish">
      <p className="sr" role="status">
        {t("Loading the form", "جارٍ تحميل النموذج")}
      </p>
      <div className="publish-form" aria-hidden="true">
        {[3, 4, 2].map((rows, i) => (
          <div key={i} className="form-card">
            <Skeleton style={{ width: 40, height: 40, borderRadius: 12, justifySelf: "center" }} />
            {Array.from({ length: rows }, (_, k) => (
              <Skeleton key={k} style={{ height: 44 }} />
            ))}
          </div>
        ))}
      </div>
      <div className="publish-preview" aria-hidden="true">
        <Skeleton style={{ width: 264, height: 190, borderRadius: 13, justifySelf: "center" }} />
      </div>
    </div>
  );
}
