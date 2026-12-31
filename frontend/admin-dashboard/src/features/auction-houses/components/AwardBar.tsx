import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Gavel } from "../kit/icons";
import { Button, Field } from "../kit/kit";
import { whatChanged } from "../model/award";
import {
  askedFor,
  checkReasons,
  type Asked,
  type AwardErrors,
  type Reasons,
} from "../model/compare";
import { explain } from "../model/messages";
import { HouseError, type Comparison } from "../model/types";
import { useReread } from "../queries/tasks";
import { CloseNow } from "./AuctionControls";
import { useAuction } from "./AuctionLayout";

const NONE: Asked = { choice: false, limit: false };
/** "Salma, Rami and Lina", in the reader's language. */
export function useNames() {
  const { lang } = useText();
  const list = new Intl.ListFormat(lang === "ar" ? "ar" : "en-GB", { type: "conjunction" });
  return (names: string[]) => list.format(names);
}

/** Why someone gets more than the house limit of open tasks. */
export function overLimitQuestion(
  t: (en: string, ar: string) => string,
  names: (list: string[]) => string,
  people: string[],
  limit: number | null,
): string {
  const who = people.length ? names(people) : null;
  return limit === null
    ? t(
        `Why should ${who ?? "they"} take more?`,
        `لماذا تُسند مهام إضافية${who ? ` إلى ${who}` : ""}؟`,
      )
    : t(
        `Why ${who ?? "these people"}, over the limit of ${limit} open tasks?`,
        `لماذا ${who ?? "هذا الاختيار"} رغم تجاوز حد المهام المفتوحة (${limit})؟`,
      );
}

/** Stays in view once something is chosen: what is about to happen, and the reasons it needs. */
export function AwardBar({
  data,
  open,
  choice,
  head,
  sub,
  lot,
  needs: own,
  why,
  label,
  onAward,
  onLeave,
}: {
  data: Comparison;
  open: boolean;
  /** Names what is chosen now. What the server refused was about that choice and goes away with it. */
  choice: string;
  head: ReactNode;
  sub: ReactNode;
  lot?: boolean;
  needs: Asked;
  why: {
    choice: string;
    /** `names`: the people the server says are over the limit; empty when the screen already knew. */ limit: (
      names: string[],
    ) => string;
  };
  label: string;
  onAward: (needs: Asked, reasons: Reasons) => Promise<void>;
  onLeave: () => void;
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const reread = useReread(data.task.id);
  const [reasons, setReasons] = useState<Reasons>({ choice: "", limit: "" });
  const [answer, setAnswer] = useState<{
    about: string;
    asked: Asked;
    names: string[];
    text: string;
  } | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const guard = useRef(false);
  // Closing from here swaps the question for the award form, so the focus moves to its first control.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body)
      form.current?.querySelector<HTMLElement>("input, button")?.focus();
    wasOpen.current = open;
  }, [open]);
  const refused = answer?.about === choice ? answer : null;
  const asked = refused?.asked ?? NONE;
  const needs: Asked = { choice: own.choice || asked.choice, limit: own.limit || asked.limit };
  const errors: AwardErrors = tried ? checkReasons(needs, reasons) : {};
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (guard.current) return;
    setTried(true);
    if (Object.keys(checkReasons(needs, reasons)).length)
      return requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    guard.current = true;
    setBusy(true);
    setAnswer(null);
    try {
      await onAward(needs, reasons);
    } catch (error) {
      const more = error instanceof HouseError ? askedFor(error.code, error.details) : NONE;
      const ids =
        error instanceof HouseError && Array.isArray(error.details.people)
          ? error.details.people
          : [];
      // The new question starts clean; the refusal above says why it appeared.
      if (more.choice || more.limit) setTried(false);
      const now = await reread();
      const text = [explain(error), ...(now ? whatChanged(data, now) : [])].map(l).join(" ");
      setAnswer({
        about: choice,
        asked: { choice: asked.choice || more.choice, limit: asked.limit || more.limit },
        names: data.bids.filter((bid) => ids.includes(bid.person.id)).map((bid) => bid.person.name),
        text,
      });
      // The bar may go away with the bids it was about, so this has to be said outside it.
      const changed = error instanceof HouseError && error.code === "AWARD_CHANGED";
      if (changed || (now && now.auction.state !== data.auction.state))
        notify({
          bad: true,
          house: data.house,
          title: t("Nothing was awarded", "لم تتم الترسية"),
          body: text,
        });
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };
  const field = (key: keyof Reasons, question: string) =>
    needs[key] && (
      <Field
        label={question}
        error={errors[key] && l(errors[key])}
        hint={t(
          "Kept with the award. Bidders never see it.",
          "يُحفظ مع قرار الترسية ولا يراه المتقدمون.",
        )}
      >
        {(id, note) => (
          <input
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(errors[key])}
            aria-required
            maxLength={1000}
            className="input"
            dir="auto"
            value={reasons[key]}
            onChange={(event) => setReasons((now) => ({ ...now, [key]: event.target.value }))}
          />
        )}
      </Field>
    );
  const look = `award-bar${lot ? " kind-award" : ""}`;
  if (open)
    return (
      <div className={look} role="region" aria-label={t("Your choice", "اختيارك")}>
        <div role="status">
          <strong>{head}</strong>
          <p>
            {t(
              "The auction is still open, so a better bid may arrive. It must close before you award the task.",
              "ما زال المزاد مفتوحًا وقد يصل عرض أفضل. يجب إغلاقه قبل ترسية المهمة.",
            )}
          </p>
        </div>
        {closing ? (
          <CloseNow data={data} done={() => setClosing(false)} />
        ) : (
          <div className="row">
            <Button kind="solid" onClick={() => setClosing(true)}>
              {t("Close now", "أغلق الآن")}
            </Button>
            <Button kind="quiet" onClick={onLeave}>
              {t("Wait for more bids", "انتظر عروضًا أخرى")}
            </Button>
          </div>
        )}
      </div>
    );
  return (
    <form
      ref={form}
      className={look}
      noValidate
      aria-label={t("Award the task", "ترسية المهمة")}
      aria-busy={busy}
      onSubmit={(event) => void send(event)}
    >
      <div role="status">
        <strong>{head}</strong>
        {sub && <p>{sub}</p>}
      </div>
      {field("choice", why.choice)}
      {field("limit", why.limit(refused?.names ?? []))}
      {refused && (
        <p className="field-error award-refused" role="alert">
          {refused.text}
        </p>
      )}
      <div className="row">
        <Button
          kind="solid"
          type="submit"
          icon={lot ? <Gavel size={17} /> : undefined}
          aria-disabled={busy}
        >
          {busy ? t("Awarding", "جارٍ الترسية") : label}
        </Button>
        <Button kind="quiet" onClick={onLeave}>
          {lot ? t("Clear the choice", "ألغِ الاختيار") : t("Keep comparing", "تابع المقارنة")}
        </Button>
      </div>
    </form>
  );
}
