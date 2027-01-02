import { useState } from "react";
import { Modes, SplitEditor } from "../kit/Execution";
import { useText } from "../kit/i18n";
import { complete, type Crew } from "../model/plan";
import { explainWork } from "../model/handing-in";
import type { EmployeeClient, ShareBoard } from "../model/types";

type Props = {
  board: ShareBoard;
  client: EmployeeClient;
  refresh: () => void;
  done: (team: boolean) => void;
};

/** A single confirmation binds the split to the total and answers the lead saw. */
export function LeadPlan({ board, client, refresh, done }: Props) {
  const { t, l } = useText();
  const { shares, rules, choice } = board;
  const { owner, total } = shares;
  const declined = shares.helpers.filter((line) => line.offer?.state === "declined");
  const active = shares.helpers.filter((line) => !declined.includes(line));
  const locked = new Set(
    active
      .filter((line) => line.now || line.offer?.state === "approval")
      .map((line) => line.person.id),
  );
  const [team, setTeam] = useState(active.length > 0);
  const [crew, setCrew] = useState<Crew>(() => ({
    lead_job: owner?.job ?? "",
    members: active.map((line) => {
      const terms = (line.now ?? line.offer)!;
      return { employee_id: line.person.id, percent: terms.percent, job: terms.job ?? "" };
    }),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!choice || !owner) return null;
  const keep = Math.max(1, rules.keep_percent);
  const max = Math.min(20, rules.max_people ?? 20);
  const valid = !team || complete(crew, owner.person.id, keep, max);
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.choosePlan(board.task.id, choice.version, total, team ? crew : null);
      done(team);
    } catch (err) {
      setError(l(explainWork(err)));
      refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset disabled={busy} className="execution-plan lead-plan">
      <div className="crew-head">
        <strong>{t("Who will do this work?", "من سينفذ المهمة؟")}</strong>
        <strong>
          {total} {t("points total", "نقطة إجمالا")}
        </strong>
      </div>
      {choice.team && (
        <Modes
          value={team ? "team" : "solo"}
          soloLocked={locked.size > 0}
          set={(mode) => setTeam(mode === "team")}
        />
      )}
      {declined.map(({ person, offer }) => (
        <div key={person.id} role="status">
          <b>{person.name}</b> · {t("Declined", "رفض")}{" "}
          {offer?.reason && <span dir="auto">{offer.reason}</span>}
          <div>
            {t(
              "Choose another teammate or cover this role yourself.",
              "اختر زميلا آخر أو تول الدور بنفسك.",
            )}
          </div>
        </div>
      ))}
      {active.map(({ person, offer, now }) => (
        <small key={person.id}>
          {person.name} · {(now ?? offer)?.points} {t("pts", "نقطة")} ·{" "}
          {now
            ? t("Accepted · locked", "وافق · حصة ثابتة")
            : offer?.state === "approval"
              ? t("Awaiting manager approval", "بانتظار اعتماد المدير")
              : t("Waiting for reply", "بانتظار الرد")}
        </small>
      ))}
      {team ? (
        <>
          <SplitEditor
            lead={owner.person.name}
            total={total}
            crew={crew}
            set={setCrew}
            people={[...active.map((line) => line.person), ...board.people]}
            keep={keep}
            max={max}
            locked={locked}
          />
          <small>
            {t(
              "Everyone must accept their role before hand-in. Changing an invitation requires a new reply.",
              "يجب قبول كل الأدوار قبل التسليم. تعديل الدعوة يتطلب ردا جديدا.",
            )}
          </small>
        </>
      ) : (
        <p>
          {t("You take responsibility for the whole task.", "تتولى تنفيذ المهمة بالكامل.")}
          {active.length > 0 && (
            <strong>
              {" "}
              {t("Pending invitations will be cancelled.", "ستلغى الدعوات المعلقة.")}
            </strong>
          )}
        </p>
      )}
      <small>
        {t(
          "Points are credited only after final approval.",
          "تضاف النقاط بعد الاعتماد النهائي فقط.",
        )}
      </small>
      {error && <div role="alert">{error}</div>}
      <button
        type="button"
        className="btn btn-solid"
        disabled={busy || !valid}
        onClick={() => void save()}
      >
        {busy
          ? t("Saving…", "جار الحفظ…")
          : team
            ? t("Confirm team & send invitations", "تأكيد الفريق وإرسال الدعوات")
            : t(`Confirm solo · ${total} pts`, `تأكيد العمل الفردي · ${total} نقطة`)}
      </button>
    </fieldset>
  );
}
