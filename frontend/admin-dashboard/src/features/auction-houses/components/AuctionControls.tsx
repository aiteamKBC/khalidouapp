import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Ban, Gavel, Hourglass } from "../kit/icons";
import { Button, Choice, Field } from "../kit/kit";
import { checkClosing, extensions, later, phaseOf } from "../model/compare";
import { explain } from "../model/messages";
import type { Comparison } from "../model/types";
import { useAuctionActions, useRefreshAuction } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";

type Step = "close" | "extend" | "cancel";
/** Closing early, adding time and cancelling. The same three in the task panel and beside the bids; each asks
 *  before it acts, and says who is affected. */
export function AuctionControls({
  data,
  offset,
  children,
}: {
  data: Comparison;
  offset: number;
  children?: ReactNode;
}) {
  const { t } = useText();
  const [step, setStep] = useState<Step | null>(null);
  const { can, auction } = data;
  const open = phaseOf(auction, Date.now() + offset) === "open";
  const row = useRef<HTMLDivElement>(null);
  // The question that had the focus is gone, so the focus goes back to the buttons it came from.
  const done = () => {
    setStep(null);
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("a, button")?.focus());
  };
  const button = (to: Step, icon: ReactNode, name: string, kind: "plain" | "danger" = "plain") => (
    <Button
      kind={kind}
      icon={icon}
      aria-expanded={step === to}
      onClick={() => setStep(step === to ? null : to)}
    >
      {name}
    </Button>
  );
  if (!children && !can.close && !can.extend && !can.cancel) return null;
  return (
    <div className="auction-controls">
      <div
        ref={row}
        className="row"
        role="group"
        aria-label={t("Run this auction", "إدارة هذا المزاد")}
      >
        {children}
        {can.close && open && button("close", <Gavel size={16} />, t("Close now", "أغلق الآن"))}
        {can.extend &&
          button(
            "extend",
            <Hourglass size={16} />,
            open
              ? t("Add time", "أضف وقتًا")
              : t("Open again with more time", "أعد فتحه بوقت إضافي"),
          )}
        {can.cancel &&
          button("cancel", <Ban size={16} />, t("Cancel the auction", "ألغِ المزاد"), "danger")}
      </div>
      {step === "close" && open && <CloseNow data={data} done={done} />}
      {step === "extend" && <AddTime data={data} offset={offset} done={done} />}
      {step === "cancel" && <CancelAuction data={data} done={done} />}
    </div>
  );
}

/** Runs one change; what the server refuses is said beside the button that was pressed. */
function useRun(taskId: string) {
  const { l } = useText();
  const refresh = useRefreshAuction();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return {
    busy,
    error,
    setError,
    run: async (change: () => Promise<unknown>) => {
      if (busy) return false;
      setBusy(true);
      setError(undefined);
      try {
        await change();
        return true;
      } catch (caught) {
        setError(l(explain(caught)));
        // Someone else may have closed, extended or awarded it meanwhile.
        refresh(taskId);
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}

export function CloseNow({ data, done }: { data: Comparison; done: () => void }) {
  const { t } = useText();
  const { notify } = useAuction();
  const { close } = useAuctionActions(data.task.id);
  const { busy, error, run } = useRun(data.task.id);
  const go = async () => {
    if (!(await run(() => close.mutateAsync()))) return;
    notify({
      title: t("Auction closed", "أُغلق المزاد"),
      body: data.task.title,
      house: data.house,
    });
    done();
  };
  return (
    <div className="confirm" role="group" aria-label={t("Close now", "أغلق الآن")} aria-busy={busy}>
      <p>
        {t(
          "Nobody can bid after this. You can then choose a winner, or open the auction again.",
          "لن يتمكن أحد من التقديم بعد ذلك. يمكنك بعدها اختيار الفائز أو إعادة فتح المزاد.",
        )}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <Button kind="solid" autoFocus aria-disabled={busy} onClick={() => void go()}>
          {busy ? t("Closing", "جارٍ الإغلاق") : t("Close the auction", "أغلق المزاد")}
        </Button>
        <Button kind="quiet" onClick={done}>
          {t("Keep it open", "أبقِه مفتوحًا")}
        </Button>
      </div>
    </div>
  );
}

/** A moment as `datetime-local` writes it: this computer's own time zone, without seconds. */
const localValue = (time: number) =>
  new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function AddTime({ data, offset, done }: { data: Comparison; offset: number; done: () => void }) {
  const { t, l, dateTime, count } = useText();
  const { notify } = useAuction();
  const { extend } = useAuctionActions(data.task.id);
  const { busy, error, setError, run } = useRun(data.task.id);
  const now = Date.now() + offset;
  const { closes_at } = data.auction;
  const ready = extensions(closes_at, now);
  const [hours, setHours] = useState<string>(
    ready.includes(24) ? "24" : ready.length ? String(ready[0]) : "other",
  );
  const [exact, setExact] = useState(() => localValue(later(closes_at, now, 24)));
  const to = hours === "other" ? new Date(exact).getTime() : later(closes_at, now, Number(hours));
  const go = async (event: FormEvent) => {
    event.preventDefault();
    const problem = checkClosing(to, closes_at, now);
    if (problem) return setError(l(problem));
    if (!(await run(() => extend.mutateAsync(new Date(to).toISOString())))) return;
    notify({
      title: t("Time added", "أُضيف الوقت"),
      body: t(
        `Bids are open until ${dateTime(new Date(to))}.`,
        `التقديم مفتوح حتى ${dateTime(new Date(to))}.`,
      ),
      house: data.house,
    });
    done();
  };
  return (
    <form className="confirm" noValidate aria-busy={busy} onSubmit={(event) => void go(event)}>
      <Choice
        label={t("Time to add", "الوقت الإضافي")}
        value={hours}
        onChange={(value) => {
          setError(undefined);
          setHours(value);
        }}
        options={[
          ...ready.map((n) => ({
            value: String(n),
            label: count(n, ["hour", "hours"], ["ساعة واحدة", "ساعتان", "ساعات", "ساعة"]),
          })),
          { value: "other", label: t("Exact time", "وقت محدد") },
        ]}
      />
      {hours === "other" && (
        <Field label={t("Closes at", "يُغلق في")} error={error}>
          {(id, note) => (
            <input
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(error)}
              type="datetime-local"
              className="input"
              dir="ltr"
              value={exact}
              min={localValue(Math.max(now, Date.parse(closes_at)))}
              max={localValue(now + 720 * 3_600_000)}
              onChange={(e) => {
                setError(undefined);
                setExact(e.target.value);
              }}
            />
          )}
        </Field>
      )}
      {Number.isFinite(to) && (
        <p>
          {t(
            `New closing time: ${dateTime(new Date(to))}`,
            `موعد الإغلاق الجديد: ${dateTime(new Date(to))}`,
          )}
        </p>
      )}
      {error && hours !== "other" && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <Button kind="solid" type="submit" aria-disabled={busy}>
          {busy ? t("Saving", "جارٍ الحفظ") : t("Add time", "أضف الوقت")}
        </Button>
        <Button kind="quiet" onClick={done}>
          {t("Leave it as it is", "اتركه كما هو")}
        </Button>
      </div>
    </form>
  );
}

function CancelAuction({ data, done }: { data: Comparison; done: () => void }) {
  const { t } = useText();
  const { notify } = useAuction();
  const { cancel } = useAuctionActions(data.task.id);
  const { busy, error, run } = useRun(data.task.id);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const missing = tried && !reason.trim();
  const go = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!reason.trim())
      return (event.currentTarget as HTMLFormElement).querySelector("textarea")?.focus();
    if (!(await run(() => cancel.mutateAsync(reason.trim())))) return;
    notify({
      title: t("Auction cancelled", "أُلغي المزاد"),
      body: t(
        `“${data.task.title}” is not open for bids any more.`,
        `لم تعد «${data.task.title}» مفتوحة للعروض.`,
      ),
      house: data.house,
    });
    done();
  };
  return (
    <form
      className="confirm is-danger"
      noValidate
      aria-busy={busy}
      onSubmit={(event) => void go(event)}
    >
      <p>
        {t(
          "Every bid is dropped and nobody wins. The people who bid are told. The task stays, so you can publish it again or give it to someone.",
          "تسقط كل العروض ولا يفوز أحد، ويُبلَّغ المتقدمون بذلك. تبقى المهمة، ويمكنك نشرها من جديد أو إسنادها مباشرة.",
        )}
      </p>
      <Field
        label={t("Reason (required)", "السبب (إلزامي)")}
        error={
          missing ? t("Write why this auction is cancelled.", "اكتب سبب إلغاء المزاد.") : undefined
        }
        hint={t("Kept in the task's history.", "يُحفظ في سجل المهمة.")}
      >
        {(id, note) => (
          <textarea
            id={id}
            autoFocus
            aria-describedby={note}
            aria-invalid={missing}
            aria-required
            maxLength={1000}
            rows={2}
            className="input"
            dir="auto"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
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
          {busy ? t("Cancelling", "جارٍ الإلغاء") : t("Cancel the auction", "ألغِ المزاد")}
        </Button>
        <Button kind="quiet" onClick={done}>
          {t("Keep the auction", "أبقِ المزاد")}
        </Button>
      </div>
    </form>
  );
}
