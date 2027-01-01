import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Undo2,
  X,
} from "../kit/icons";
import { Badge, Button, Face, Failed, Field, Skeleton, type Notice } from "../kit/kit";
import { Pennons, ShareFigure } from "../kit/shares";
import { toHouseError } from "../model/errors";
import { explainWork } from "../model/handing-in";
import {
  SHARE_STATES,
  exact,
  firstPercent,
  headcount,
  isSame,
  isSettled,
  mostFor,
  offersFrom,
  ownerKeeps,
  preview,
  roomLeft,
  type ShareEdit,
  type ShareEdits,
} from "../model/helper-shares";
import { shareOf } from "../model/points";
import type { EmployeeClient, Name, Person, ShareBoard, ShareLine } from "../model/types";
import { LeadPlan } from "./LeadPlan";
import { useQuietRefresh } from "./useQuietRefresh";
import "./employee.css";

/** What is being prepared for one task. It belongs to the caller, so it survives leaving the screen. */
export type ShareDraft = { edits: ShareEdits; added: Person[] };
export const noShareDraft: ShareDraft = { edits: {}, added: [] };
const EVERY = 30_000;

/** The winner divides the points of one task. Nothing is sent until "Send". */
export function ShareWork({
  client,
  taskId,
  active,
  draft,
  onDraft,
  onBack,
  onChanged,
  tabs,
  toasts,
  notify,
}: {
  client: EmployeeClient;
  taskId: string;
  active: boolean;
  draft: ShareDraft;
  onDraft: (draft: ShareDraft) => void;
  onBack: () => void;
  /** Shares were sent or taken back, so the task elsewhere is out of date. */
  onChanged: () => void;
  tabs: ReactNode;
  toasts: ReactNode;
  notify: (notice: Omit<Notice, "id">) => void;
}) {
  const { t, l, points, count } = useText();
  const [board, setBoard] = useState<ShareBoard | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [refused, setRefused] = useState<Name | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const page = useRef<HTMLDivElement>(null);
  const newest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const fresh = await client.shareBoard(taskId);
      if (mine === newest.current) {
        setBoard(fresh);
        setTrouble(null);
      }
    } catch (error) {
      if (mine === newest.current) setTrouble(explainWork(error));
    }
  }, [client, taskId]);
  useEffect(() => {
    void load();
    page.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView({ block: "start" });
  }, [load]);
  useQuietRefresh(
    () => {
      if (!busy) void load();
    },
    EVERY,
    active,
  );

  const back = (
    <Button
      kind="quiet"
      className="back"
      aria-label={t("Back to my work", "العودة إلى أعمالي")}
      icon={<ChevronLeft size={18} className="flip" />}
      onClick={onBack}
    >
      <span>{t("My work", "أعمالي")}</span>
    </Button>
  );
  const frame = (body: ReactNode) => (
    <div
      className="page share-page"
      ref={page}
      tabIndex={-1}
      role="group"
      aria-label={t("Share this work", "شارك هذا العمل")}
    >
      <Bar
        {...(board && { house: board.house })}
        title={t("Share this work", "شارك هذا العمل")}
        fact={
          board && (
            <span dir="auto" title={board.task.title}>
              {board.task.title}
            </span>
          )
        }
        back={back}
      >
        {tabs}
      </Bar>
      {body}
      {toasts}
    </div>
  );
  if (!board)
    return frame(
      trouble ? (
        <Failed
          message={l(trouble)}
          onRetry={() => {
            setTrouble(null);
            void load();
          }}
        />
      ) : (
        <Loading />
      ),
    );

  if (board.choice) {
    return frame(
      <LeadPlan
        key={board.choice.version}
        board={board}
        client={client}
        refresh={load}
        done={(team) => {
          notify({
            title: team
              ? t("Team plan saved", "تم حفظ توزيع الفريق")
              : t("Solo work confirmed", "تم تأكيد العمل الفردي"),
            body: team
              ? t("Check replies before hand-in.", "راجع ردود المشاركين قبل التسليم.")
              : t(
                  "Your points are reserved until final approval.",
                  "تضاف نقاطك بعد الاعتماد النهائي.",
                ),
            house: board.house,
          });
          onChanged();
          onBack();
        }}
      />,
    );
  }

  const { shares, rules } = board;
  const { edits, added } = draft;
  const seen = preview(board, added, edits);
  const kept = ownerKeeps(seen);
  const drafts = seen.helpers.filter((line) => edits[line.person.id]);
  const others = seen.helpers.filter((line) => !edits[line.person.id]);
  const declined = shares.helpers.filter(
    (line) => line.offer?.state === "declined" && !edits[line.person.id],
  );
  const ready = offersFrom(shares, edits);
  const full = rules.max_people !== null && headcount(shares, edits) >= rules.max_people;
  const room = roomLeft(shares, edits, rules.keep_percent);
  const people = board.people.filter(
    (one) =>
      !edits[one.id] &&
      !shares.helpers.some((line) => line.person.id === one.id) &&
      one.name.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()),
  );

  const edit = (id: string, change: ShareEdit) => {
    setRefused(null);
    onDraft({ ...draft, edits: { ...edits, [id]: change } });
  };
  const drop = (id: string) => {
    const { [id]: _gone, ...rest } = edits;
    setRefused(null);
    onDraft({ edits: rest, added: added.filter((one) => one.id !== id) });
  };
  const add = (person: Person) => {
    onDraft({
      edits: { ...edits, [person.id]: { percent: firstPercent(room), job: "" } },
      added: [...added.filter((one) => one.id !== person.id), person],
    });
    setFind("");
    setRefused(null);
    requestAnimationFrame(() =>
      page.current
        ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(person.id)}"] input[type="range"]`)
        ?.focus(),
    );
  };
  const change = async (what: string, call: () => Promise<ShareBoard>, done: () => void) => {
    if (busy) return;
    setBusy(what);
    setRefused(null);
    newest.current++;
    try {
      const fresh = await call();
      newest.current++;
      setBoard(fresh);
      done();
      onChanged();
    } catch (error) {
      setRefused(explainWork(error));
      const { code } = toHouseError(error);
      if (
        code === "SHARE_NOT_FOUND" ||
        code === "NOT_IN_HOUSE" ||
        code === "SHARES_TOO_LARGE" ||
        code === "TOO_MANY_HELPERS"
      )
        void load();
    }
    setBusy(null);
  };
  const send = () => {
    if (!ready.length)
      return setRefused({
        en: "Nothing has changed yet. Move a share, or change what they will do.",
        ar: "لم يتغير شيء بعد. غيّر النسبة أو العمل المطلوب.",
      });
    void change(
      "send",
      () => client.offerShares(taskId, ready),
      () => {
        onDraft(noShareDraft);
        notify({
          title: t("Shares offered", "أُرسلت الحصص"),
          body: t(
            "Each helper has been told. The house manager can see the shares too.",
            "وصل الخبر إلى كل مساعد، وتظهر الحصص لإدارة الدار أيضًا.",
          ),
          house: board.house,
        });
      },
    );
  };
  const takeBack = (line: ShareLine) =>
    void change(
      line.person.id,
      () => client.dropOffer(taskId, line.person.id),
      () => {
        notify(
          line.offer?.state === "declined"
            ? {
                title: line.now
                  ? t("The share stays as it was", "بقيت الحصة كما هي")
                  : t("You keep this part", "احتفظت بهذا الجزء"),
                body: line.person.name,
                house: board.house,
              }
            : {
                title: t("Offer taken back", "سُحب العرض"),
                body: line.person.name,
                house: board.house,
              },
        );
      },
    );

  return frame(
    <>
      {trouble && (
        <p className="work-stale" role="status">
          {t(
            "This could not be refreshed. You are seeing the last copy.",
            "تعذّر التحديث. ما تراه هو آخر نسخة.",
          )}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={() => void load()}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      <div className={`share-layout${board.can_change ? "" : " is-fixed"}`}>
        <div className="pane share-pane">
          <div className="share-head">
            <p className="share-total">
              <b className="num">{exact(shares.total)}</b>
              <span>
                {t(`${shares.total === 1 ? "point" : "points"} to share`, "نقطة للتقاسم")}
              </span>
            </p>
            <Pennons shares={seen} {...(shares.owner && { me: shares.owner.person.id })} />
          </div>
          {!board.can_change && (
            <p className="share-note">
              {t(
                "These shares cannot be changed now. A house manager can still change them until the points are added.",
                "لا يمكن تغيير هذه الحصص الآن. يمكن لإدارة الدار تغييرها حتى تُضاف النقاط.",
              )}
            </p>
          )}
          {declined.length > 0 && board.can_change && (
            <p className="share-alert" role="status">
              {t(
                `${declined.map((one) => one.person.name).join(" and ")} declined. Offer that part again or to someone else, or keep it.`,
                `رُفض العرض من: ${declined.map((one) => one.person.name).join("، ")}. اعرض هذا الجزء من جديد أو على شخص آخر، أو احتفظ به.`,
              )}
            </p>
          )}
          <ul className="shares">
            {[...drafts].reverse().map((line) => (
              <EditRow
                key={line.person.id}
                line={shares.helpers.find((one) => one.person.id === line.person.id) ?? null}
                person={line.person}
                edit={edits[line.person.id]!}
                total={shares.total}
                max={mostFor(line.person.id, shares, edits, rules.keep_percent)}
                onChange={(next) => edit(line.person.id, next)}
                onDrop={() => drop(line.person.id)}
              />
            ))}
            {others.map((line) => (
              <Row
                key={line.person.id}
                line={line}
                can={board.can_change}
                busy={busy === line.person.id}
                onTakeBack={() => takeBack(line)}
                onEdit={() => {
                  const from = line.offer ?? line.now!;
                  edit(line.person.id, { percent: from.percent, job: from.job ?? "" });
                }}
              />
            ))}
            {shares.owner && (
              <li className="share-row is-owner">
                <Face who={shares.owner.person} size={40} />
                <div className="share-who">
                  <strong>{t("You", "أنت")}</strong>
                  <small>
                    {seen.helpers.length
                      ? t("You keep whatever you don't share.", "يبقى لك كل ما لا تشاركه.")
                      : t(
                          "The whole task is yours until you add a helper.",
                          "المهمة كلها لك حتى تضيف مساعدًا.",
                        )}
                  </small>
                </div>
                <ShareFigure {...kept} />
              </li>
            )}
          </ul>
          <div className="pane-foot share-foot">
            {refused && (
              <p className="field-error" role="alert">
                {l(refused)}
              </p>
            )}
            {drafts.length > 0 ? (
              <Button kind="solid" aria-disabled={busy !== null} onClick={send}>
                {busy === "send"
                  ? t("Sending…", "جارٍ الإرسال…")
                  : drafts.length === 1
                    ? t("Send the offer", "أرسل العرض")
                    : t(`Send ${drafts.length} offers`, `أرسل العروض (${drafts.length})`)}
              </Button>
            ) : (
              shares.helpers.length > 0 &&
              isSettled(shares) && (
                <Badge tone="good" icon={<Check size={14} />}>
                  {t("Every share is accepted", "كل الحصص مقبولة")}
                </Badge>
              )
            )}
            {!refused && (
              <p className="hint">
                {!isSettled(seen)
                  ? t(
                      "You can work now. To hand in the work, every share must be accepted or taken back.",
                      "يمكنك العمل الآن. ولتسليم العمل يجب قبول كل حصة أو سحبها.",
                    )
                  : shares.helpers.length
                    ? t(
                        `When the work is accepted, ${points(shares.total)} and any bonus are divided this way.`,
                        `عند قبول العمل تُقسَّم النقاط (${exact(shares.total)}) وأي مكافأة بهذه النسب.`,
                      )
                    : rules.must_accept
                      ? t(
                          "Helpers join from this house and answer before they start.",
                          "ينضم المساعدون من هذه الدار بعد قبولهم الحصة.",
                        )
                      : t("Helpers join from this house.", "ينضم المساعدون من هذه الدار.")}
              </p>
            )}
          </div>
        </div>
        {board.can_change && (
          <div className="pane share-add" role="group" aria-labelledby="add-helper">
            <h2 id="add-helper">{t("Add a helper", "أضف مساعدًا")}</h2>
            {full ? (
              <p className="hint">
                {t(
                  `This house allows ${count(rules.max_people!, ["helper", "helpers"], ["", "", "", ""])} on a task.`,
                  `الحد الأقصى للمساعدين في المهمة هنا: ${rules.max_people}.`,
                )}
              </p>
            ) : room < 1 ? (
              <p className="hint">
                {t(
                  `You must keep at least ${rules.keep_percent}%. Lower a share to add someone.`,
                  `يجب أن تحتفظ بنسبة ${rules.keep_percent}% على الأقل. خفّض حصة لإضافة شخص.`,
                )}
              </p>
            ) : (
              <>
                <label className="search">
                  <Search size={17} />
                  <span className="sr">
                    {t("Find someone in this house", "ابحث عن شخص في الدار")}
                  </span>
                  <input
                    type="search"
                    dir="auto"
                    autoComplete="off"
                    value={find}
                    placeholder={t("Name", "الاسم")}
                    onChange={(event) => setFind(event.target.value)}
                  />
                </label>
                <ul className="pick-people" data-lenis-prevent="">
                  {people.map((one) => (
                    <li key={one.id}>
                      <button type="button" onClick={() => add(one)}>
                        <Face who={one} size={34} />
                        <span>
                          <strong dir="auto">{one.name}</strong>
                          {one.team_id && (
                            <small dir="auto">
                              {board.house.teams.find((team) => team.id === one.team_id)?.name}
                            </small>
                          )}
                        </span>
                        <Plus size={18} />
                        <span className="sr">{t("Add", "أضف")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {people.length === 0 && (
                  <p className="hint">
                    {find.trim()
                      ? t(
                          "Nobody you can still ask has that name.",
                          "لا يوجد بهذا الاسم من يمكن طلب مساعدته.",
                        )
                      : t(
                          "There is nobody else to ask in this house.",
                          "لا يوجد شخص آخر في هذه الدار يمكن طلب مساعدته.",
                        )}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </>,
  );
}

/** A share as it stands: in force, offered, or both beside each other. */
function Row({
  line,
  can,
  busy,
  onTakeBack,
  onEdit,
}: {
  line: ShareLine;
  can: boolean;
  busy: boolean;
  onTakeBack: () => void;
  onEdit: () => void;
}) {
  const { t, l } = useText();
  const { person, now, offer } = line;
  const main = now ?? offer!;
  const badge = SHARE_STATES[main.state];
  return (
    <li className="share-row" data-row={person.id} data-state={main.state} aria-busy={busy}>
      <Face who={person} size={40} />
      <div className="share-who">
        <span className="share-name">
          <strong dir="auto">{person.name}</strong>
          <Badge tone={badge.tone}>{l(badge.name)}</Badge>
        </span>
        {main.job && <small dir="auto">{main.job}</small>}
        {now && offer && <ShareChange offer={offer} />}
        {offer?.state === "declined" && offer.reason && (
          <blockquote>
            <span dir="auto">{offer.reason}</span>
          </blockquote>
        )}
      </div>
      <ShareFigure percent={main.percent} points={main.points} />
      {can && (
        <div className="share-do">
          {offer?.state === "declined" ? (
            <>
              <Button aria-disabled={busy} onClick={onTakeBack}>
                {now ? t("Leave it as it is", "أبقها كما هي") : t("Keep it myself", "أحتفظ به")}
              </Button>
              <Button onClick={onEdit}>{t("Offer again", "اعرض من جديد")}</Button>
            </>
          ) : offer ? (
            <Button
              icon={<Undo2 size={16} className="flip" />}
              aria-disabled={busy}
              onClick={onTakeBack}
            >
              {t("Take back", "اسحب العرض")}
            </Button>
          ) : (
            <Button
              aria-label={t(`Change the share of ${person.name}`, `غيّر حصة ${person.name}`)}
              onClick={onEdit}
            >
              {t("Change", "غيّر")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
/** The change beside a share in force, in words. */
export function ShareChange({ offer }: { offer: NonNullable<ShareLine["offer"]> }) {
  const { t, l } = useText();
  const state = SHARE_STATES[offer.state];
  return (
    <span className="share-change">
      <ArrowRight size={14} className="flip" />
      {offer.percent === 0 ? (
        t("Asked to leave the task", "طُلب ترك المهمة")
      ) : (
        <>
          <b className="num">{offer.percent}%</b>
          <span>{t(`${exact(offer.points)} points`, `${exact(offer.points)} نقطة`)}</span>
        </>
      )}
      <Badge tone={state.tone}>{l(state.name)}</Badge>
    </span>
  );
}

function EditRow({
  line,
  person,
  edit,
  total,
  max,
  onChange,
  onDrop,
}: {
  line: ShareLine | null;
  person: Person;
  edit: ShareEdit;
  total: number;
  max: number;
  onChange: (edit: ShareEdit) => void;
  onDrop: () => void;
}) {
  const { t, l } = useText();
  const now = line?.now ?? null;
  // Someone with a share in force can be asked to leave; for anyone else 0 means no offer at all.
  const least = now ? 0 : 1;
  const top = Math.max(max, least);
  const over = edit.percent > top;
  const set = (value: number) =>
    onChange({ ...edit, percent: Math.max(least, Math.min(top, value)) });
  return (
    <li className="share-row" data-row={person.id} data-state="draft">
      <Face who={person} size={40} />
      <div className="share-who">
        <span className="share-name">
          <strong dir="auto">{person.name}</strong>
          <Badge>{l(SHARE_STATES.draft.name)}</Badge>
        </span>
        {now && (
          <small>
            {edit.percent === 0
              ? t(
                  `Asks them to leave. Their ${now.percent}% stays until they agree.`,
                  `طلب بترك المهمة. تبقى الحصة الحالية ${now.percent}% حتى الموافقة.`,
                )
              : isSame(line ?? undefined, edit)
                ? t("This is the share they have now.", "هذه هي الحصة الحالية.")
                : t(
                    `Now ${now.percent}%, ${exact(now.points)} points. It stays until they accept the change.`,
                    `الحصة الحالية ${now.percent}%، ${exact(now.points)} نقطة، وتبقى حتى قبول التغيير.`,
                  )}
          </small>
        )}
        {over && (
          <small className="ink-bad" role="alert">
            {t(`The most you can offer now is ${top}%.`, `أقصى ما يمكن عرضه الآن ${top}%.`)}
          </small>
        )}
      </div>
      <ShareFigure percent={edit.percent} points={shareOf(total, edit.percent)} />
      <div className="share-edit">
        <div className="share-slide">
          <button
            type="button"
            className="icon"
            aria-label={t(
              `One percent less for ${person.name}`,
              `أقل بواحد بالمئة لحصة ${person.name}`,
            )}
            disabled={edit.percent <= least}
            onClick={() => set(edit.percent - 1)}
          >
            <Minus size={17} />
          </button>
          <input
            type="range"
            min={least}
            max={top}
            value={edit.percent}
            aria-label={t(`Share for ${person.name}`, `حصة ${person.name}`)}
            aria-valuetext={`${edit.percent}%`}
            onChange={(event) => set(Number(event.target.value))}
          />
          <button
            type="button"
            className="icon"
            aria-label={t(
              `One percent more for ${person.name}`,
              `أكثر بواحد بالمئة لحصة ${person.name}`,
            )}
            disabled={edit.percent >= top}
            onClick={() => set(edit.percent + 1)}
          >
            <Plus size={17} />
          </button>
        </div>
        <Field label={t("What they will do (optional)", "العمل المطلوب (اختياري)")}>
          {(id) => (
            <input
              id={id}
              className="input"
              dir="auto"
              maxLength={500}
              value={edit.job}
              onChange={(event) => onChange({ ...edit, job: event.target.value })}
            />
          )}
        </Field>
        <div className="share-edit-do">
          {now && edit.percent > 0 && (
            <Button kind="quiet" onClick={() => set(0)}>
              {t("Ask them to leave", "اطلب ترك المهمة")}
            </Button>
          )}
          <Button kind="quiet" icon={<X size={16} />} onClick={onDrop}>
            {now ? t("Cancel the change", "ألغِ التغيير") : t("Remove", "إزالة")}
          </Button>
        </div>
      </div>
    </li>
  );
}

function Loading() {
  const { t } = useText();
  return (
    <div className="share-layout" aria-busy="true" role="status">
      <span className="sr">{t("Loading the shares", "جارٍ تحميل الحصص")}</span>
      <div className="pane share-pane">
        <Skeleton style={{ width: 150, height: 38, justifySelf: "center" }} />
        <Skeleton style={{ height: 150, borderRadius: 12 }} />
        <Skeleton style={{ height: 56 }} />
        <Skeleton style={{ height: 56 }} />
      </div>
      <div className="pane share-add">
        <Skeleton style={{ width: 130, height: 22, justifySelf: "center" }} />
        <Skeleton style={{ height: 44 }} />
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} style={{ height: 48 }} />
        ))}
      </div>
    </div>
  );
}
