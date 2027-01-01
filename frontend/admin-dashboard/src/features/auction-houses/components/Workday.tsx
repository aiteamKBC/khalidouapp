import { useState, useRef, useEffect } from "react";
import { useText } from "../kit/i18n";
import { matchQuestion, type View } from "../model/workday";
import { useWorkday, useWorkQuestion } from "../queries/tasks";
import type { Engine } from "./VoiceDraft";
import "../kit/workday.css";

export function Workday({ id, show }: { id: string; show: (task: string) => void }) {
  const { t } = useText();
  const [open, toggle] = useState(false);
  const [view, pick] = useState<View>("today");
  const [offset, page] = useState(0);
  const [question, type] = useState("");
  const [failed, error] = useState(false);
  const [listening, listen] = useState(false);
  const mic = useRef<InstanceType<Engine> | null>(null);
  useEffect(
    () => () => {
      const old = mic.current;
      mic.current = null;
      old?.abort();
    },
    [],
  );
  const titles = {
    today: t("Needs attention", "مطلوب منك اليوم"),
    late: t("Overdue", "متأخرة"),
    blocked: t("Blocked", "متوقفة"),
    review: t("Review", "للمراجعة"),
    decide: t("Closed auctions", "مزادات مغلقة"),
    capacity: t("Next 7 days", "الـ٧ أيام القادمة"),
    week: t("Last 7 days", "آخر ٧ أيام"),
    extension: t("Extension", "تمديد"),
    due: t("Due today", "تسليم اليوم"),
  };
  const result = useWorkday(id, view, offset, open);
  const ask = useWorkQuestion(id);
  const data = result.data;
  const choose = (next: View) => {
    pick(next);
    page(0);
    error(false);
  };
  const host =
    typeof window === "undefined"
      ? undefined
      : (window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine });
  const Engine = host?.SpeechRecognition ?? host?.webkitSpeechRecognition;
  function record() {
    if (mic.current) return mic.current.stop();
    if (!Engine) return;
    try {
      const input = new Engine();
      mic.current = input;
      input.lang = t("en-US", "ar-EG");
      input.continuous = false;
      input.onresult = (e) => {
        if (mic.current === input) type(e.results[e.resultIndex][0].transcript.slice(0, 500));
      };
      input.onerror = () => {
        if (mic.current === input) error(true);
      };
      input.onend = () => {
        if (mic.current === input) {
          mic.current = null;
          listen(false);
        }
      };
      input.start();
      listen(true);
    } catch {
      error(true);
      mic.current = null;
      listen(false);
    }
  }
  async function go() {
    if (ask.isPending || question.trim().length < 2) return;
    const local = matchQuestion(question);
    if (local) return choose(local);
    try {
      const answer = await ask.mutateAsync(question.trim());
      if (answer.view !== "unknown") return choose(answer.view);
    } catch {
      /* Manual filters remain available. */
    }
    error(true);
  }
  return (
    <section className="kh-agenda">
      <button
        className="kh-head"
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (open) mic.current?.abort();
          toggle(!open);
        }}
      >
        <strong>{t("My day", "يومي")}</strong>
        <span>{t("Decisions, deadlines and team workload", "القرارات والمواعيد وحمل الفريق")}</span>
        <b aria-hidden="true">{open ? "−" : "+"}</b>
      </button>
      {open && (
        <div className="kh-body">
          <div className="kh-actions">
            {(["today", "late", "blocked", "review", "decide", "capacity", "week"] as View[]).map(
              (k) => (
                <button
                  className="btn btn-quiet"
                  type="button"
                  disabled={ask.isPending}
                  key={k}
                  aria-pressed={view === k}
                  onClick={() => choose(k)}
                >
                  {titles[k]}
                </button>
              ),
            )}
          </div>
          <form
            className="kh-actions"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <input
              className="input"
              maxLength={500}
              placeholder={t("Who has room for work?", "مين عنده مساحة لشغل جديد؟")}
              aria-label={t("Ask Khaliduo", "اسأل خاليدو")}
              value={question}
              onChange={(e) => type(e.target.value)}
            />
            {Engine && (
              <button type="button" className="btn btn-quiet" onClick={record}>
                {listening ? t("Stop", "إيقاف") : t("Dictate", "إملاء")}
              </button>
            )}
            <button
              className="btn btn-solid"
              disabled={ask.isPending || listening || question.trim().length < 2}
            >
              {t("Ask Khaliduo", "اسأل خاليدو")}
            </button>
          </form>
          <small>
            {t(
              "Only an unrecognized question goes to AI when you ask. Leave out private details.",
              "فقط لو مافهمناش السؤال محليا هنبعت نصه للذكاء الاصطناعي عند الضغط. تجنب البيانات الخاصة.",
            )}
          </small>
          {failed && (
            <p role="alert">
              {t(
                "Try the filters above or rephrase.",
                "استخدم الاختيارات بالأعلى أو غير صياغة السؤال.",
              )}
            </p>
          )}
          {result.isError ? (
            <button className="btn btn-quiet" onClick={() => void result.refetch()}>
              {t("Retry", "إعادة المحاولة")}
            </button>
          ) : !data ? (
            <p role="status">{t("Loading…", "جار التحميل…")}</p>
          ) : (
            <>
              <strong aria-live="polite">
                {titles[view]} · {data.from_day}
                {(view === "capacity" || view === "week") && " — " + data.through}
              </strong>
              {data.week && (
                <p>
                  {t("Submissions", "تسليمات")} {data.week.sent} · {t("Approved", "اعتماد")}{" "}
                  {data.week.completed} · {t("Returned", "مرتجع")} {data.week.returned}
                </p>
              )}
              {data.tasks?.length === 0 && (
                <p>{t("Nothing waiting in this view.", "لا توجد مهام في هذا الاختيار.")}</p>
              )}
              {data.tasks?.map((x) => (
                <button type="button" className="kh-line" key={x.id} onClick={() => show(x.id)}>
                  <b dir="auto">{x.title}</b>
                  <span>{x.owner}</span>
                  <span dir="ltr">
                    {x.date} {x.time}
                  </span>
                  <span data-late={x.late}>{titles[x.reason]} ↗</span>
                </button>
              ))}
              {data.people && (
                <>
                  <small>
                    {t(
                      "This team only. Includes open work without a date. Size is split by accepted shares. Leave may cover part of the week.",
                      "الفريق ده فقط. يشمل المهام المفتوحة بدون تاريخ. الوزن حسب النسب المقبولة والإجازة قد تكون جزءا من الأسبوع.",
                    )}
                  </small>
                  {data.people.map((p) => (
                    <div className="kh-line" key={p.id}>
                      <b dir="auto">{p.name}</b>
                      <span>
                        {p.open} {t("open", "مفتوحة")}
                      </span>
                      <span>
                        {t("Size", "الوزن")} {p.sized ? Number(p.weight.toFixed(2)) : "—"}{" "}
                        {p.open > p.sized && t("(partial)", "(جزئي)")}
                      </span>
                      <span>{p.away ? t("Leave scheduled", "عنده إجازة") : ""}</span>
                    </div>
                  ))}
                </>
              )}
              {(offset > 0 || data.more) && (
                <div className="kh-actions">
                  <button
                    className="btn btn-quiet"
                    disabled={!offset}
                    onClick={() => page(offset - 30)}
                  >
                    {t("Previous", "السابق")}
                  </button>
                  <button
                    className="btn btn-quiet"
                    disabled={!data.more}
                    onClick={() => page(offset + 30)}
                  >
                    {t("Next", "التالي")}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
