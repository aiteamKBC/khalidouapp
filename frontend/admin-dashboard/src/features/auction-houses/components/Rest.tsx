import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Check, Gavel, UserPlus, X } from "../kit/icons";
import { Badge, Button, Choice, Face, Field, Skeleton } from "../kit/kit";
import { Dial, figure, useUnits } from "../kit/lots";
import {
  eachProblem,
  lengthChoices,
  lengthOf,
  rangeProblems,
  usesPoints,
} from "../model/auction-terms";
import { shareOut, whatChanged } from "../model/award";
import { MAX_TOTAL, cutLots, worth } from "../model/lots";
import { explain } from "../model/messages";
import {
  checkAssignment,
  emptyDraft,
  pointsProblem,
  toNumber,
  type Draft,
  type FormErrors,
  type FormSettings,
} from "../model/task-form";
import { HouseError, type Member, type RestOf } from "../model/types";
import { useAuctionActions, useReread, useTaskForm } from "../queries/tasks";
import { FailedWith, useAuction } from "./AuctionLayout";
import { Group, focusFirstError } from "./form-parts";
import { LotStage, type LotData } from "./lot-bids";
import { PersonField } from "./task-fields";

type Way = "auction" | "assign" | "drop";
const MAX_LOTS = 50;
const text = (n: number | null) => (n === null ? "" : String(n));

/** What nobody took: the roll or the panels, and what to do with the part of them that is still bare. */
export function Rest({ data }: { data: LotData }) {
  const { lot } = data;
  const [wanted, setWanted] = useState<string | null>(null);
  // Counts decisions, so the next one starts with fresh boxes.
  const [round, setRound] = useState(0);
  const [refused, setRefused] = useState<string>();
  const open = lot.kind === "split" ? lot.parts.filter((part) => part.decided === null) : [];
  const part = open.find((one) => one.id === wanted) ?? open[0];
  const form = useTaskForm(data.house.id, data.task.id);
  const pick = part && {
    on: part.id,
    choose: (id: string) => {
      setRefused(undefined);
      setWanted(id);
    },
  };
  if (!form.data)
    return (
      <>
        <LotStage data={data} pick={pick} />
        {form.isPending ? (
          <div className="rest raised" aria-busy="true">
            <Skeleton style={{ width: 260, height: 28 }} />
            <Skeleton style={{ width: "min(520px, 100%)", height: 46 }} />
            <Skeleton style={{ width: "100%", height: 150 }} />
            <Skeleton style={{ width: 190, height: 44 }} />
          </div>
        ) : (
          <FailedWith error={form.error} onRetry={() => void form.refetch()} />
        )}
      </>
    );
  return (
    <Deciding
      key={`${part?.id ?? "units"} ${round}`}
      data={data}
      part={part}
      settings={form.data.settings}
      members={form.data.members}
      refused={refused}
      setRefused={setRefused}
      stage={(lots) => <LotStage data={data} lots={lots} pick={pick} />}
      onDone={() => {
        setWanted(null);
        setRound(round + 1);
      }}
    />
  );
}

function Deciding({
  data,
  part,
  settings,
  members,
  stage,
  refused,
  setRefused,
  onDone,
}: {
  data: LotData;
  part: LotData["lot"]["parts"][number] | undefined;
  settings: FormSettings;
  members: Member[];
  stage: (lots?: number[]) => ReactNode;
  refused: string | undefined;
  setRefused: (text?: string) => void;
  onDone: () => void;
}) {
  const { t, l, count, points } = useText();
  const { notify } = useAuction();
  const say = useUnits();
  const reread = useReread(data.task.id);
  const { relist, assignRest, drop } = useAuctionActions(data.task.id);
  const { lot, house } = data;
  const { left, unit } = lot;
  const from = part ?? lot;
  const step = part ? lot.rules.points_step : 0.01;
  const middle =
    from.min_points !== null && from.max_points !== null
      ? (from.min_points + from.max_points) / 2
      : (from.max_points ?? from.min_points);
  const [way, setWay] = useState<Way>("auction");
  const [size, setSize] = useState<number | null>(Math.min(left, lot.rules.relist_lot ?? left));
  const [min, setMin] = useState(text(from.min_points));
  const [max, setMax] = useState(text(from.max_points));
  const [hours, setHours] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [units, setUnits] = useState<number | null>(left);
  const [price, setPrice] = useState<number | null>(
    middle === null ? null : Math.round(Math.round(middle / step) * step * 100) / 100,
  );
  const [visited, setVisited] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLFormElement>(null);

  const what = part ? part.title : say(left, unit);
  const unitName = unit ? l(unit) : t("units", "وحدة");
  // Few enough lots to publish at once, however small they are asked to be.
  const least = Math.ceil(left / MAX_LOTS);
  const lots = part || size === null || size < least || size > left ? [] : cutLots(left, size);
  const uses = { min: usesPoints(settings, "minimum"), max: usesPoints(settings, "maximum") };
  const range = rangeProblems(
    min,
    max,
    uses,
    part ? (typed) => pointsProblem(typed, settings) : eachProblem,
  );
  const told = (field: "min" | "max") => {
    const error = (tried || visited.includes(field)) && range[field];
    return error ? l(error) : undefined;
  };
  const length = hours ?? lengthOf(emptyDraft(), settings, {});
  const person = { ...draft, points: text(price) };
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const { person: who, reason }: FormErrors = checkAssignment(person, {
    settings,
    members,
    reasonNeeded,
  });
  const total = part ? price : units !== null && price !== null ? worth(units, price) : null;
  const large =
    total !== null && total > MAX_TOTAL
      ? t("The total is above 1,000,000 points.", "يتجاوز الإجمالي 1,000,000 نقطة.")
      : undefined;
  const wrong =
    way === "auction"
      ? Boolean(range.min || range.max) || (!part && !lots.length)
      : way === "assign"
        ? Boolean(who || reason || large) ||
          !price ||
          price < step ||
          (part
            ? Boolean(pointsProblem(text(price), settings))
            : units === null || units < 1 || units > left)
        : false;
  const of: RestOf = part ? { part_id: part.id } : { left };

  const act = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    setRefused(undefined);
    if (wrong) return requestAnimationFrame(() => focusFirstError(root.current));
    setBusy(true);
    try {
      if (way === "auction") {
        await relist.mutateAsync({
          ...of,
          lot_size: part ? null : size,
          min_points: uses.min ? toNumber(min) : null,
          max_points: uses.max ? toNumber(max) : null,
          length_hours: length,
        });
        notify({
          house,
          title: t("Published", "نُشر المزاد"),
          body: t(
            `Open for bids: ${what}. Everyone who may bid has been told.`,
            `فُتح المزاد على: ${what}. أُبلغ كل من يحق له التقديم.`,
          ),
        });
      } else if (way === "assign") {
        const worker = members.find((one) => one.id === draft.personId)!;
        await assignRest.mutateAsync({
          ...of,
          employee_id: worker.id,
          points: part ? price : null,
          units: part ? null : units,
          unit_points: part ? null : price,
          over_limit_reason: draft.reason.trim() || null,
        });
        notify({
          house,
          title: t("Assigned", "تم الإسناد"),
          body: t(`${worker.name} has been told.`, `أُبلغ ${worker.name}.`),
        });
      } else {
        await drop.mutateAsync(of);
        notify({
          house,
          title: t("Closed", "أُغلق"),
          body: t(`${what}: not needed any more.`, `${what}: لم يعد مطلوبًا.`),
        });
      }
      onDone();
    } catch (error) {
      if (error instanceof HouseError && error.code === "LIMIT_REASON_REQUIRED") {
        setReasonFor(draft.personId);
        setTried(false);
      }
      const now = await reread();
      const said = [explain(error), ...(now ? whatChanged(data, now) : [])].map(l).join(" ");
      setRefused(said);
      // Nothing is left to decide, so the form goes away and this has to be said outside it.
      if (now && !now.can.rest)
        notify({ bad: true, house, title: t("Nothing was changed", "لم يتغير شيء"), body: said });
    } finally {
      setBusy(false);
    }
  };
  const box = (
    field: "min" | "max",
    label: string,
    value: string,
    put: (typed: string) => void,
  ) => (
    <Field label={label} error={told(field)}>
      {(id, note) => (
        <input
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(told(field))}
          aria-required
          className="input num"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onBlur={() => setVisited([...visited, field])}
          onChange={(event) => {
            setRefused(undefined);
            put(event.target.value);
          }}
        />
      )}
    </Field>
  );
  const doing =
    way === "auction"
      ? t("Publishing", "جارٍ النشر")
      : way === "assign"
        ? t("Assigning", "جارٍ الإسناد")
        : t("Closing", "جارٍ الإغلاق");
  const before =
    from.min_points !== null && from.max_points !== null
      ? t(
          `Bidders were asked for ${figure(from.min_points)} to ${figure(from.max_points)}${part ? "" : " each"}. You may set another number.`,
          `كان المطلوب من المتقدمين من ${figure(from.min_points)} إلى ${figure(from.max_points)}${part ? "" : " للوحدة"}. يمكنك تحديد رقم آخر.`,
        )
      : null;
  return (
    <>
      {stage(way === "auction" && !part && lots.length > 0 ? lots : undefined)}
      <form
        ref={root}
        className="rest raised"
        noValidate
        aria-busy={busy}
        onSubmit={(event) => void act(event)}
      >
        <h2 dir="auto">
          {part
            ? t(`${what} is still open`, `ما زال مفتوحًا: ${what}`)
            : t(`${what} left`, `يتبقى ${what}`)}
        </h2>
        <Choice
          label={t("What to do with it", "ماذا تفعل به")}
          value={way}
          onChange={(next) => {
            setWay(next);
            setTried(false);
            setRefused(undefined);
          }}
          options={[
            {
              value: "auction",
              label: (
                <>
                  <Gavel size={16} />
                  {t("Put back in auction", "أعده إلى المزاد")}
                </>
              ),
            },
            ...(lot.rules.assign
              ? [
                  {
                    value: "assign" as const,
                    label: (
                      <>
                        <UserPlus size={16} />
                        {t("Assign to someone", "أسنده إلى شخص")}
                      </>
                    ),
                  },
                ]
              : []),
            {
              value: "drop",
              label: (
                <>
                  <X size={16} />
                  {t("Not needed", "لم يعد مطلوبًا")}
                </>
              ),
            },
          ]}
        />
        {way === "auction" && (
          <>
            {!part && left > 1 && (
              <Dial
                slide
                label={t(`How many ${unitName} in one lot`, `حجم الحصة الواحدة (${unitName})`)}
                value={size}
                onChange={setSize}
                min={least}
                max={left}
                error={
                  tried && !lots.length
                    ? t(
                        `Enter a number from ${least} to ${figure(left)}.`,
                        `أدخل رقمًا من ${least} إلى ${figure(left)}.`,
                      )
                    : undefined
                }
              />
            )}
            {(uses.min || uses.max) && (
              <div className="pair">
                {uses.min &&
                  box(
                    "min",
                    part
                      ? t("Minimum points", "الحد الأدنى للنقاط")
                      : t("Lowest points each", "أقل نقاط للوحدة"),
                    min,
                    setMin,
                  )}
                {uses.max &&
                  box(
                    "max",
                    part
                      ? t("Maximum points", "الحد الأقصى للنقاط")
                      : t("Highest points each", "أعلى نقاط للوحدة"),
                    max,
                    setMax,
                  )}
              </div>
            )}
            <Group label={t("Auction length", "مدة المزاد")}>
              <Choice
                label={t("Auction length", "مدة المزاد")}
                value={String(length)}
                onChange={(value) => setHours(Number(value))}
                options={[
                  ...new Set([...lengthChoices(settings), ...(length ? [length] : [])]),
                ].map((n) => ({
                  value: String(n),
                  label: count(n, ["hour", "hours"], ["ساعة واحدة", "ساعتان", "ساعات", "ساعة"]),
                }))}
              />
            </Group>
          </>
        )}
        {way === "assign" && (
          <>
            <PersonField
              draft={draft}
              set={(change) => {
                setRefused(undefined);
                setDraft({ ...draft, ...change });
              }}
              errors={
                tried ? { ...(who ? { person: who } : {}), ...(reason ? { reason } : {}) } : {}
              }
              settings={settings}
              members={members}
              reasonNeeded={reasonNeeded}
            />
            <div className={part ? "dials is-one" : "dials"}>
              {!part && (
                <Dial
                  slide
                  label={t(`How many ${unitName}`, `العدد (${unitName})`)}
                  value={units}
                  onChange={setUnits}
                  min={1}
                  max={left}
                  error={
                    tried && units === null
                      ? t(
                          `Enter a number from 1 to ${figure(left)}.`,
                          `أدخل رقمًا من 1 إلى ${figure(left)}.`,
                        )
                      : undefined
                  }
                />
              )}
              <Dial
                label={part ? t("Points", "النقاط") : t("Points for each one", "النقاط لكل وحدة")}
                value={price}
                onChange={setPrice}
                min={step}
                max={null}
                step={step}
                error={
                  large ??
                  (tried && part && price !== null && pointsProblem(text(price), settings)
                    ? l(pointsProblem(text(price), settings)!)
                    : tried && !price
                      ? t("Enter the points.", "أدخل النقاط.")
                      : undefined)
                }
              />
            </div>
            {before && <p className="hint">{before}</p>}
          </>
        )}
        {way === "drop" && (
          <p className="mid">
            {lot.pieces.length
              ? t(
                  "It closes without being done. The people who already won keep their work.",
                  "يُغلق دون تنفيذ، ويحتفظ الفائزون بأعمالهم.",
                )
              : t("It closes without being done.", "يُغلق دون تنفيذ.")}
          </p>
        )}
        {refused && (
          <p className="field-error" role="alert">
            {refused}
          </p>
        )}
        <Button kind={way === "drop" ? "danger" : "solid"} type="submit" aria-disabled={busy}>
          {busy
            ? doing
            : way === "auction"
              ? part
                ? t("Publish this part", "انشر هذا الجزء")
                : t(
                    `Publish ${count(lots.length || 1, ["lot", "lots"], ["", "", "", ""])}`,
                    `انشر ${count(lots.length || 1, ["", ""], ["حصة واحدة", "حصتين", "حصص", "حصة"])}`,
                  )
              : way === "assign"
                ? total === null
                  ? t("Assign", "أسند")
                  : part
                    ? t(`Assign for ${points(total)}`, `أسند مقابل ${points(total)}`)
                    : t(
                        `Assign ${say(units!, unit)} for ${points(total)}`,
                        `أسند ${say(units!, unit)} مقابل ${points(total)}`,
                      )
                : t(`Close ${what}`, `أغلق ${what}`)}
        </Button>
      </form>
    </>
  );
}

/** Nothing is left to decide. Said with the seal, and with the way back to the board. */
export function RestDone({ data }: { data: LotData }) {
  const { t, count } = useText();
  const { lot } = data;
  const waiting = lot.pieces.filter((one) => one.state === "auction").length;
  const closed =
    lot.kind === "bulk"
      ? shareOut(lot).closed > 0
      : lot.parts.some((part) => part.decided === "dropped");
  const people = lot.pieces.some((one) => one.person);
  return (
    <div className="rest-done raised">
      <span className="rest-seal" aria-hidden="true">
        <Check size={26} />
      </span>
      <h2>
        {waiting
          ? t(
              `${count(waiting, ["auction is", "auctions are"], ["", "", "", ""])} open for the rest`,
              `ما بقي معروض في ${count(waiting, ["", ""], ["مزاد واحد", "مزادين", "مزادات", "مزادًا"])}`,
            )
          : closed
            ? people
              ? t("Nothing is left to hand out", "لم يبقَ ما يُسند")
              : t("Closed without being done", "أُغلق دون تنفيذ")
            : t("Everything has someone", "لكل شيء من ينفّذه")}
      </h2>
      {people && (
        <p>
          {t(
            "Each person's piece is now a card of its own on the board.",
            "صار لكل شخص بطاقة مستقلة على اللوحة.",
          )}
        </p>
      )}
      <Link
        to="/auction-houses/$houseId"
        params={{ houseId: data.house.id }}
        className="btn btn-solid"
      >
        {t("Open the board", "افتح اللوحة")}
      </Link>
    </div>
  );
}

/** Every piece that became a task of its own, each opening it. */
export function Pieces({ data }: { data: LotData }) {
  const { t, points } = useText();
  const units = useUnits();
  const { lot } = data;
  if (!lot.pieces.length) return null;
  const states = {
    auction: t("In auction", "في المزاد"),
    held: t("In work", "قيد التنفيذ"),
    done: t("Finished", "انتهت"),
    archived: t("Archived", "مؤرشفة"),
  };
  return (
    <section className="lot-pieces" aria-labelledby="pieces-title">
      <h2 id="pieces-title">{t("Given out so far", "ما وُزّع حتى الآن")}</h2>
      <ul>
        {lot.pieces.map((piece) => (
          <li key={piece.task_id}>
            <Link
              to={
                piece.state === "auction"
                  ? "/auction-houses/task/$taskId/bids"
                  : "/auction-houses/task/$taskId"
              }
              params={{ taskId: piece.task_id }}
            >
              {piece.person ? (
                <Face who={piece.person} size={34} />
              ) : (
                <span className="piece-mark" aria-hidden="true">
                  <Gavel size={17} />
                </span>
              )}
              <span>
                <strong dir="auto">
                  {piece.units !== null
                    ? units(piece.units, lot.unit)
                    : lot.parts.find((part) => part.id === piece.part_id)?.title}
                </strong>
                <small dir="auto">
                  {piece.person?.name ?? t("Nobody yet", "لا أحد بعد")}
                  {piece.points !== null &&
                    t(`, ${points(piece.points)}`, `، ${points(piece.points)}`)}
                </small>
              </span>
              <Badge
                tone={
                  piece.state === "done" ? "good" : piece.state === "auction" ? "info" : "quiet"
                }
              >
                {states[piece.state]}
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
