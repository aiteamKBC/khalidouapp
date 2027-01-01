import { useState } from "react";
import { useText } from "./i18n";
import {
  cleanCrew,
  leadPercent,
  valueOfShare,
  type Crew,
  type Option,
  type Execution,
  type TeamView,
} from "../model/plan";
import "./execution.css";

export function Modes({
  value,
  set,
  flexible = false,
  assignee = false,
  soloLocked = false,
}: {
  value: Execution;
  set: (mode: Execution) => void;
  flexible?: boolean;
  assignee?: boolean;
  soloLocked?: boolean;
}) {
  const { t } = useText();
  return (
    <div className="execution-modes" role="group" aria-label={t("Execution", "طريقة التنفيذ")}>
      {(["solo", "team", ...(flexible ? ["either"] : [])] as Execution[]).map((mode) => (
        <button
          key={mode}
          type="button"
          disabled={mode === "solo" && soloLocked}
          aria-pressed={mode === value}
          onClick={() => set(mode)}
        >
          {mode === "team"
            ? t("Team", "فريق")
            : mode === "solo"
              ? t("Solo", "فردي")
              : assignee
                ? t("Assignee decides", "يختار المسؤول")
                : t("Either", "الاختيار للمتقدم")}
        </button>
      ))}
    </div>
  );
}

export function SplitEditor({
  crew = cleanCrew(),
  total,
  people,
  set,
  lead,
  max,
  keep,
  filter,
  locked,
  onName,
}: {
  locked?: ReadonlySet<string>;
  crew?: Crew;
  total: number;
  people: Option[];
  set: (c: Crew) => void;
  lead?: string;
  onName?: (id: string, name: string) => void;
  max: number;
  keep: number;
  filter?: (value: string) => void;
}) {
  const { t } = useText();
  const { members } = crew;
  const [seen, remember] = useState<Record<string, string>>({});
  const [unit, setUnit] = useState<"%" | "pts">("%");
  const pct = leadPercent(members);
  const save = (index: number, change: Partial<Crew["members"][number]>) =>
    set({ ...crew, members: members.map((p, i) => (i === index ? { ...p, ...change } : p)) });
  const worth = (fraction: number) =>
    total > 0 ? valueOfShare(total, fraction) + " " + t("pts", "نقطة") : "—";
  return (
    <div className="crew-editor">
      <div className="crew-head">
        <strong>{lead || t("Lead", "المسؤول")}</strong>
        <output aria-live="polite" className={pct < keep ? "crew-bad" : ""}>
          {pct}% · {worth(pct)}
        </output>
      </div>
      <input
        className="input"
        maxLength={500}
        disabled={Boolean(locked?.size)}
        value={crew.lead_job}
        placeholder={t("Lead’s deliverable", "المطلوب من المسؤول")}
        aria-label={t("Lead’s deliverable", "المطلوب من المسؤول")}
        onChange={(e) => set({ ...crew, lead_job: e.target.value })}
      />
      <div className="crew-head">
        {filter ? (
          <input
            type="search"
            className="input"
            aria-label={t("Find teammates", "بحث بالأسماء")}
            maxLength={80}
            placeholder={t("Find teammates", "بحث بالأسماء")}
            onChange={(e) => filter(e.target.value)}
          />
        ) : (
          <strong>{t("Teammates", "المشاركون")}</strong>
        )}
        <select
          className="input"
          aria-label={t("Split by", "وحدة التقسيم")}
          value={unit}
          onChange={(e) => setUnit(e.target.value === "%" ? "%" : "pts")}
        >
          <option value="%">%</option>
          <option value="pts" disabled={!total}>
            {t("Points", "نقاط")}
          </option>
        </select>
      </div>
      {members.map((row, i) => (
        <div key={i} className="crew-person">
          <select
            aria-label={t("Member", "المشارك") + " " + (i + 1)}
            className="input"
            disabled={locked?.has(row.employee_id)}
            value={row.employee_id}
            onChange={(e) => {
              const sel = e.target;
              onName?.(sel.value, sel.selectedOptions[0]!.text);
              remember({ ...seen, [sel.value]: sel.selectedOptions[0]!.text });
              save(i, { employee_id: sel.value });
            }}
          >
            <option value="">{t("Choose a teammate", "اختر مشاركا")}</option>
            {row.employee_id && !people.some((p) => p.id === row.employee_id) && (
              <option value={row.employee_id}>
                {seen[row.employee_id] ?? t("Select again", "اختر من جديد")}
              </option>
            )}
            {people.map((p) => (
              <option
                key={p.id}
                value={p.id}
                disabled={members.some((m, j) => i !== j && m.employee_id === p.id)}
              >
                {p.name}
              </option>
            ))}
          </select>
          <label>
            <input
              disabled={locked?.has(row.employee_id)}
              aria-label={t("Share", "الحصة") + " " + (i + 1)}
              type="number"
              className="input"
              min={unit === "%" ? 1 : total / 100}
              max={unit === "%" ? 99 : total * 0.99}
              step={unit === "%" ? 1 : total / 100}
              value={
                !row.percent
                  ? ""
                  : unit === "%"
                    ? row.percent
                    : Number(((total * row.percent) / 100).toFixed(5))
              }
              onChange={(e) =>
                save(i, {
                  percent:
                    unit === "%" || !total
                      ? Number(e.target.value)
                      : Number(((Number(e.target.value) * 100) / total).toFixed(6)),
                })
              }
            />
            <small>{unit === "%" ? worth(row.percent) : row.percent + "%"}</small>
          </label>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={locked?.has(row.employee_id)}
            aria-label={t("Remove", "حذف") + " " + (i + 1)}
            onClick={() => set({ ...crew, members: members.filter((_, j) => j !== i) })}
          >
            ×
          </button>
          <input
            dir="auto"
            className="input"
            maxLength={500}
            disabled={locked?.has(row.employee_id)}
            value={row.job}
            aria-label={t("Deliverable", "المطلوب") + " " + (i + 1)}
            placeholder={t("Responsibility or deliverable", "الدور أو المطلوب")}
            onChange={(e) => save(i, { job: e.target.value })}
          />
        </div>
      ))}
      {members.length < max && (
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() =>
            set({
              ...crew,
              members: [
                ...members,
                { employee_id: "", job: "", percent: Math.max(1, Math.floor(pct / 2)) },
              ],
            })
          }
        >
          + {t("Add teammate", "إضافة مشارك")}
        </button>
      )}
      <small>
        {t(
          `Whole percentages only. Lead keeps the remainder (at least ${keep}%). Everyone must accept.`,
          `النسب أعداد صحيحة. الباقي للمسؤول بحد أدنى ${keep}٪. يلزم قبول كل مشارك.`,
        )}
      </small>
    </div>
  );
}

export function Breakdown({ team, total }: { team: TeamView; total: number }) {
  const { t } = useText();
  if (!team.participants?.length) return null;
  const pct = leadPercent(team.participants);
  return (
    <div className="crew-editor">
      <strong>
        {t("Lead", "المسؤول")} · {pct}% · {valueOfShare(total, pct)} {t("pts", "نقطة")}
      </strong>
      <span dir="auto">{team.lead_job}</span>
      {team.participants.map((m, i) => (
        <div key={i}>
          <strong>{m.name}</strong> · {m.percent}% · {valueOfShare(total, m.percent)}{" "}
          {t("pts", "نقطة")}
          <div dir="auto">{m.job}</div>
          {m.state && (
            <small>
              {m.state === "accepted"
                ? t("Accepted", "وافق")
                : m.state === "declined"
                  ? t("Declined", "رفض")
                  : t("Waiting for confirmation", "في انتظار التأكيد")}
            </small>
          )}
        </div>
      ))}
    </div>
  );
}
