import { useId, useRef, useState, type RefObject } from "react";
import { useText } from "../kit/i18n";
import { Trash2, Users } from "../kit/icons";
import { Badge, Face, Field } from "../kit/kit";
import { Pennons } from "../kit/shares";
import {
  checkShares,
  hasErrors,
  percentOf,
  roomFor,
  shareRules,
  sharesBody,
  sharesNow,
  unsettled,
  type ShareErrors,
  type ShareRow,
  type ShareRules,
} from "../model/shares";
import type { HouseCard, MaybeHidden, Member, Shares, TaskDetail } from "../model/types";
import { useTaskActions, useTaskForm } from "../queries/tasks";
import { FailedWith, useAuction } from "./AuctionLayout";
import { BannedBadge } from "./BannedBadge";
import { PickList } from "./form-parts";
import { PanelForm, PanelWaiting, useRefusals } from "./panel-form";

export type SharesDraft = { rows: ShareRow[]; reason: string };
/** Everything this form can be refused for is about the list as a whole. */
const NO_FIELDS = () => false;

/** The manager sets the whole list of helpers. It is in force at once, so the exact result is always in view. */
export function SharesForm({
  house,
  task,
  draft,
  set,
  before,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  draft: SharesDraft;
  set: (change: Partial<SharesDraft>) => void;
  before: ShareRow[];
  back: () => void;
}) {
  const { t, l, count, points } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { setShares } = useTaskActions(house.id);
  const { attempt, refused, show, clear, refuse } = useRefusals(NO_FIELDS);
  const [left, setLeft] = useState<string[]>([]);
  // Removing a row takes its button away, so the focus moves to where people are added.
  const people = useRef<HTMLButtonElement>(null);
  if (!form.data)
    return form.isPending ? (
      <PanelWaiting />
    ) : (
      <FailedWith error={form.error} onRetry={() => void form.refetch()} />
    );
  const rules = shareRules(form.data.settings);
  const { rows, reason } = draft;
  const pending = unsettled(task.shares);
  const problems = checkShares(rows, before, reason, rules, pending.length);
  // Too much given away is said while it happens; the rest waits until the person has finished with a field.
  const over = rows.reduce((sum, row) => sum + (percentOf(row.percent) ?? 0), 0) > 100 - rules.keep;
  const errors: ShareErrors = {
    rows: Object.fromEntries(
      Object.entries(problems.rows).filter(([id]) => attempt > 0 || left.includes(id)),
    ),
    people: problems.people,
    total: attempt || over ? problems.total : undefined,
    reason: attempt ? problems.reason : undefined,
  };
  const live = sharesNow(task.shares, rows);
  const amount = (n: number | null) =>
    n === null ? t("Points hidden", "النقاط مخفية") : points(n);
  const change = (next: Partial<SharesDraft>) => {
    clear();
    set(next);
  };
  const edit = (id: string, next: Partial<ShareRow>) =>
    change({ rows: rows.map((row) => (row.person.id === id ? { ...row, ...next } : row)) });
  return (
    <PanelForm
      title={t("Change shares", "تعديل الحصص")}
      submit={t("Save shares", "احفظ الحصص")}
      busyText={t("Saving", "جارٍ الحفظ")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (hasErrors(problems)) return show();
        try {
          const saved = await setShares.mutateAsync({
            taskId: task.id,
            body: sharesBody(rows, reason),
          });
          const { owner } = saved.shares;
          notify({
            title: t("Shares saved", "حُفظت الحصص"),
            body:
              owner && owner.points !== null
                ? t(
                    `${owner.person.name} keeps ${points(owner.points)}.`,
                    `يبقى لـ ${owner.person.name}: ${points(owner.points)}.`,
                  )
                : undefined,
            house,
          });
          back();
        } catch (error) {
          refuse(error);
          void form.refetch();
        }
      }}
    >
      <p>
        {task.shares.owner?.job
          ? t(
              "Keep accepted roles and shares unchanged. Include all pending helpers you want to invite again. New roles require acceptance.",
              "احتفظ بالأدوار والحصص المقبولة. ضيف أصحاب العروض المعلقة اللي عايز تدعوهم تاني. الأدوار الجديدة محتاجة موافقة.",
            )
          : t(
              "The new shares count at once, without an answer from the helpers. Everyone affected is told their exact points.",
              "تسري الحصص الجديدة فورًا دون انتظار رد المساعدين، ويصل إلى كل من يتأثر بها إشعار بنقاطه بدقة.",
            )}
      </p>
      {!task.shares.owner?.job && pending.length > 0 && (
        <p className="limit-note">
          {t(
            `Not settled yet: ${pending.map((one) => one.person.name).join(", ")}. Saving ends these offers. To give someone a share now, tick their name below.`,
            `حصص لم تُحسم بعد: ${pending.map((one) => one.person.name).join("، ")}. الحفظ ينهي هذه العروض. لمنح أحدهم حصة الآن، حدّد اسمه أدناه.`,
          )}
        </p>
      )}
      <Result shares={live} />
      {rows.length > 0 && (
        <ul className="share-rows">
          {rows.map((row, i) => (
            <Row
              key={row.person.id}
              row={row}
              room={roomFor(rows, i, rules)}
              points={amount(live.helpers[i]!.now!.points)}
              error={errors.rows[row.person.id] && l(errors.rows[row.person.id]!)}
              gone={!form.data.members.some((one) => one.id === row.person.id)}
              onLeave={() => {
                if (row.percent.trim()) setLeft((all) => [...new Set([...all, row.person.id])]);
              }}
              onChange={(next) => edit(row.person.id, next)}
              onRemove={() => {
                change({ rows: rows.filter((one) => one !== row) });
                people.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      {(errors.total || errors.people) && (
        <p className="field-error" role="alert" tabIndex={-1} data-invalid>
          {l((errors.people ?? errors.total)!)}
        </p>
      )}
      <People
        opener={people}
        rows={rows}
        rules={rules}
        members={form.data.members}
        owner={task.holder?.id}
        start={!rows.length}
        onChange={(next) => change({ rows: next })}
      />
      <p className="hint">
        {t(
          `${live.owner?.person.name ?? ""} keeps at least ${rules.keep}%.`,
          `يحتفظ ${live.owner?.person.name ?? ""} بنسبة ${rules.keep}% على الأقل.`,
        )}
        {rules.most !== null &&
          ` ${t(`This task can have up to ${count(rules.most, ["helper", "helpers"], ["", "", "", ""])}.`, `الحد الأقصى ${count(rules.most, ["", ""], ["مساعد واحد", "مساعدان", "مساعدين", "مساعدًا"])} لهذه المهمة.`)}`}
      </p>
      <Field
        label={t("Reason (required)", "السبب (إلزامي)")}
        error={errors.reason && l(errors.reason)}
        hint={t("Kept in the task's history.", "يُحفظ في سجل المهمة.")}
      >
        {(id, note) => (
          <textarea
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(errors.reason)}
            aria-required
            maxLength={1000}
            className="input"
            rows={2}
            dir="auto"
            value={reason}
            onChange={(event) => change({ reason: event.target.value })}
          />
        )}
      </Field>
    </PanelForm>
  );
}

/** What each person receives if this is saved, exact to the cent. */
function Result({ shares }: { shares: Shares<MaybeHidden> }) {
  const { t, points } = useText();
  const { owner } = shares;
  return (
    <div className="share-result">
      <Pennons low shares={shares} />
      {owner && (
        <p role="status">
          <bdi>{owner.person.name}</bdi>{" "}
          <b>
            {owner.points === null || shares.total === null
              ? t(`keeps ${owner.percent}%`, `يحتفظ بنسبة ${owner.percent}%`)
              : t(
                  `keeps ${owner.percent}%, ${points(owner.points)} of ${points(shares.total)}`,
                  `يحتفظ بنسبة ${owner.percent}%، أي ${points(owner.points)} من أصل ${points(shares.total)}`,
                )}
          </b>
        </p>
      )}
    </div>
  );
}

function Row({
  row,
  room,
  points,
  error,
  gone,
  onChange,
  onLeave,
  onRemove,
}: {
  row: ShareRow;
  room: number;
  points: string;
  error?: string;
  gone: boolean;
  onChange: (next: Partial<ShareRow>) => void;
  onLeave: () => void;
  onRemove: () => void;
}) {
  const { t } = useText();
  const { name } = row.person;
  return (
    <li role="group" aria-label={name}>
      <div className="share-who">
        <Face who={row.person} size={34} />
        <strong dir="auto">{name}</strong>
        {gone && <Badge tone="warn">{t("Left the house", "لم يعد في الدار")}</Badge>}
        <output>{percentOf(row.percent) === null ? "" : points}</output>
        <button
          type="button"
          className="icon"
          aria-label={t(`Remove ${name}`, `أزل ${name}`)}
          onClick={onRemove}
        >
          <Trash2 size={17} />
        </button>
      </div>
      <div className="share-fields">
        <Field
          label={t("Share, %", "الحصة %")}
          error={error}
          hint={t(`Up to ${room}%`, `حتى ${room}%`)}
        >
          {(id, note) => (
            <input
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(error)}
              aria-required
              className="input num"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={row.percent}
              onBlur={onLeave}
              onChange={(event) => onChange({ percent: event.target.value })}
            />
          )}
        </Field>
        <Field label={t("Their part (optional)", "دوره في العمل (اختياري)")}>
          {(id) => (
            <input
              id={id}
              className="input"
              dir="auto"
              maxLength={500}
              value={row.job}
              onChange={(event) => onChange({ job: event.target.value })}
            />
          )}
        </Field>
      </div>
    </li>
  );
}

/** Ticking a name adds an empty row, unticking takes it out. The holder is never a helper. */
function People({
  opener,
  rows,
  rules,
  members,
  owner,
  start,
  onChange,
}: {
  opener: RefObject<HTMLButtonElement | null>;
  rows: ShareRow[];
  rules: ShareRules;
  members: Member[];
  owner: string | undefined;
  start: boolean;
  onChange: (rows: ShareRow[]) => void;
}) {
  const { t, count } = useText();
  const [open, setOpen] = useState(start);
  const id = useId();
  const label = t("People who help", "المساعدون");
  const full = rules.most !== null && rows.length >= rules.most;
  const chosen = rows.map((row) => row.person.id);
  return (
    <div className="share-people">
      <button
        ref={opener}
        type="button"
        className="btn btn-plain"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Users size={16} />
        {open
          ? t("Hide the list", "أخفِ القائمة")
          : t("Add or remove people", "أضف أشخاصًا أو أزلهم")}
      </button>
      <div id={id} hidden={!open}>
        <PickList
          many
          label={label}
          value={chosen}
          search={t("Search people", "ابحث عن شخص")}
          none={t("Nobody else takes part in this house.", "لا يوجد مشاركون آخرون في هذه الدار.")}
          onChange={(next) =>
            onChange([
              ...rows.filter(
                (row) =>
                  next.includes(row.person.id) || !members.some((one) => one.id === row.person.id),
              ),
              ...members
                .filter((one) => next.includes(one.id) && !chosen.includes(one.id))
                .map((person) => ({ person, percent: "", job: "" })),
            ])
          }
          items={members
            .filter((one) => one.id !== owner)
            .map((one) => ({
              // Nobody gives themselves a part of the points. Someone who already helps keeps their place.
              id: one.id,
              name: one.name,
              face: <Face who={one} size={34} />,
              disabled: (full || one.is_you) && !chosen.includes(one.id),
              badge: one.banned && <BannedBadge />,
              sub:
                one.is_you && !chosen.includes(one.id)
                  ? t(
                      "This is you. Another manager or an admin has to give you a share.",
                      "هذا حسابك. يمنحك الحصة مدير آخر أو أحد المسؤولين.",
                    )
                  : count(
                      one.open_tasks,
                      ["open task", "open tasks"],
                      ["مهمة واحدة مفتوحة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"],
                    ),
            }))}
        />
        {full && (
          <p className="hint">
            {t(
              "The list is full. Untick someone to choose another person.",
              "اكتمل العدد. ألغِ تحديد أحدهم لاختيار شخص آخر.",
            )}
          </p>
        )}
      </div>
    </div>
  );
}
