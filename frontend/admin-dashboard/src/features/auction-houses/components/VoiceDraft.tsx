import { useState } from "react";
import { Mic, Square } from "lucide-react";
import { useDraftDictation } from "./useDraftDictation";
export type { Engine } from "./useDraftDictation";
import { useText } from "../kit/i18n";
import { useTaskSuggestion, useBatchSuggestion } from "../queries/tasks";
import type { BatchSuggestion, Preview } from "../model/plan";
import "../kit/execution.css";

export function VoiceDraft({
  house,
  apply,
  batch,
}: {
  house: string;
  batch: (v: BatchSuggestion) => void;
  apply: (answer: Preview) => void;
}) {
  const { t } = useText();
  const [text, set] = useState("");
  const [lang, language] = useState("ar-EG");
  const [expanded, toggle] = useState(false);
  const [last, remember] = useState("");
  const { supported, listening, phase, record, cancel, message, problem, interim } =
    useDraftDictation(lang, set);
  const query = useTaskSuggestion(house);
  const drafts = useBatchSuggestion(house);
  const draft = query.data;
  const pending = query.isPending || drafts.isPending;
  const same = last === text.trim();
  return (
    <section className="execution-plan">
      <div className="crew-head">
        <button
          type="button"
          className="btn btn-quiet"
          aria-expanded={expanded}
          onClick={() => {
            if (expanded) cancel();
            toggle(!expanded);
          }}
        >
          {t("Voice & AI draft", "مسودة بالصوت والذكاء الاصطناعي")} {expanded ? "−" : "+"}
        </button>
        <small>{t("Optional · Review before applying", "اختياري · راجع قبل التطبيق")}</small>
      </div>
      {expanded && (
        <>
          <small>
            {t(
              "Your browser may process speech online. Only the text below is sent to OpenAI when you request a draft. Avoid sensitive details.",
              "قد يعالج المتصفح الصوت أونلاين. يرسل النص أدناه فقط إلى OpenAI عند طلب المسودة. تجنب المعلومات الحساسة.",
            )}
          </small>
          {supported && (
            <div className="crew-head">
              <select
                aria-label={t("Speech language", "لغة الإملاء")}
                className="input"
                value={lang}
                disabled={listening}
                onChange={(e) => language(e.target.value)}
              >
                <option value="ar-EG">العربية · مصر</option>
                <option value="en-US">English</option>
              </select>
              <button
                type="button"
                className={listening ? "btn btn-quiet" : "btn btn-solid"}
                disabled={pending || phase === "stopping" || (!listening && text.length >= 2000)}
                aria-pressed={listening}
                onClick={record}
              >
                {listening ? <Square size={16} aria-hidden /> : <Mic size={18} aria-hidden />}
                {phase === "stopping"
                  ? t("Finishing…", "جار إنهاء الإملاء…")
                  : listening
                    ? t("Stop dictation", "وقف الإملاء")
                    : t("Start dictation", "ابدأ الإملاء")}
              </button>
            </div>
          )}
          {message && (
            <div role={problem ? "alert" : "status"} className={problem ? "crew-bad" : undefined}>
              {message}
            </div>
          )}
          {interim && <small dir="auto">{interim}</small>}
          <textarea
            className="input"
            rows={4}
            dir="auto"
            maxLength={2000}
            value={text}
            disabled={pending}
            aria-label={t("Task instructions", "تعليمات المهمة")}
            placeholder={t(
              "Describe the work, who should deliver it and when…",
              "اشرح المهمة والمشاركين والموعد…",
            )}
            onChange={(e) => set(e.target.value)}
          />
          <div className="crew-head">
            <button
              type="button"
              className="btn btn-solid"
              disabled={listening || text.trim().length < 5 || pending || Boolean(same && draft)}
              onClick={() => {
                const trimmed = text.trim();
                drafts.reset();
                remember(trimmed);
                query.mutate({ text: trimmed, requestId: crypto.randomUUID() });
              }}
            >
              {query.isPending ? t("Drafting…", "جاري التحضير…") : t("Generate draft", "جهز مسودة")}
            </button>
            <button
              type="button"
              className="btn btn-plain"
              disabled={pending || listening || text.trim().length < 5}
              onClick={() => {
                query.reset();
                drafts.mutate(text.trim(), { onSuccess: batch });
              }}
            >
              {drafts.isPending
                ? t("Splitting…", "جاري التقسيم…")
                : t("Split into up to 5 tasks", "تقسيم إلى ٥ مهام بحد أقصى")}
            </button>
            <small>
              {text.length}/2000 · {t("Monthly AI limit $2", "الحد الشهري دولاران")}
            </small>
          </div>
          {(query.isError || drafts.isError) && (
            <span role="alert">
              {t(
                "AI unavailable or usage limit reached. Your text is still here. You can continue manually.",
                "تعذر إنشاء المسودة أو تم بلوغ الحد. النص محفوظ هنا ويمكنك الإكمال يدويا.",
              )}
            </span>
          )}
          {same && draft && (
            <div className="crew-editor" dir="auto">
              <strong>
                {draft.title} · {draft.points}/100
              </strong>
              <span>{draft.reason}</span>
              <span>{draft.description}</span>
              <span>
                {[draft.method, draft.execution, draft.audience, draft.deadline]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {draft.reviewer && (
                <span>
                  {t("Reviewer", "المراجع")} · {draft.reviewer}
                </span>
              )}
              {draft.lead && (
                <span>
                  {draft.lead} · {draft.lead_job}
                </span>
              )}
              {draft.participants.map((row, i) => (
                <span key={i}>
                  {row.name} · {row.job} · {row.percent ?? "?"}%
                </span>
              ))}
              <ul>
                {draft.checklist.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
              {draft.clarify && <span className="crew-bad">{draft.clarify}</span>}
              <small>
                {t("Monthly reservations", "الحجوزات الشهرية")} {draft.reservations}/800 ·{" "}
                {t("Estimated request cost", "تكلفة الطلب التقديرية")} $
                {(draft.cost_micros / 1000000).toFixed(6)}
              </small>
              {draft.reservations >= 600 && (
                <strong role="status">
                  {t(
                    "75% or more of this month’s allowance is reserved.",
                    "تم حجز ٧٥٪ أو أكثر من حد الشهر.",
                  )}
                </strong>
              )}
              <small>
                {t(
                  "Replaces the task brief, checklist and assignment fields. Check people, audience, deadline, price and reviewer before publishing.",
                  "يستبدل وصف المهمة والخطوات وبيانات الإسناد. راجع الأسماء والجمهور والموعد والنقاط والمراجع قبل النشر.",
                )}
              </small>
              <button
                type="button"
                className="btn btn-solid"
                onClick={() => {
                  apply(draft);
                  toggle(false);
                }}
              >
                {t("Apply to form", "تطبيق على النموذج")}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
