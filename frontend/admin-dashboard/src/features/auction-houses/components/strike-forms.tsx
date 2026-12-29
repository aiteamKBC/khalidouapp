import { useState, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { ArrowRight, ShieldAlert } from "../kit/icons";
import { Crest, Face, Field, Popup } from "../kit/kit";
import { Seal } from "../kit/seal";
import { explain } from "../model/messages";
import { strikesOf } from "../model/seal";
import {
  cancelBody,
  checkGive,
  countOf,
  effectOf,
  firstHouse,
  giveBody,
  reasonProblem,
  strikeAfter,
} from "../model/strikes";
import {
  HouseError,
  type HouseBadge,
  type Name,
  type Person,
  type PersonStrikes,
  type Strike,
} from "../model/types";
import {
  useRereadStrikes,
  useStrikeActions,
  useStrikePeople,
  useStrikes,
} from "../queries/strikes";
import { Ask } from "./Ask";
import { FailedWith, useAuction } from "./AuctionLayout";
import { BannedBadge } from "./BannedBadge";
import { Group, PickList } from "./form-parts";
import { PanelForm, PanelWaiting } from "./panel-form";

/** A pop-up that is one form. Closing it with something written asks first. */
function FormPopup({
  title,
  house,
  dirty,
  onClose,
  children,
}: {
  title: string;
  house?: HouseBadge | undefined;
  dirty: boolean;
  onClose: () => void;
  children: (leave: () => void) => ReactNode;
}) {
  const { t } = useText();
  const [asking, setAsking] = useState(false);
  const [opened, setOpened] = useState(0);
  const leave = () => {
    if (dirty) setAsking(true);
    else onClose();
  };
  return (
    <>
      <Popup
        key={opened}
        title={title}
        {...(house ? { house } : { icon: <ShieldAlert size={34} /> })}
        onClose={leave}
      >
        {children(leave)}
      </Popup>
      {asking && (
        <Ask
          title={t("Close without saving?", "هل تغلق دون حفظ؟")}
          body={t("What you wrote is not saved yet.", "لم يُحفظ ما كتبته بعد.")}
          confirm={t("Discard it", "تجاهل ما كتبته")}
          cancel={t("Keep writing", "تابع الكتابة")}
          onConfirm={onClose}
          onCancel={() => {
            setAsking(false);
            setOpened((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

/** What the server refused, and whether it asks for a reason our copy of the rules did not. */
function useAnswer() {
  const { l } = useText();
  const reread = useRereadStrikes();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  return {
    attempt,
    error: error?.code === "FIELD_REQUIRED" ? undefined : error?.text,
    /** The house asks for a reason, whatever this form knew. */ asksWhy:
      error?.code === "FIELD_REQUIRED",
    show: () => setAttempt((n) => n + 1),
    clear: () => setError(null),
    refuse: (caught: unknown) => {
      setError({ code: caught instanceof HouseError ? caught.code : "", text: l(explain(caught)) });
      setAttempt((n) => n + 1);
      // Whatever changed, the page behind and this form show it at once.
      void reread();
    },
  };
}

const Words = ({
  label,
  hint,
  value,
  onChange,
  error,
  required,
  rows = 3,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  error?: Name | undefined;
  required?: boolean;
  rows?: number;
}) => {
  const { l } = useText();
  return (
    <Field label={label} hint={hint} error={error && l(error)}>
      {(id, note) => (
        <textarea
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(error)}
          aria-required={required}
          className="input"
          rows={rows}
          dir="auto"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
};

/** Draws the seal as it will be after this strike, so nobody is banned by surprise. `who`, `house` and `task` are
 *  given when they are already known. */
export function GiveStrike({
  who,
  own,
  house,
  task,
  returned,
  onClose,
}: {
  who?: Person;
  own?: PersonStrikes;
  house?: HouseBadge;
  task?: { id: string; title: string };
  returned?: number | null;
  onClose: () => void;
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const board = useStrikes();
  const { give } = useStrikeActions();
  const { attempt, error, asksWhy, show, clear, refuse } = useAnswer();
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [known, setKnown] = useState<{ id: string; count: number } | null>(null);
  const giveIn = house ? [house] : (board.data?.give_in ?? []);
  const home = house?.id ?? chosen ?? firstHouse(giveIn, own);
  const people = useStrikePeople(home);
  const listed = people.data?.find((one) => one.person.id === (who?.id ?? picked));
  const person = who ?? listed?.person;
  const at = giveIn.find((one) => one.id === home);
  const title = person
    ? t(`Give ${person.name} a strike`, `أعطِ ${person.name} إنذارًا`)
    : t("Give a strike", "أعطِ إنذارًا");
  const body = (leave: () => void) => {
    // From a task, how many they have is known only once the people of the house are here.
    if (board.data && who && !own && people.isPending) return <PanelWaiting />;
    if (!board.data)
      return board.isPending ? (
        <PanelWaiting />
      ) : (
        <FailedWith error={board.error} onRetry={() => void board.refetch()} />
      );
    const { ban_at: banAt, reason_required } = board.data.rules;
    if (!giveIn.length)
      return (
        <PanelForm attempt={0} back={leave} keep={t("Close", "إغلاق")} look="strike-form">
          <p>
            {t(
              "You manage no open house in which you may give a strike.",
              "لا تدير دارًا مفتوحة يمكنك إعطاء إنذار فيها.",
            )}
          </p>
        </PanelForm>
      );
    const count = person
      ? countOf(person.id, { known, people: people.data, board: board.data, returned })
      : 0;
    const banned = Boolean(
      person && (listed?.banned || board.data.banned.some((one) => one.person.id === person.id)),
    );
    const { next, bans } = strikeAfter(count, banAt);
    const required = reason_required || asksWhy;
    const check = () =>
      checkGive(
        {
          house: home,
          person: person?.id ?? null,
          away: Boolean(who && !task && people.data && !listed),
          reason,
        },
        required,
      );
    const errors = attempt ? check() : {};
    return (
      <PanelForm
        danger
        look="strike-form"
        attempt={attempt}
        error={error}
        back={leave}
        busyText={t("Giving the strike", "جارٍ إعطاء الإنذار")}
        submit={banned ? undefined : t("Give the strike", "أعطِ الإنذار")}
        keep={banned ? t("Close", "إغلاق") : t("Keep things as they are", "اترك الأمر كما هو")}
        onSubmit={async () => {
          clear();
          if (Object.keys(check()).length || !person || !home) return show();
          try {
            await give.mutateAsync(
              giveBody({
                person: person.id,
                house: home,
                ...(task ? { task: task.id } : {}),
                reason,
                seen: count,
              }),
            );
            notify({
              title: bans
                ? t(`${person.name} is banned from bidding`, `حُظر ${person.name} من التقديم`)
                : t("Strike given", "أُعطي الإنذار"),
              body: bans
                ? undefined
                : t(
                    `${person.name} now has ${l(strikesOf(next, banAt))}.`,
                    `لدى ${person.name} الآن ${l(strikesOf(next, banAt))}.`,
                  ),
              ...(at ? { house: at } : {}),
            });
            onClose();
          } catch (caught) {
            const now =
              caught instanceof HouseError && caught.code === "STRIKES_CHANGED"
                ? Number(caught.details.count)
                : NaN;
            if (Number.isInteger(now)) setKnown({ id: person.id, count: now });
            refuse(caught);
          }
        }}
      >
        <div className={`strike-after${person && (bans || banned) ? " is-ban" : ""}`} role="status">
          <Seal
            key={`${person?.id} ${next} ${banned}`}
            count={!person ? 0 : banned ? count : next}
            of={banAt}
            broken={Boolean(person) && (bans || banned)}
            size={112}
          />
          <p>
            {!person
              ? t(
                  "Choose a person to see where this strike leaves them.",
                  "اختر الشخص لترى أثر هذا الإنذار.",
                )
              : banned
                ? t(
                    `${person.name} is already banned from bidding. An admin can lift the ban on the strikes page.`,
                    `${person.name} محظور من التقديم بالفعل. يمكن لأحد المسؤولين رفع الحظر من صفحة الإنذارات.`,
                  )
                : l(effectOf(person.name, count, banAt))}
          </p>
        </div>
        {!banned && (
          <>
            {!house && giveIn.length > 1 && (
              <Group label={t("House", "الدار")} error={errors.house && l(errors.house)}>
                <PickList
                  label={t("House", "الدار")}
                  search={t("Search houses", "ابحث عن دار")}
                  none=""
                  value={home ? [home] : []}
                  onChange={([id]) => {
                    clear();
                    setPicked(null);
                    setChosen(id ?? null);
                  }}
                  items={giveIn.map((one) => ({
                    id: one.id,
                    name: l(one.name),
                    face: <Crest house={one} size={28} rim="transparent" />,
                  }))}
                />
              </Group>
            )}
            {!who &&
              (!home ? (
                errors.person && (
                  <p className="field-hint">
                    {t("Then choose who gets the strike.", "ثم اختر من يأخذ الإنذار.")}
                  </p>
                )
              ) : people.data ? (
                <Group label={t("Person", "الشخص")} error={errors.person && l(errors.person)}>
                  <PickList
                    label={t("Person", "الشخص")}
                    search={t("Search people", "ابحث عن شخص")}
                    none={t(
                      "Nobody in this house can be given a strike.",
                      "لا يوجد في هذه الدار من يمكن إعطاؤه إنذارًا.",
                    )}
                    value={picked ? [picked] : []}
                    onChange={([id]) => {
                      clear();
                      setPicked(id ?? null);
                    }}
                    items={people.data.map((one) => ({
                      id: one.person.id,
                      name: one.person.name,
                      face: <Face who={one.person} size={34} />,
                      disabled: one.banned,
                      sub: one.banned
                        ? t("Already banned from bidding", "محظور من التقديم بالفعل")
                        : one.count
                          ? l(strikesOf(one.count, banAt))
                          : t("No strikes", "بلا إنذارات"),
                      badge: one.banned && <BannedBadge />,
                    }))}
                  />
                </Group>
              ) : people.isPending ? (
                <PanelWaiting />
              ) : (
                <FailedWith error={people.error} onRetry={() => void people.refetch()} />
              ))}
            {who && !house && giveIn.length === 1 && errors.house && (
              <p className="field-error" role="alert">
                {l(errors.house)}
              </p>
            )}
            {task && (
              <p className="hint">
                {t("For the task ", "بخصوص مهمة ")}
                <bdi>{t(`“${task.title}”`, `«${task.title}»`)}</bdi>
              </p>
            )}
            <Words
              label={
                required
                  ? t("What happened", "ما الذي حدث")
                  : t("What happened (optional)", "ما الذي حدث (اختياري)")
              }
              required={required}
              value={reason}
              onChange={(text) => {
                clear();
                setReason(text);
              }}
              error={
                errors.reason ?? (asksWhy ? (reasonProblem(reason, true) ?? undefined) : undefined)
              }
              hint={t(
                "They read exactly this. Say what you agreed and what went wrong.",
                "سيقرأ هذا النص كما هو. اذكر ما اتفقتما عليه وما الذي لم يحدث.",
              )}
            />
          </>
        )}
      </PanelForm>
    );
  };
  return (
    <FormPopup title={title} house={at} dirty={Boolean(reason.trim())} onClose={onClose}>
      {body}
    </FormPopup>
  );
}

/** The two seals of a repair: as it is, and as it will be. */
const Mend = ({
  from,
  to,
  of,
  children,
}: {
  from: ReactNode;
  to: number;
  of: number;
  children: ReactNode;
}) => (
  <div className="strike-after is-mend">
    {from}
    <span className="mend-arrow" aria-hidden="true">
      <ArrowRight size={22} />
    </span>
    <Seal count={to} of={of} broken={false} size={104} />
    <p>{children}</p>
  </div>
);

export function LiftBan({
  own,
  banAt,
  onClose,
}: {
  own: PersonStrikes;
  banAt: number;
  onClose: () => void;
}) {
  const { t } = useText();
  const { notify } = useAuction();
  const { lift } = useStrikeActions();
  const { attempt, error, show, clear, refuse } = useAnswer();
  const [note, setNote] = useState("");
  const { name, id } = own.person;
  const problem = reasonProblem(note, false);
  return (
    <FormPopup
      title={t(`Lift the ban on ${name}`, `ارفع الحظر عن ${name}`)}
      dirty={Boolean(note.trim())}
      onClose={onClose}
    >
      {(leave) => (
        <PanelForm
          look="strike-form"
          attempt={attempt}
          error={error}
          back={leave}
          submit={t("Lift the ban", "ارفع الحظر")}
          busyText={t("Lifting the ban", "جارٍ رفع الحظر")}
          keep={t("Keep the ban", "أبقِ الحظر")}
          onSubmit={async () => {
            clear();
            if (problem) return show();
            try {
              await lift.mutateAsync({ employeeId: id, body: { note: note.trim() || null } });
              notify({
                title: t("Ban lifted", "رُفع الحظر"),
                body: t(
                  `${name} can bid again, with no strikes.`,
                  `يستطيع ${name} التقديم من جديد، بلا إنذارات.`,
                ),
              });
              onClose();
            } catch (caught) {
              refuse(caught);
            }
          }}
        >
          <Mend from={<Seal count={own.count} of={banAt} broken size={84} />} to={0} of={banAt}>
            {t(
              `${name} can bid in every house again, starting from zero strikes. The old strikes stay in the history.`,
              `سيتمكن ${name} من التقديم في كل الدور من جديد، بلا إنذارات. تبقى الإنذارات السابقة في السجل.`,
            )}
          </Mend>
          <Words
            label={t("Note for them (optional)", "ملاحظة للشخص (اختيارية)")}
            rows={2}
            value={note}
            onChange={(text) => {
              clear();
              setNote(text);
            }}
            error={attempt ? (problem ?? undefined) : undefined}
          />
        </PanelForm>
      )}
    </FormPopup>
  );
}

/** A strike given by mistake. It stays in the history and no longer counts. */
export function CancelOne({
  own,
  strike,
  banAt,
  onClose,
}: {
  own: PersonStrikes;
  strike: Strike;
  banAt: number;
  onClose: () => void;
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const { cancel } = useStrikeActions();
  const { attempt, error, show, clear, refuse } = useAnswer();
  const [reason, setReason] = useState("");
  const { name } = own.person;
  const left = Math.max(0, own.count - 1),
    problem = reasonProblem(reason, true);
  return (
    <FormPopup
      title={t(`Cancel a strike of ${name}`, `ألغِ إنذارًا لدى ${name}`)}
      {...(strike.house ? { house: strike.house } : {})}
      dirty={Boolean(reason.trim())}
      onClose={onClose}
    >
      {(leave) => (
        <PanelForm
          danger
          look="strike-form"
          attempt={attempt}
          error={error}
          back={leave}
          submit={t("Cancel the strike", "ألغِ الإنذار")}
          busyText={t("Cancelling the strike", "جارٍ إلغاء الإنذار")}
          keep={t("Keep the strike", "أبقِ الإنذار")}
          onSubmit={async () => {
            clear();
            if (problem) return show();
            try {
              await cancel.mutateAsync({ strikeId: strike.id, body: cancelBody(reason) });
              notify({
                title: t("Strike cancelled", "أُلغي الإنذار"),
                body: t(
                  `${name} now has ${l(strikesOf(left, banAt))}.`,
                  `لدى ${name} الآن ${l(strikesOf(left, banAt))}.`,
                ),
                ...(strike.house ? { house: strike.house } : {}),
              });
              onClose();
            } catch (caught) {
              refuse(caught);
            }
          }}
        >
          <Mend
            from={<Seal count={own.count} of={banAt} broken={false} size={84} />}
            to={left}
            of={banAt}
          >
            {t(
              `${name} goes back to ${l(strikesOf(left, banAt))}. The strike stays in the history and no longer counts.`,
              `يعود ${name} إلى ${l(strikesOf(left, banAt))}. يبقى الإنذار في السجل ولا يُحتسب بعد الآن.`,
            )}
          </Mend>
          {strike.reason && (
            <blockquote className="strike-said" dir="auto">
              {strike.reason}
            </blockquote>
          )}
          <Words
            label={t("Why it was a mistake", "لماذا كان خطأ")}
            required
            rows={2}
            value={reason}
            onChange={(text) => {
              clear();
              setReason(text);
            }}
            error={attempt ? (problem ?? undefined) : undefined}
            hint={t("Kept with the strike in the history.", "يُحفظ مع الإنذار في السجل.")}
          />
        </PanelForm>
      )}
    </FormPopup>
  );
}
