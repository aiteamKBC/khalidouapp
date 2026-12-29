import { useText } from "../kit/i18n";
import { TriangleAlert } from "../kit/icons";
import {
  FIELD_NAMES,
  anyDeadline,
  checkTerms,
  kindOf,
  missingFields,
  termsBody,
} from "../model/auction-terms";
import { changeRule, rulesFor, type Draft, type ErrorField, type Rules } from "../model/task-form";
import type { HouseCard, TaskDetail } from "../model/types";
import { useSaveSettings } from "../queries/settings";
import { useAuctionActions, useTaskForm } from "../queries/tasks";
import { FailedWith, useAuction } from "./AuctionLayout";
import { PanelForm, PanelWaiting, useRefusals } from "./panel-form";
import { KindPicker, OfferFields } from "./kind-fields";
import { AudienceField, LengthField, NegotiableField, type RuleEditing } from "./terms-fields";

const ASKS: ErrorField[] = [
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

/** Publishing a task that already exists and that nobody holds. */
export function PublishForm({
  house,
  task,
  draft,
  set,
  rules,
  setRules,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  rules: Rules;
  setRules: (change: (now: Rules) => Rules) => void;
  back: () => void;
}) {
  const { t, l, date, dateTime } = useText();
  const { notify } = useAuction();
  const form = useTaskForm(house.id, task.id);
  const { publish } = useAuctionActions(task.id);
  const save = useSaveSettings();
  const { attempt, refused, show, clear, refuse } = useRefusals(
    (field) => ASKS.includes(field) || field.startsWith("part."),
  );
  if (!form.data)
    return form.isPending ? (
      <PanelWaiting />
    ) : (
      <FailedWith error={form.error} onRetry={() => void form.refetch()} />
    );
  const { settings, members } = form.data;
  const problems = () => checkTerms(draft, { settings, rules });
  const dated = anyDeadline(draft, settings, Boolean(task.deadline));
  // A lot cut from a larger task: that task already counts these units as given out.
  const fixed = Boolean(task.lot?.from) && task.lot?.units != null;
  const missing = missingFields(task, settings);
  const editing: RuleEditing = {
    rules,
    setRule: (key, value) => {
      clear();
      setRules((now) => changeRule(settings, now, key, value));
    },
    setScope: (key, scope) =>
      setRules((now) => (now[key] ? { ...now, [key]: { ...now[key], scope } } : now)),
  };
  const shared = {
    draft,
    set: (change: Partial<Draft>) => {
      clear();
      set(change);
    },
    errors: { ...(attempt ? problems() : {}), ...refused.errors },
    settings,
    ...editing,
  };
  const submit = async () => {
    clear();
    if (Object.keys(problems()).length) return show();
    try {
      const saved = await publish.mutateAsync(termsBody(draft, settings, rules, dated));
      const until = saved.auction && dateTime(saved.auction.closes_at);
      notify({
        title: t("Published", "نُشرت المهمة"),
        body: until
          ? t(
              `“${task.title}” is open for bids until ${until}.`,
              `«${task.title}» مفتوحة للعروض حتى ${until}.`,
            )
          : task.title,
        house,
      });
    } catch (error) {
      refuse(error);
      void form.refetch();
      return;
    }
    // This route takes terms only, so a new house default is saved on its own once the auction is out.
    const forHouse = rulesFor(rules, "house");
    if (Object.keys(forHouse).length)
      try {
        await save.mutateAsync({ level: "house", owner_id: house.id, set: forHouse, clear: [] });
      } catch {
        notify({
          bad: true,
          house,
          title: t("The house default was not changed", "لم يتغيّر إعداد الدار"),
          body: t(
            "The task is published. Change the default in the house settings.",
            "نُشرت المهمة. غيّر الإعداد من صفحة إعدادات الدار.",
          ),
        });
      }
    back();
  };
  return (
    <PanelForm
      title={t("Publish for bids", "انشرها للعروض")}
      submit={t("Publish", "انشر المزاد")}
      busyText={t("Publishing", "جارٍ النشر")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={submit}
    >
      {missing.length > 0 && (
        <p className="limit-note">
          <TriangleAlert size={16} />
          <span>
            {t(
              `This house requires more before a task is published: ${missing.map((field) => l(FIELD_NAMES[field])).join(", ")}. Add it to the task first.`,
              `تتطلب هذه الدار إكمال ما يلي قبل النشر: ${missing.map((field) => l(FIELD_NAMES[field])).join("، ")}. أضفه إلى المهمة أولًا.`,
            )}
          </span>
        </p>
      )}
      {!(fixed && task.lot?.units === 1) && <KindPicker {...shared} />}
      <OfferFields key={kindOf(draft, settings)} {...shared} fixed={fixed} />
      <LengthField {...shared} deadline={task.deadline} />
      <AudienceField {...shared} house={house} members={members} />
      {dated ? (
        <div className="field">
          <span className="group-label">
            {task.deadline
              ? t(`Deadline: ${date(task.deadline)}`, `موعد التسليم: ${date(task.deadline)}`)
              : t("Dates", "المواعيد")}
          </span>
          <NegotiableField settings={settings} {...editing} />
        </div>
      ) : (
        <p className="hint">
          {t(
            "This task has no deadline. Add one with Edit if bidders should see a date.",
            "لا يوجد موعد تسليم لهذه المهمة. أضفه من «تعديل» إذا أردت أن يظهر للمتقدمين.",
          )}
        </p>
      )}
    </PanelForm>
  );
}
