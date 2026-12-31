import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Button, Badge, Face, Field, type Tone } from "../kit/kit";
import { Pennons } from "../kit/shares";
import { explain } from "../model/messages";
import type {
  MaybeHidden,
  Name,
  ShareLine,
  ShareState,
  ShareTerms,
  TaskDetail,
} from "../model/types";
import { useTaskActions } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";

const STATE: Record<ShareState, { tone: Tone; name: Name }> = {
  waiting: { tone: "warn", name: { en: "Waiting for an answer", ar: "بانتظار الرد" } },
  approval: { tone: "warn", name: { en: "Waiting for the manager", ar: "بانتظار المدير" } },
  accepted: { tone: "good", name: { en: "Accepted", ar: "مقبولة" } },
  declined: { tone: "bad", name: { en: "Declined", ar: "مرفوضة" } },
};

/** Who does this work together and exactly what each of them would receive. `change` is the button that opens
 *  the manager's own form. */
export function CrewSection({ task, change }: { task: TaskDetail; change?: ReactNode }) {
  const { t } = useText();
  const { shares } = task;
  return (
    <section className="crew" aria-label={t("Who shares the points", "كيف تُقسَّم النقاط")}>
      <h3>{t("Who shares the points", "كيف تُقسَّم النقاط")}</h3>
      <Pennons low shares={shares} />
      <ul>
        {shares.helpers.map((line) => (
          <Helper key={line.person.id} line={line} task={task} />
        ))}
      </ul>
      {change && <div className="row">{change}</div>}
    </section>
  );
}

function Helper({
  line: { person, now, offer },
  task,
}: {
  line: ShareLine<MaybeHidden>;
  task: TaskDetail;
}) {
  const { t, l, points } = useText();
  const { tone, name } = STATE[offer?.state ?? "accepted"];
  const size = (share: ShareTerms<MaybeHidden>) =>
    share.points === null
      ? `${share.percent}%`
      : t(
          `${share.percent}%, ${points(share.points)}`,
          `${share.percent}%، ${points(share.points)}`,
        );
  const job = offer?.job ?? now?.job;
  return (
    <li>
      <Face who={person} size={34} />
      <div className="crew-who">
        <strong dir="auto">{person.name}</strong>
        {now && <span>{offer ? t(`Now ${size(now)}`, `الآن ${size(now)}`) : size(now)}</span>}
        {offer && (
          <span>
            {offer.percent === 0
              ? t("Asked to leave the work", "المطلوب: إنهاء المشاركة في العمل")
              : t(`Offered ${size(offer)}`, `المعروض ${size(offer)}`)}
          </span>
        )}
        {job && <small dir="auto">{job}</small>}
        {offer?.reason && <q dir="auto">{offer.reason}</q>}
      </div>
      <Badge tone={tone}>{l(name)}</Badge>
      {offer?.state === "approval" && task.can.edit_shares && (
        <Decide key={offer.id} task={task} who={person.name} offer={offer} />
      )}
    </li>
  );
}

/** A manager's yes or no to a share its helper has accepted. */
function Decide({
  task,
  who,
  offer,
}: {
  task: TaskDetail;
  who: string;
  offer: ShareTerms<MaybeHidden>;
}) {
  const { t, l, points } = useText();
  const { notify } = useAuction();
  const { decideShare } = useTaskActions(task.house_id);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const guard = useRef(false);
  const busy = decideShare.isPending;
  const approving = busy && decideShare.variables?.body.approve === true;
  const send = async (approve: boolean) => {
    if (guard.current) return;
    guard.current = true;
    setError(undefined);
    try {
      await decideShare.mutateAsync({
        taskId: task.id,
        shareId: offer.id,
        body: { approve, reason: approve ? null : reason.trim() || null },
      });
      notify({
        title: approve
          ? t("Share approved", "تمت الموافقة على الحصة")
          : t("Share refused", "لم تتم الموافقة على الحصة"),
        body:
          approve && offer.points !== null
            ? t(`${who} gets ${points(offer.points)}.`, `نصيب ${who}: ${points(offer.points)}.`)
            : who,
        house: task.house,
      });
    } catch (caught) {
      setError(l(explain(caught)));
    } finally {
      guard.current = false;
    }
  };
  const leave = () => {
    setRefusing(false);
    setError(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  };
  if (refusing)
    return (
      <form
        className="confirm"
        noValidate
        aria-busy={busy}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void send(false);
        }}
      >
        <p>
          {t(
            `${who} gets no new share. A share already in force stays as it is.`,
            `لن يحصل ${who} على الحصة الجديدة، وتبقى أي حصة سارية كما هي.`,
          )}
        </p>
        <Field
          label={t("Reason (optional)", "السبب (اختياري)")}
          hint={t("The person doing the work can read it.", "يمكن لمنفّذ المهمة قراءته.")}
        >
          {(id, note) => (
            <textarea
              id={id}
              autoFocus
              aria-describedby={note}
              className="input"
              rows={2}
              dir="auto"
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <Button kind="danger" type="submit" aria-disabled={busy}>
            {busy ? t("Refusing", "جارٍ الرفض") : t("Refuse the share", "ارفض الحصة")}
          </Button>
          <Button kind="quiet" onClick={leave}>
            {t("Go back", "رجوع")}
          </Button>
        </div>
      </form>
    );
  return (
    <div
      className="crew-decide"
      role="group"
      aria-label={t(`Decide the share of ${who}`, `القرار في حصة ${who}`)}
      aria-busy={busy}
    >
      <Button kind="solid" aria-disabled={busy} onClick={() => void send(true)}>
        {approving ? t("Approving", "جارٍ الموافقة") : t("Approve", "وافق")}
      </Button>
      <button
        ref={opener}
        type="button"
        className="btn btn-plain"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) setRefusing(true);
        }}
      >
        {t("Refuse", "ارفض")}
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
