import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Pencil, Repeat2 } from "../kit/icons";
import { Badge, Button, Choice, Popup, Skeleton } from "../kit/kit";
import { Standard, Veil } from "../kit/routines";
import { explain } from "../model/messages";
import {
  MEASURES,
  firstMeasure,
  hidesPoints,
  measuresOf,
  nameProblem,
  opensOn,
  routineName,
  type Measure,
} from "../model/routines";
import type { Name, RoutineDetail } from "../model/types";
import { useRoutine, useUpdateRoutine } from "../queries/routines";
import { Ask } from "./Ask";
import { LanguageButton, PageFailed, PanelNotices, useAuction } from "./AuctionLayout";
import { PanelForm, useRefusals } from "./panel-form";
import { RoutineName } from "./routine-parts";
import { EveryVersion, OneVersion, Together } from "./routine-results";

/** One routine task: its versions in order, one of them beside the average, and all of them together. */
export function RoutinePage({ routineId }: { routineId: string }) {
  const { t, l, count } = useText();
  const query = useRoutine(routineId);
  const routine = query.data;
  const total = routine?.versions.length ?? 0;
  return (
    <div className="page page-routine" aria-busy={query.isPending}>
      <Bar
        house={routine?.house}
        title={routine ? l(routine.name) : t("Routine task", "مهمة متكررة")}
        fact={
          routine && (
            <>
              <bdi>{l(routine.house.name)}</bdi>
              {t(", ", "، ")}
              {count(total, ["version", "versions"], ["نسخة واحدة", "نسختان", "نسخ", "نسخة"])}
            </>
          )
        }
        back={
          routine ? (
            <Link
              to="/auction-houses/$houseId/routines"
              params={{ houseId: routine.house.id }}
              className="btn btn-quiet back"
            >
              <ChevronLeft size={18} />
              <span>{t("Routine tasks", "المهام المتكررة")}</span>
            </Link>
          ) : (
            <Link to="/auction-houses" className="btn btn-quiet back">
              <ChevronLeft size={18} />
              <span>{t("Houses", "الدور")}</span>
            </Link>
          )
        }
      >
        {routine && !routine.active && <Badge>{t("Stopped", "متوقفة")}</Badge>}
        {routine?.active && routine.can.publish && (
          <Link
            to="/auction-houses/routines/$routineId/publish"
            params={{ routineId }}
            className="btn btn-solid"
          >
            <Repeat2 size={17} />
            {t(`Publish version ${routine.next_number}`, `انشر النسخة ${routine.next_number}`)}
          </Link>
        )}
        <LanguageButton />
      </Bar>
      {routine ? (
        <Results routine={routine} />
      ) : query.isPending ? (
        <Waiting />
      ) : (
        <PageFailed error={query.error} onRetry={() => void query.refetch()} />
      )}
    </div>
  );
}

function Results({ routine }: { routine: RoutineDetail }) {
  const { t, l } = useText();
  const [wanted, setMeasure] = useState<Measure | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const measures = measuresOf(routine);
  const measure = wanted && measures.includes(wanted) ? wanted : firstMeasure(routine);
  const one =
    routine.versions.find((it) => it.number === picked) ??
    routine.versions.find((it) => it.number === opensOn(routine.versions));
  const before = one && routine.versions[routine.versions.indexOf(one) - 1];
  if (!one)
    return (
      <p className="hint mid">
        {t("This routine task has no versions yet.", "لا توجد نسخ لهذه المهمة المتكررة بعد.")}
      </p>
    );
  return (
    <>
      {routine.schedule && (
        <div className="execution-plan">
          <strong>
            {t("Automatic publishing", "النشر التلقائي")} ·{" "}
            {routine.schedule.frequency === "daily"
              ? t("Daily", "يومي")
              : routine.schedule.frequency === "weekly"
                ? t("Weekly", "أسبوعي")
                : t("Monthly", "شهري")}
          </strong>
          {routine.schedule.status === "needs_review" ? (
            t(
              "Paused. Check access, capacity and rules before publishing again.",
              "متوقف. راجع الصلاحيات وحمل الفريق والقواعد قبل النشر.",
            )
          ) : !routine.active ? (
            t("Paused", "متوقف")
          ) : routine.schedule.next ? (
            <span>
              {t("Next", "التالي")} {routine.schedule.next} · 09:00{" "}
              {t("Cairo, until", "بتوقيت القاهرة حتى")} {routine.schedule.until}
            </span>
          ) : (
            t("Schedule ended", "انتهى الجدول")
          )}
          {routine.schedule.status === "unfinished" && (
            <small>
              {t("Skipped while the previous version is open.", "تم تخطي النشر لوجود نسخة مفتوحة.")}
            </small>
          )}
        </div>
      )}
      {hidesPoints(routine) && <Veil routine />}
      <section
        className="raised standard-stage"
        aria-label={t("Versions in order", "النسخ بالترتيب")}
      >
        <div className="routine-head">
          <span aria-hidden="true">{t("Length shows", "الطول يمثل")}</span>
          <Choice
            label={t("Length shows", "الطول يمثل")}
            value={measure}
            onChange={setMeasure}
            options={measures.map((it) => ({ value: it, label: l(MEASURES[it]) }))}
          />
        </div>
        <Standard
          routine={routine}
          measure={measure}
          picked={one.number}
          onPick={setPicked}
          next={
            routine.active && routine.can.publish
              ? (inside) => (
                  <Link
                    to="/auction-houses/routines/$routineId/publish"
                    params={{ routineId: routine.id }}
                  >
                    {inside}
                  </Link>
                )
              : undefined
          }
        />
      </section>
      <div className="routine-pair">
        <OneVersion routine={routine} version={one} before={before} measures={measures} />
        <Together routine={routine} />
      </div>
      <EveryVersion routine={routine} measures={measures} picked={one.number} onPick={setPicked} />
      {routine.can.edit && <Manage routine={routine} />}
    </>
  );
}

/** Its name, and whether it keeps coming back. */
function Manage({ routine }: { routine: RoutineDetail }) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const update = useUpdateRoutine(routine.id);
  const [open, setOpen] = useState<"rename" | "stop" | null>(null);
  const { house } = routine;
  const turn = async (active: boolean) => {
    setOpen(null);
    if (update.isPending) return;
    try {
      await update.mutateAsync({ active });
      notify(
        active
          ? {
              title: t("Repeating again", "عادت للتكرار"),
              body: t("You can publish new versions.", "يمكنك نشر نسخ جديدة."),
              house,
            }
          : {
              title: t("Repeating stopped", "توقف التكرار"),
              body: t(
                "All results stay here. You can start again later.",
                "تبقى كل النتائج هنا، ويمكنك الاستئناف لاحقًا.",
              ),
              house,
            },
      );
    } catch (error) {
      notify({
        bad: true,
        title: active
          ? t("It was not started again", "لم يُستأنف التكرار")
          : t("It was not stopped", "لم يتوقف التكرار"),
        body: l(explain(error)),
        house,
      });
    }
  };
  return (
    <section className="routine-end" aria-label={t("Manage this routine", "إدارة المهمة المتكررة")}>
      <Button icon={<Pencil size={16} />} onClick={() => setOpen("rename")}>
        {t("Rename", "إعادة تسمية")}
      </Button>
      {routine.active ? (
        <Button kind="quiet" aria-disabled={update.isPending} onClick={() => setOpen("stop")}>
          {t("Stop repeating this task", "أوقف تكرار هذه المهمة")}
        </Button>
      ) : (
        <Button
          icon={<Repeat2 size={17} />}
          aria-disabled={update.isPending}
          onClick={() => void turn(true)}
        >
          {t("Start repeating again", "استأنف التكرار")}
        </Button>
      )}
      {open === "stop" && (
        <Ask
          title={t("Stop repeating this task?", "هل توقف تكرار هذه المهمة؟")}
          body={t(
            "No new versions can be published. Versions already published carry on, and all results stay here. You can start again later.",
            "لن يمكن نشر نسخ جديدة. تستمر النسخ المنشورة وتبقى كل النتائج هنا، ويمكنك الاستئناف لاحقًا.",
          )}
          confirm={t("Stop repeating", "أوقف التكرار")}
          cancel={t("Keep repeating", "أبقِ التكرار")}
          onConfirm={() => void turn(false)}
          onCancel={() => setOpen(null)}
        />
      )}
      {open === "rename" && (
        <Popup
          narrow
          title={t("Rename the routine", "إعادة تسمية المهمة المتكررة")}
          house={house}
          onClose={() => setOpen(null)}
        >
          <Rename
            routine={routine}
            save={(name) => update.mutateAsync({ name })}
            close={() => setOpen(null)}
          />
          <PanelNotices />
        </Popup>
      )}
    </section>
  );
}

function Rename({
  routine,
  save,
  close,
}: {
  routine: RoutineDetail;
  save: (name: Name) => Promise<unknown>;
  close: () => void;
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const [name, setName] = useState<Name>(routine.name);
  const { attempt, refused, show, clear, refuse } = useRefusals(() => false);
  const problem = nameProblem(name);
  return (
    <PanelForm
      title={t("One name for every version", "اسم واحد لكل النسخ")}
      submit={t("Save name", "احفظ الاسم")}
      busyText={t("Saving", "جارٍ الحفظ")}
      attempt={attempt}
      error={refused.general}
      back={close}
      onSubmit={async () => {
        clear();
        if (problem) return show();
        const next = routineName(name, "");
        try {
          await save(next);
          notify({ title: t("Name saved", "حُفظ الاسم"), body: l(next), house: routine.house });
          close();
        } catch (error) {
          refuse(error);
        }
      }}
    >
      <RoutineName
        value={name}
        error={attempt ? (problem ?? undefined) : undefined}
        onChange={(next) => {
          clear();
          setName(next);
        }}
      />
    </PanelForm>
  );
}

function Waiting() {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the versions", "جارٍ تحميل النسخ")}
      </p>
      <div aria-hidden="true" className="raised standard-stage">
        <Skeleton style={{ width: 380, maxWidth: "100%", height: 44, justifySelf: "center" }} />
        <Skeleton style={{ height: 300 }} />
      </div>
      <div aria-hidden="true" className="routine-pair">
        <Skeleton style={{ height: 380, borderRadius: 20 }} />
        <Skeleton style={{ height: 380, borderRadius: 20 }} />
      </div>
    </>
  );
}
