import { useState } from "react";
import { useText } from "../kit/i18n";
import { CalendarDays, Repeat2, Send } from "../kit/icons";
import { Button } from "../kit/kit";
import { figure } from "../kit/lots";
import type { OwnVersion, RoutineRef } from "../model/types";
import { newestVersions, tookDays, versionName } from "../model/work";
import "./employee.css";

const SHOWN = 4;

/** On a card or an auction: which version of a routine task this is. */
export function VersionMark({ routine }: { routine: RoutineRef | null }) {
  const { l } = useText();
  return (
    routine && (
      <span className="version-mark">
        <Repeat2 size={15} />
        {l(versionName(routine.number))}
      </span>
    )
  );
}

/** Work somebody asked for, told apart from what an auction or a manager handed out. */
export function RequestedMark({ requested }: { requested: boolean }) {
  const { t } = useText();
  return (
    requested && (
      <span className="version-mark">
        <Send size={14} />
        {t("Requested", "بطلب من الموظف")}
      </span>
    )
  );
}

/** The same as one of a task's facts. The routine's own name only where the task is called something else. */
export function VersionFact({ routine, title }: { routine: RoutineRef | null; title: string }) {
  const { t, l } = useText();
  if (!routine) return null;
  const name = l(routine.name);
  return (
    <div>
      <dt>{t("Routine task", "مهمة متكررة")}</dt>
      <dd>
        <VersionMark routine={routine} />
        {name !== title && <small dir="auto">{name}</small>}
      </dd>
    </div>
  );
}

/** What the bidder got for earlier versions of this task. Their own results only, and nothing when there are none. */
export function MyVersions({ versions }: { versions: OwnVersion[] }) {
  const { t, l, day } = useText();
  const [all, setAll] = useState(false);
  if (!versions.length) return null;
  const list = newestVersions(versions);
  return (
    <div
      className="my-versions"
      role="group"
      aria-label={t("You worked on this task before", "سبق أن عملت على هذه المهمة")}
    >
      <h2>
        <Repeat2 size={18} />
        {t("You worked on this task before", "سبق أن عملت على هذه المهمة")}
      </h2>
      <ul>
        {(all ? list : list.slice(0, SHOWN)).map((one) => (
          <li key={one.number}>
            <strong>{l(versionName(one.number))}</strong>
            <span className="my-version-points">
              <b className="num">{figure(one.points)}</b>{" "}
              {t(one.points === 1 ? "point" : "points", "نقطة")}
            </span>
            {one.units !== null && (
              <small>{t(`Quantity ${figure(one.units)}`, `الكمية ${figure(one.units)}`)}</small>
            )}
            {one.days !== null && <small>{l(tookDays(one.days))}</small>}
            <small>
              <CalendarDays size={14} />
              <span className="sr">{t("Accepted ", "قُبلت ")}</span>
              {day(one.accepted_at)}
            </small>
          </li>
        ))}
      </ul>
      {!all && list.length > SHOWN && (
        <Button kind="quiet" onClick={() => setAll(true)}>
          {t(`Show all ${list.length}`, `عرض الكل (${list.length})`)}
        </Button>
      )}
      <p className="hint">
        {t(
          "These are your own results. Other people's are never shown.",
          "هذه نتائجك أنت، ولا تُعرض نتائج الآخرين أبدًا.",
        )}
      </p>
    </div>
  );
}
