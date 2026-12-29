import { useState, type ReactNode } from "react";
import { asDay, useText } from "../kit/i18n";
import { Plus } from "../kit/icons";
import { Button, Crest, Choice, Face, Field, Switch, useNow } from "../kit/kit";
import {
  MAX_HOURS,
  audienceOf,
  lengthChoices,
  lengthOf,
  negotiableOf,
  usesPoints,
} from "../model/auction-terms";
import { HOUR } from "../model/compare";
import {
  ruleValue,
  toNumber,
  type FormSettings,
  type RuleKey,
  type Rules,
  type Scope,
} from "../model/task-form";
import type { HouseCard, Member, SettingValue } from "../model/types";
import { useDirectory } from "../queries/houses";
import { BannedBadge } from "./BannedBadge";
import { Group, Layer, PickList } from "./form-parts";
import { Steps } from "./settings/controls";
import type { FieldsProps } from "./task-fields";

/** Changing a house rule while filling a form: for this task, or as the new house default. */
export type RuleEditing = {
  rules: Rules;
  setRule: (key: RuleKey, value: SettingValue) => void;
  /** None where a change can only be for this task. */ setScope?: (
    key: RuleKey,
    scope: Scope,
  ) => void;
};
export type TermsProps = Omit<FieldsProps, "rules"> & RuleEditing;

export function RuleLayer({
  of: key,
  rules,
  settings,
  setRule,
  setScope,
  onUndo,
}: RuleEditing & { of: RuleKey; settings: FormSettings; onUndo?: () => void }) {
  const changed = rules[key];
  if (!changed) return null;
  return (
    <Layer
      scope={changed.scope}
      onScope={setScope && ((scope) => setScope(key, scope))}
      onUndo={() => {
        setRule(key, settings[key] ?? null);
        onUndo?.();
      }}
    />
  );
}

/** The limits a bid has to stay inside. A house may turn either one off. */
export function PointsFields({
  draft,
  set,
  errors,
  settings,
}: Pick<FieldsProps, "draft" | "set" | "errors" | "settings">) {
  const { t, l } = useText();
  const half = settings["points.precision"] === "half";
  const kind = half
    ? t("Whole or half points", "نقاط صحيحة أو أنصافها")
    : t("Whole points", "نقاط صحيحة");
  const input = (key: "min" | "max", label: string) => (
    <Field
      label={t(`${label} (required)`, `${label} (إلزامي)`)}
      error={errors[key] && l(errors[key])}
      hint={kind}
    >
      {(id, note) => (
        <input
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(errors[key])}
          aria-required
          className="input num input-count"
          inputMode={half ? "decimal" : "numeric"}
          autoComplete="off"
          value={draft[key]}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      )}
    </Field>
  );
  const low = usesPoints(settings, "minimum"),
    high = usesPoints(settings, "maximum");
  if (!low && !high)
    return (
      <p className="hint">
        {t(
          "This house sets no limits, so people may ask for any number of points.",
          "لا تضع هذه الدار حدودًا، فيمكن طلب أي عدد من النقاط.",
        )}
      </p>
    );
  return (
    <>
      <div className="pair">
        {low && input("min", t("Minimum points", "الحد الأدنى للنقاط"))}
        {high && input("max", t("Maximum points", "الحد الأقصى للنقاط"))}
      </div>
      <p className="hint">
        {t(
          "People see these limits and bid inside them.",
          "تظهر هذه الحدود للمتقدمين، ولا يُقبل عرض خارجها.",
        )}
      </p>
    </>
  );
}

export function LengthField({
  draft,
  set,
  errors,
  settings,
  deadline,
  ...editing
}: TermsProps & { deadline: string | null }) {
  const { t, l, count, dateTime } = useText();
  const now = useNow(30_000);
  const { rules, setRule } = editing;
  const label = t("Auction length", "مدة المزاد");
  const hours = lengthOf(draft, settings, rules);
  const chosen = ruleValue(settings, rules, "auction.length_hours");
  const closes = hours === null ? null : new Date(now + hours * HOUR);
  const early = closes && deadline && asDay(deadline).getTime() + 24 * HOUR <= closes.getTime();
  const type = (text: string) => {
    set({ lengthText: text });
    const typed = toNumber(text);
    if (typed !== null && Number.isInteger(typed) && typed >= 1 && typed <= MAX_HOURS)
      setRule("auction.length_hours", typed);
  };
  return (
    <>
      <Group
        label={label}
        error={errors.length && l(errors.length)}
        hint={
          closes &&
          t(
            `Published now, it closes ${dateTime(closes)}.`,
            `إذا نُشر الآن فسيُغلق في ${dateTime(closes)}.`,
          )
        }
      >
        <Choice
          label={label}
          value={draft.lengthText === null ? String(chosen) : "other"}
          onChange={(value) => {
            if (value === "other") return set({ lengthText: String(chosen ?? "") });
            set({ lengthText: null });
            setRule("auction.length_hours", Number(value));
          }}
          options={[
            ...lengthChoices(settings).map((n) => ({
              value: String(n),
              label: count(n, ["hour", "hours"], ["ساعة واحدة", "ساعتان", "ساعات", "ساعة"]),
            })),
            { value: "other", label: t("Other", "مدة أخرى") },
          ]}
        />
        {draft.lengthText !== null && (
          <label className="inline-number">
            <input
              className="input num input-count"
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={Boolean(errors.length)}
              aria-label={t("Hours", "عدد الساعات")}
              value={draft.lengthText}
              onChange={(e) => type(e.target.value)}
            />
            {t("hours", "ساعة")}
          </label>
        )}
      </Group>
      {early && (
        <p className="limit-note" role="status">
          {t(
            "The deadline comes before the auction closes. Shorten the auction or move the deadline.",
            "موعد التسليم يسبق إغلاق المزاد. قصّر مدة المزاد أو أخّر الموعد.",
          )}
        </p>
      )}
      <RuleLayer
        of="auction.length_hours"
        settings={settings}
        {...editing}
        onUndo={() => set({ lengthText: null })}
      />
    </>
  );
}

export function AudienceField({
  draft,
  set,
  errors,
  settings,
  house,
  members,
  ...editing
}: TermsProps & { house: HouseCard; members: Member[] }) {
  const { t, l, count } = useText();
  const { rules, setRule } = editing;
  const audience = audienceOf(settings, rules);
  // A house open to everyone lists no teams of its own.
  const directory = useDirectory(house.everyone && audience === "teams");
  const teams = house.everyone ? (directory.data?.teams ?? []) : house.teams;
  const people = (n: number) =>
    count(n, ["person", "people"], ["شخص واحد", "شخصان", "أشخاص", "شخصًا"]);
  const label = t("Who may bid", "من يحق له التقديم");
  const chosenTeams = t("Chosen teams", "الفرق المختارة"),
    chosenPeople = t("Chosen people", "الأشخاص المختارون");
  const change = (value: string) => {
    set({});
    setRule("auction.audience", value);
  };
  return (
    <>
      <Group
        label={label}
        error={errors.audience && l(errors.audience)}
        hint={
          audience === "house"
            ? t(`${people(members.length)} can bid.`, `يمكن التقديم لـ ${people(members.length)}.`)
            : audience === "people" && draft.employeeIds.length
              ? t(
                  `${people(draft.employeeIds.length)} can bid.`,
                  `يمكن التقديم لـ ${people(draft.employeeIds.length)}.`,
                )
              : undefined
        }
      >
        <Choice
          label={label}
          value={audience}
          onChange={change}
          options={[
            { value: "house", label: t("Everyone in the house", "كل أعضاء الدار") },
            { value: "teams", label: t("Chosen teams", "فرق محددة") },
            { value: "people", label: t("Chosen people", "أشخاص محددون") },
          ]}
        />
        {audience === "teams" &&
          (house.everyone && directory.isPending ? (
            <p className="pick-none" role="status">
              {t("Loading the teams", "جارٍ تحميل الفرق")}
            </p>
          ) : house.everyone && directory.isError ? (
            <p className="pick-none" role="alert">
              {t(
                "The teams could not be loaded. Choose people instead, or reload the page.",
                "تعذّر تحميل الفرق. اختر أشخاصًا بدلًا منها أو أعد تحميل الصفحة.",
              )}
            </p>
          ) : (
            <PickList
              many
              label={chosenTeams}
              value={draft.teamIds}
              onChange={(teamIds) => set({ teamIds })}
              search={t("Search teams", "ابحث عن فريق")}
              none={t(
                "This house has no teams yet. Add one in the house settings.",
                "لا توجد فرق في هذه الدار بعد. أضف فريقًا من إعدادات الدار.",
              )}
              items={teams.map((team) => ({
                id: team.id,
                name: team.name,
                sub: people(team.member_count),
                face: (
                  <Crest house={{ everyone: false, teams: [team] }} size={26} rim="transparent" />
                ),
              }))}
            />
          ))}
        {audience === "people" && (
          <PickList
            many
            label={chosenPeople}
            value={draft.employeeIds}
            onChange={(employeeIds) => set({ employeeIds })}
            search={t("Search people", "ابحث عن شخص")}
            none={t(
              "Nobody takes part in this house yet. Add a team with members in the house settings.",
              "لا يوجد مشاركون في هذه الدار بعد. أضف فريقًا به أعضاء من إعدادات الدار.",
            )}
            items={members.map((member) => ({
              id: member.id,
              name: member.name,
              face: <Face who={member} size={34} />,
              ...(member.banned
                ? {
                    sub: t(
                      "Cannot bid until an admin lifts the ban",
                      "لا يستطيع التقديم حتى يرفع أحد المسؤولين الحظر",
                    ),
                    badge: <BannedBadge />,
                  }
                : {}),
            }))}
          />
        )}
      </Group>
      <RuleLayer of="auction.audience" settings={settings} {...editing} />
    </>
  );
}

/** The people who accept this task before the manager, who is always last. Everyone who can be named is read
 *  only when somebody changes the list or a name in it has to be shown. */
export function AcceptanceField({
  settings,
  ...editing
}: RuleEditing & { settings: FormSettings }): ReactNode {
  const { t } = useText();
  const [editingList, setEditingList] = useState(false);
  const found = ruleValue(settings, editing.rules, "acceptance.steps");
  const steps = Array.isArray(found) ? (found as string[]) : [];
  const directory = useDirectory(editingList || steps.length > 0);
  return (
    <>
      <p className="hint">
        {steps.length
          ? t(
              "Each person accepts in turn. The points are posted after the last one.",
              "يقبل كل شخص في دوره، وتُسجَّل النقاط بعد القبول الأخير.",
            )
          : t(
              "A house manager accepts the work and the points are posted.",
              "يقبل أحد مديري الدار العمل ثم تُسجَّل النقاط.",
            )}
      </p>
      {directory.isError ? (
        <p className="field-error" role="alert">
          {t("The list of people could not be loaded.", "تعذّر تحميل قائمة الأشخاص.")}{" "}
          <Button kind="quiet" onClick={() => void directory.refetch()}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      ) : editingList || steps.length > 0 ? (
        <Steps
          value={steps}
          directory={directory.data}
          onChange={(next) => editing.setRule("acceptance.steps", next)}
        />
      ) : (
        <Button icon={<Plus size={16} />} onClick={() => setEditingList(true)}>
          {t("Add someone before the manager", "أضف شخصًا قبل المدير")}
        </Button>
      )}
      <RuleLayer of="acceptance.steps" settings={settings} {...editing} />
    </>
  );
}

/** Only with a deadline: without one there is nothing to negotiate. */
export function NegotiableField({
  settings,
  ...editing
}: RuleEditing & { settings: FormSettings }): ReactNode {
  const { t } = useText();
  return (
    <>
      <Switch
        on={negotiableOf(settings, editing.rules)}
        onChange={(on) => editing.setRule("deadline.negotiable", on)}
        label={t("Bidders may propose another date", "يمكن للمتقدمين اقتراح موعد آخر")}
      />
      <RuleLayer of="deadline.negotiable" settings={settings} {...editing} />
    </>
  );
}
