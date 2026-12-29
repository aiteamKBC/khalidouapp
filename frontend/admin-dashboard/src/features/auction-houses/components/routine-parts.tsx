import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Repeat2, TriangleAlert, Undo2 } from "../kit/icons";
import { NameInputs } from "../kit/kit";
import { figure } from "../kit/lots";
import { Veil, useShown, useVersion } from "../kit/routines";
import type { Edited, Undo } from "../model/next-version";
import { aboutRoutine } from "../model/messages";
import { nameProblem, routineName } from "../model/routines";
import type { HouseCard, Name, RoutineNext, RoutineRef, TaskDetail } from "../model/types";
import { useMakeRoutine } from "../queries/routines";
import { useAuction } from "./AuctionLayout";
import { Group } from "./form-parts";
import { PanelForm, useRefusals } from "./panel-form";

/** In the pop-up of a task: which version it is, with the way to all of them. */
export function RoutineLine({ routine }: { routine: RoutineRef }) {
  const { t, l } = useText();
  const version = useVersion();
  return (
    <p className="routine-line">
      <span className="version-mark">
        <Repeat2 size={16} />
        {version(routine.number)}
      </span>
      <Link
        to="/auction-houses/routines/$routineId"
        params={{ routineId: routine.id }}
        aria-label={t(`${l(routine.name)}: see all versions`, `${l(routine.name)}: عرض كل النسخ`)}
      >
        <bdi>{l(routine.name)}</bdi>
      </Link>
    </p>
  );
}

/** One name for every version, in either language or both. `title`: what an empty name follows. */
export function RoutineName({
  value,
  onChange,
  error,
  title,
}: {
  value: Name;
  onChange: (value: Name) => void;
  error?: Name;
  title?: string;
}) {
  const { t, l } = useText();
  const label = t("Name of the routine", "اسم المهمة المتكررة");
  return (
    <Group
      label={label}
      error={error && l(error)}
      hint={
        title === undefined
          ? t("It stays the same for every version.", "يبقى نفسه لكل النسخ.")
          : t(
              "It stays the same for every version. Leave it empty to use the task's title.",
              "يبقى نفسه لكل النسخ. اتركه فارغًا لاستخدام عنوان المهمة.",
            )
      }
    >
      <NameInputs label={label} value={value} invalid={Boolean(error)} onChange={onChange} />
    </Group>
  );
}

/** Turns a task that already exists into version 1. It takes the place of the task in its pop-up. */
export function MakeRoutineForm({
  house,
  task,
  name,
  setName,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  name: Name;
  setName: (name: Name) => void;
  back: () => void;
}) {
  const { t } = useText();
  const { notify } = useAuction();
  const make = useMakeRoutine(task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals(() => false);
  const problem = nameProblem(name, task.title);
  return (
    <PanelForm
      title={t("Make it a routine", "اجعلها متكررة")}
      submit={t("Make it a routine", "اجعلها متكررة")}
      busyText={t("Saving", "جارٍ الحفظ")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (problem) return show();
        try {
          await make.mutateAsync({ name: routineName(name, task.title) });
          notify({
            title: t("Now a routine", "أصبحت متكررة"),
            body: t("This task is version 1.", "هذه المهمة هي النسخة 1."),
            house,
          });
          back();
        } catch (error) {
          refuse(aboutRoutine(error));
        }
      }}
    >
      <p>
        {t(
          "This task becomes version 1 and carries on as it is. You can then publish it again whenever you need it.",
          "تصبح هذه المهمة النسخة 1 وتستمر كما هي. ثم يمكنك نشرها من جديد كلما احتجت إليها.",
        )}
      </p>
      <RoutineName
        value={name}
        title={task.title}
        error={attempt ? (problem ?? undefined) : undefined}
        onChange={(next) => {
          clear();
          setName(next);
        }}
      />
    </PanelForm>
  );
}

/* ---------- publishing it again ---------- */

/** Why the next version has to wait, when the house asks for the last one to be finished first. */
export const waitsFor = (next: Pick<RoutineNext, "overlap" | "unfinished">) =>
  next.overlap === "block" ? next.unfinished : null;

/** Above the form: where the values came from, and only what is different this time. */
export function Copied({
  next,
  edited,
  onUndo,
}: {
  next: RoutineNext;
  edited: Edited[];
  onUndo: (undo: Undo) => void;
}) {
  const { t, l } = useText();
  const shown = useShown();
  const { unfinished } = next;
  const from = next.from.number;
  return (
    <section
      className="copied"
      aria-label={t(`Copied from version ${from}`, `منسوخة من النسخة ${from}`)}
    >
      <Repeat2 size={24} />
      <div>
        <strong>{t(`Copied from version ${from}`, `منسوخة من النسخة ${from}`)}</strong>
        {unfinished && (
          <p className={waitsFor(next) ? "ink-bad" : "ink-warn"}>
            <TriangleAlert size={16} />{" "}
            {waitsFor(next)
              ? t(
                  `Version ${unfinished.number} is not finished. This house publishes the next one after the last is accepted.`,
                  `لم تكتمل النسخة ${unfinished.number}. لا تنشر هذه الدار نسخة جديدة قبل قبول السابقة.`,
                )
              : t(
                  `Version ${unfinished.number} is not finished yet. You can still publish the next one.`,
                  `لم تكتمل النسخة ${unfinished.number} بعد. يمكنك نشر التالية رغم ذلك.`,
                )}
          </p>
        )}
        <p role="status">
          {edited.length
            ? t("Different this time:", "المختلف هذه المرة:")
            : waitsFor(next)
              ? t(
                  "Accept or close it first. Then this page publishes the new version.",
                  "اقبلها أو أغلقها أولًا، ثم انشر النسخة الجديدة من هذه الصفحة.",
                )
              : t(
                  "Publish it as it is, or change anything below. Earlier versions keep their own settings.",
                  "انشرها كما هي أو عدّل ما تشاء أدناه. تحتفظ النسخ السابقة بإعداداتها.",
                )}
        </p>
        {edited.length > 0 && (
          <ul>
            {edited.map((one) => (
              <li key={one.key}>
                <span>{l(one.name)}</span>
                <span dir="auto">
                  {one.to?.as === "changed" ? (
                    <strong>{shown(one.to)}</strong>
                  ) : (
                    <>
                      <s>{shown(one.from)}</s> <strong>{shown(one.to)}</strong>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => onUndo(one.undo)}
                  aria-label={t(`Put back: ${one.name.en}`, `أعدها كما كانت: ${one.name.ar}`)}
                >
                  <Undo2 size={15} className="flip" />
                  {t("Put back", "أعدها")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Beside the range: what earlier versions really cost, so it can be set with open eyes. */
export function LastTimes({ next }: { next: RoutineNext }) {
  const { t } = useText();
  const version = useVersion();
  if (next.points_hidden) return <Veil routine />;
  if (!next.last_points.length) return null;
  const title = t("What it cost before", "كم كلّفت من قبل");
  return (
    <section className="last-times" aria-label={title}>
      <h3>{title}</h3>
      <ul>
        {next.last_points.map((one) => (
          <li key={one.number}>
            <span>{version(one.number)}</span>
            <b className="num">{figure(one.unit_points ?? one.points)}</b>
            <span>
              {one.unit_points !== null ? t("points each", "نقطة للوحدة") : t("points", "نقطة")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
