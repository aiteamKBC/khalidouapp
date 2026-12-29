import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FilePicker } from "../components/FilePicker";
import { ListInput, focusFirstError } from "../components/form-parts";
import {
  DatesFields,
  DescriptionField,
  EstimateField,
  LabelsField,
  MetricsField,
  PriorityField,
  TitleField,
  shows,
} from "../components/task-fields";
import { Bar } from "../kit/hero";
import { houseFill } from "../kit/arms";
import { useText } from "../kit/i18n";
import { ChevronLeft, Plus, Send, TriangleAlert } from "../kit/icons";
import { Button, Crest, Empty, Failed, Field, Skeleton, type Notice } from "../kit/kit";
import { explain, toHouseError } from "../model/errors";
import { emptyDraft, fieldMode, metricsIn, type Draft, type FormErrors } from "../model/task-form";
import { askBody, checkAsk, whyNotAsk } from "../model/task-requests";
import type { EmployeeClient, Name, OwnRequest, RequestForm } from "../model/types";
import "./employee.css";

/** What is being written. The host keeps it, so looking at another view loses nothing. */
export type AskDraft = { houseId: string | null; draft: Draft; files: File[] };
export const emptyAsk = (): AskDraft => ({ houseId: null, draft: emptyDraft(), files: [] });

/** Asking to do a task without an auction. */
export function AskForm({
  client,
  ask,
  onAsk,
  onBack,
  onSent,
  tabs,
  toasts,
  notify,
}: {
  client: EmployeeClient;
  ask: AskDraft;
  onAsk: (change: (now: AskDraft) => AskDraft) => void;
  onBack: () => void;
  onSent: (request: OwnRequest) => void;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: (notice: Omit<Notice, "id">) => void;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<RequestForm | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<Name | null>(null);
  const [sending, setSending] = useState(false);
  const [opened, setOpened] = useState(false);
  const busy = useRef(false);
  const load = () => {
    setTrouble(null);
    client.requestForm().then(setForm, (error) => setTrouble(explain(error)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [client]);
  useEffect(() => {
    if (attempt) focusFirstError(page.current);
  }, [attempt]);

  const { draft, files } = ask;
  const houses = form?.houses ?? [];
  const chosen =
    houses.find((one) => one.house.id === ask.houseId) ??
    (houses.length === 1 ? houses[0] : undefined);
  const settings = chosen?.settings ?? {};
  const set = (change: Partial<Draft>) =>
    onAsk((now) => ({ ...now, draft: { ...now.draft, ...change } }));
  const withFiles = shows(settings, "attachments");
  const problems = (): FormErrors => checkAsk(draft, settings, files.length);
  // Nothing is marked wrong before the first attempt, and each mark goes as soon as it is put right.
  const errors = attempt ? problems() : {};
  const noHouse = attempt > 0 && !chosen;
  const closed = chosen?.blocked ?? null;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    setRefused(null);
    if (closed) return document.getElementById("ask-closed")?.scrollIntoView({ block: "center" });
    if (!chosen || Object.keys(problems()).length) return setAttempt((n) => n + 1);
    busy.current = true;
    setSending(true);
    try {
      const sent = await client.askForTask(
        askBody(chosen.house.id, draft, settings),
        withFiles ? files : [],
      );
      notify({
        title: t("Request sent", "أُرسل الطلب"),
        body: t(
          `The managers of ${l(chosen.house.name)} have been told.`,
          `وصل الخبر إلى مديري ${l(chosen.house.name)}.`,
        ),
        house: chosen.house,
      });
      onSent(sent);
    } catch (error) {
      const { code } = toHouseError(error);
      setRefused(
        code === "NETWORK_TIMEOUT" || code === "NETWORK_ERROR"
          ? {
              en: "No answer came back, so the request may already have been sent. Look under My requests before you send it again. Everything you typed is still here.",
              ar: "لم يصل رد من الخادم، وقد يكون الطلب أُرسل بالفعل. راجع «طلباتي» قبل إرساله مرة أخرى. كل ما كتبته محفوظ هنا.",
            }
          : explain(error),
      );
      // The rules may have changed while this was being written.
      client.requestForm().then(setForm, () => {});
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const shared = { draft, set, errors, settings };
  const need = (field: Parameters<typeof fieldMode>[1], name: string) =>
    fieldMode(settings, field) === "required" ? t(`${name} (required)`, `${name} (إلزامي)`) : name;
  const back = (
    <Button
      kind="quiet"
      className="back"
      aria-label={t("Back to my work", "العودة إلى أعمالي")}
      icon={<ChevronLeft size={18} className="flip" />}
      onClick={onBack}
    >
      <span>{t("My work", "أعمالي")}</span>
    </Button>
  );
  // Which fields there are is the house's choice, so they wait until one is chosen.
  const scores = shows(settings, "metrics") && metricsIn(settings).some((metric) => metric.active);
  const extra = chosen
    ? (
        [
          ["priority", t("Priority", "الأولوية")],
          ["estimate", t("Expected hours", "الساعات المتوقعة")],
          ["labels", t("Labels", "التصنيفات")],
          ["metrics", t("Scores", "التقييم")],
          ["checklist", t("Steps", "الخطوات")],
        ] as const
      ).filter(([field]) => (field === "metrics" ? scores : shows(settings, field)))
    : [];
  const more = extra.map(([, name]) => name);
  const needed = extra.some(
    ([field]) => fieldMode(settings, field) === "required" || errors[field],
  );
  return (
    <div className="page ask-page">
      <Bar
        icon={<Send size={24} />}
        title={t("Ask to do a task", "اطلب تنفيذ مهمة")}
        fact={t("A manager answers, without an auction", "يرد عليك مدير دون مزاد")}
        back={back}
      >
        {tabs}
      </Bar>
      {!form ? (
        trouble ? (
          <Failed message={l(trouble)} onRetry={load} />
        ) : (
          <div className="ask-form" role="status" aria-busy="true">
            <span className="sr">{t("Loading the form", "جارٍ تحميل النموذج")}</span>
            <Skeleton style={{ height: 96, borderRadius: 20 }} />
            <Skeleton style={{ height: 280, borderRadius: 20 }} />
          </div>
        )
      ) : !houses.length ? (
        <Empty
          art="envelope"
          title={t("No house takes requests from you now", "لا تستقبل أي دار طلبات منك الآن")}
          action={<Button onClick={onBack}>{t("Go to my work", "انتقل إلى أعمالي")}</Button>}
        >
          {t(
            "You can ask in the houses you take part in, when their managers allow it.",
            "يمكنك إرسال طلب إلى الدور التي تشارك فيها إذا سمح مديروها بذلك.",
          )}
        </Empty>
      ) : (
        <form ref={page} className="ask-form" noValidate onSubmit={(event) => void send(event)}>
          <fieldset
            className="ask-houses"
            data-invalid={noHouse || undefined}
            aria-describedby={noHouse ? "ask-house-error" : undefined}
          >
            <legend>
              {houses.length > 1
                ? t("Which house is it for? (required)", "لأي دار؟ (إلزامي)")
                : t("House", "الدار")}
            </legend>
            <div>
              {houses.map(({ house }) => (
                <label key={house.id}>
                  <input
                    type="radio"
                    name="ask-house"
                    className="sr"
                    checked={chosen?.house.id === house.id}
                    onChange={() => onAsk((now) => ({ ...now, houseId: house.id }))}
                  />
                  <Crest house={house} size={36} rim="transparent" />
                  <strong dir="auto">{l(house.name)}</strong>
                </label>
              ))}
            </div>
            {noHouse && (
              <p id="ask-house-error" className="field-error" role="alert">
                {t("Choose the house this work belongs to.", "اختر الدار التي يتبعها هذا العمل.")}
              </p>
            )}
            {closed && (
              <p id="ask-closed" className="limit-note ask-closed" role="status">
                <TriangleAlert size={16} />
                {l(whyNotAsk(closed))}
              </p>
            )}
          </fieldset>
          <section className="form-card ask-letter">
            <span
              className="ask-cloth cloth"
              style={chosen && { background: houseFill(chosen.house) }}
            >
              {chosen ? <Crest house={chosen.house} size={46} rim="#fff" /> : <Send size={30} />}
            </span>
            <h2 className="section-title">{t("What you want to do", "ما تريد تنفيذه")}</h2>
            <TitleField {...shared} />
            <DescriptionField {...shared} />
            {withFiles && (
              <FilePicker
                label={need("attachments", t("Photos and files", "الصور والملفات"))}
                error={errors.attachments && l(errors.attachments)}
                files={files}
                onChange={(next) => onAsk((now) => ({ ...now, files: next }))}
              />
            )}
            <div className="ask-price">
              <Field
                label={t("Points you ask for", "النقاط التي تطلبها")}
                error={errors.points && l(errors.points)}
                hint={t(
                  "Leave it empty and the manager sets the points. You then say yes or no.",
                  "اتركها فارغة ليحددها المدير، ثم توافق أو ترفض.",
                )}
              >
                {(id, note) => (
                  <input
                    id={id}
                    aria-describedby={note}
                    aria-invalid={Boolean(errors.points)}
                    className="input num ask-points"
                    autoComplete="off"
                    inputMode={settings["points.precision"] === "half" ? "decimal" : "numeric"}
                    value={draft.points}
                    onChange={(event) => set({ points: event.target.value })}
                  />
                )}
              </Field>
              <DatesFields {...shared} />
            </div>
          </section>
          {more.length > 0 && (
            <details
              className="form-card ask-more"
              open={opened || needed}
              onToggle={(event) => setOpened(event.currentTarget.open)}
            >
              <summary>
                <Plus size={18} />
                {t("More about the work", "المزيد عن العمل")}
                <small>{more.join(t(", ", "، "))}</small>
              </summary>
              <div className="ask-fields">
                <PriorityField {...shared} />
                <EstimateField {...shared} />
                <LabelsField {...shared} />
                {scores && <MetricsField {...shared} />}
                {shows(settings, "checklist") && (
                  <Field
                    label={need("checklist", t("Steps to tick off", "خطوات تُعلَّم عند إنجازها"))}
                    error={errors.checklist && l(errors.checklist)}
                    hint={t(
                      "Press Enter to add the next one.",
                      "اضغط Enter لإضافة الخطوة التالية.",
                    )}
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
                )}
              </div>
            </details>
          )}
          {refused && (
            <p className="form-refused" role="alert">
              {l(refused)}
            </p>
          )}
          <div className="ask-send">
            <Button kind="solid" type="submit" icon={<Send size={17} />} aria-disabled={sending}>
              {sending ? t("Sending…", "جارٍ الإرسال…") : t("Send the request", "أرسل الطلب")}
            </Button>
            {settings["requests.track_while_waiting"] === true && (
              <p className="hint">
                {t(
                  "If it is urgent, you can choose it as “Working on this now” while you wait for the answer.",
                  "إن كان العمل عاجلًا، يمكنك اختياره في «أعمل على هذا الآن» أثناء انتظار الرد.",
                )}
              </p>
            )}
          </div>
        </form>
      )}
      {toasts}
    </div>
  );
}
