import { useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { Modes, SplitEditor } from "../kit/Execution";
import { type BatchSuggestion } from "../model/plan";
import { type TaskForm, HouseError } from "../model/types";
import { directAllowed, fieldMode } from "../model/task-form";
import { usesPoints } from "../model/auction-terms";
import { buildRow, initialBatch, limits, type BatchRow } from "../model/batch";
import { usePublishBatch } from "../queries/tasks";

export function BatchReview({
  form,
  batch,
  cancel,
  finish,
}: {
  form: TaskForm;
  batch: BatchSuggestion;
  cancel: () => void;
  finish: (n: number) => void;
}) {
  const { t, l } = useText();
  const { settings, members, house } = form;
  const people = members.filter((m) => !m.is_you);
  const [rows, save] = useState(() => initialBatch(batch, form, () => crypto.randomUUID()));
  const [checked, confirm] = useState(false);
  const publishing = useRef(false);
  const action = usePublishBatch(house.id);
  const error = action.error instanceof HouseError ? action.error : null;
  const bodies = rows.map((row) => buildRow(row, form));
  const ready = bodies.every((x) => x !== null);
  const assigned = (id: string) =>
    rows.filter(
      (r) =>
        r.lead === id ||
        (r.lead !== "house" &&
          r.mode === "team" &&
          r.crew.members.some((m) => m.employee_id === id)),
    ).length;
  const send = () => {
    if (!ready || !checked || publishing.current || action.isSuccess) return;
    publishing.current = true;
    action.mutate(
      bodies.filter((x) => x !== null),
      {
        onSuccess: (data) => finish(data.ids.length),
        onError: () => {
          publishing.current = false;
          confirm(false);
        },
      },
    );
  };
  const change = (updated: BatchRow[]) => {
    if (publishing.current) return;
    action.reset();
    confirm(false);
    save(updated);
  };
  const auction = t("Auction for everyone in this house", "مزاد لكل أعضاء الدار");
  return (
    <fieldset
      className="execution-plan batch-review"
      disabled={action.isPending || action.isSuccess}
    >
      <div className="crew-head">
        <strong>
          {t("Review tasks", "راجع المهام")} · {l(house.name)}
        </strong>
        <button type="button" className="btn btn-plain" onClick={cancel}>
          {t("Back to instructions", "الرجوع للتعليمات")}
        </button>
      </div>
      <small>
        {t(
          "Choose a person or explicitly open a house auction. House review rules apply. For a restricted auction or attachments, use the individual form.",
          "اختر شخصا أو مزادا لكل الدار. تطبق قواعد المراجعة الخاصة بالدار. للمرفقات أو المزاد المحدود استخدم النموذج الفردي.",
        )}
      </small>
      {rows.map((row, i) => {
        const patch = (part: Partial<BatchRow>) =>
          change(rows.map((r) => (r === row ? { ...r, ...part } : r)));
        const open = row.lead === "house";
        const lead = people.find((p) => p.id === row.lead);
        return (
          <section key={row.token} className="brief-item">
            <div className="crew-head">
              <strong>
                {i + 1} / {rows.length} ·{" "}
                {bodies[i] ? t("Ready", "جاهزة") : t("Check fields", "راجع البيانات")}
              </strong>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => change(rows.filter((r) => r !== row))}
                >
                  {t("Remove draft", "حذف المسودة")}
                </button>
              )}
            </div>
            <label>
              {t("Task title", "عنوان المهمة")}
              <input
                className="input"
                dir="auto"
                value={row.title}
                maxLength={255}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            {row.hint && <small dir="auto">{row.hint}</small>}
            {fieldMode(settings, "description") !== "off" && (
              <label>
                {t("Deliverable", "المطلوب")}
                <textarea
                  className="input"
                  rows={2}
                  dir="auto"
                  maxLength={1000}
                  value={row.description}
                  onChange={(e) => patch({ description: e.target.value })}
                />
              </label>
            )}
            {fieldMode(settings, "checklist") !== "off" && (
              <label>
                {t("Checklist · one item per line", "شروط القبول · كل شرط في سطر")}
                <textarea
                  className="input"
                  rows={2}
                  dir="auto"
                  value={row.checks}
                  onChange={(e) => patch({ checks: e.target.value })}
                />
              </label>
            )}
            <label>
              {t("Assign or auction", "إسناد أو مزاد")}
              <select
                className="input"
                value={row.lead}
                onChange={(e) =>
                  patch({
                    lead: e.target.value,
                    mode: e.target.value !== "house" && row.mode === "either" ? "solo" : row.mode,
                  })
                }
              >
                <option value="">{t("Choose…", "اختر…")}</option>
                {directAllowed(settings) &&
                  people.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name} {p.away && t("· On leave", "· في إجازة")} ·{" "}
                      {p.workload?.open ?? p.open_tasks} {t("open", "مفتوحة")}{" "}
                      {assigned(p.id) > 0 &&
                        t(`+ ${assigned(p.id)} here`, `+ ${assigned(p.id)} هنا`)}
                    </option>
                  ))}
                <option value="house">{auction}</option>
              </select>
            </label>
            {open && (
              <strong>
                {auction} · {l(house.name)}
              </strong>
            )}
            <div className="brief-fields">
              <label>
                {t("Size", "الحجم")}
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={100}
                  value={row.size || ""}
                  onChange={(e) => patch({ size: Number(e.target.value) })}
                />
              </label>
              {(!open || usesPoints(settings, "maximum")) && (
                <label>
                  {open ? t("Max bid", "أقصى عرض") : t("Agreed points", "النقاط المتفق عليها")}
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={100}
                    value={row.points || ""}
                    onChange={(e) => patch({ points: Number(e.target.value) })}
                  />
                </label>
              )}
              {fieldMode(settings, "deadline") !== "off" && (
                <label>
                  {t("Deadline", "الموعد")}
                  <input
                    className="input"
                    type="date"
                    value={row.deadline}
                    onChange={(e) => patch({ deadline: e.target.value })}
                  />
                </label>
              )}
            </div>
            {(settings["helpers.allowed"] !== false || row.mode !== "solo") && (
              <Modes flexible={open} value={row.mode} set={(mode) => patch({ mode })} />
            )}
            {!open && row.mode === "team" && (
              <SplitEditor
                crew={row.crew}
                set={(crew) => patch({ crew })}
                lead={lead?.name}
                total={row.points}
                people={people.filter((m) => m.id !== row.lead)}
                {...limits(form)}
              />
            )}
          </section>
        );
      })}
      <small>
        {t("AI requests this month", "طلبات الشهر")} {batch.reservations}/800 · $
        {(batch.cost_micros / 1e6).toFixed(6)}
      </small>
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={!ready}
          onChange={(e) => confirm(e.target.checked)}
        />{" "}
        {t(
          "I checked all tasks, recipients, shares and deadlines.",
          "راجعت المهام والأشخاص والحصص والمواعيد.",
        )}
      </label>
      {action.isError && (
        <p className="crew-bad" role="alert">
          {error?.details.position ? `#${String(error.details.position)} · ` : ""}
          {error?.message ||
            t(
              "No confirmation. Check the board before trying again.",
              "لم يصل تأكيد. راجع اللوحة قبل إعادة المحاولة.",
            )}
        </p>
      )}
      <button
        type="button"
        className="btn btn-solid"
        disabled={!ready || !checked || action.isPending || action.isSuccess}
        onClick={send}
      >
        {action.isPending
          ? t("Publishing…", "جاري النشر…")
          : t(`Publish all (${rows.length})`, `نشر الكل (${rows.length})`)}
      </button>
    </fieldset>
  );
}
