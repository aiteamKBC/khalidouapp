import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Settings2, ShieldAlert, Unlock } from "../kit/icons";
import { Button, Empty, Face, Skeleton, Who } from "../kit/kit";
import { Reasons, Seal } from "../kit/seal";
import { showsStrikes } from "../model/access";
import { strikesOf } from "../model/seal";
import { HouseError, type PersonStrikes, type Strike, type StrikeBoard } from "../model/types";
import { useStrikes } from "../queries/strikes";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { CancelOne, GiveStrike, LiftBan } from "./strike-forms";

type Open =
  | { kind: "give"; own?: PersonStrikes }
  | { kind: "lift"; own: PersonStrikes }
  | { kind: "cancel"; own: PersonStrikes; strike: Strike };

/** Who may not bid, who still may, and why. Strikes come only from people: nothing here is counted by a clock. */
export function StrikesPage() {
  const { t } = useText();
  const { status } = useAuction();
  const inUse = showsStrikes(status);
  const strikes = useStrikes(inUse);
  const [open, setOpen] = useState<Open | null>(null);
  const board = strikes.data;
  const off =
    !inUse || (strikes.error instanceof HouseError && strikes.error.code === "STRIKES_OFF");
  const banAt = board?.rules.ban_at;
  return (
    <div className="page page-strikes" aria-busy={inUse && strikes.isPending}>
      <Bar
        icon={<ShieldAlert size={24} />}
        title={t("Strikes", "الإنذارات")}
        back={
          <Link to="/auction-houses" className="btn btn-quiet back">
            <ChevronLeft size={18} />
            <span>{t("Houses", "الدور")}</span>
          </Link>
        }
        fact={
          !off &&
          banAt !== undefined &&
          (banAt === 1
            ? t(
                "One strike bans a person from bidding in every house until an admin lifts the ban.",
                "إنذار واحد يحظر الشخص من التقديم في كل الدور حتى يرفع أحد المسؤولين الحظر.",
              )
            : t(
                `At ${banAt} strikes a person cannot bid in any house until an admin lifts the ban.`,
                `عند بلوغ الحد (${banAt}) لا يستطيع الشخص التقديم في أي دار حتى يرفع أحد المسؤولين الحظر.`,
              ))
        }
      >
        {!off && board && board.give_in.length > 0 && (
          <Button kind="solid" onClick={() => setOpen({ kind: "give" })}>
            {t("Give a strike", "أعطِ إنذارًا")}
          </Button>
        )}
        <LanguageButton />
      </Bar>
      {off ? (
        <Off />
      ) : board ? (
        <People board={board} open={setOpen} />
      ) : strikes.isPending ? (
        <Waiting />
      ) : (
        <FailedWith error={strikes.error} onRetry={() => void strikes.refetch()} />
      )}
      {open?.kind === "give" && (
        <GiveStrike
          {...(open.own ? { who: open.own.person, own: open.own } : {})}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "lift" && banAt !== undefined && (
        <LiftBan own={open.own} banAt={banAt} onClose={() => setOpen(null)} />
      )}
      {open?.kind === "cancel" && banAt !== undefined && (
        <CancelOne
          own={open.own}
          strike={open.strike}
          banAt={banAt}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function People({ board, open }: { board: StrikeBoard; open: (next: Open) => void }) {
  const { t, l, day } = useText();
  const { status } = useAuction();
  const { ban_at: banAt } = board.rules;
  if (!board.banned.length && !board.marked.length)
    return (
      <Empty art="seal" title={t("Nobody has a strike", "لا أحد لديه إنذار")}>
        {t(
          "Strikes are always given by hand. A missed deadline never gives one.",
          "تُعطى الإنذارات يدويًا دائمًا. فوات الموعد لا يعطي إنذارًا.",
        )}
      </Empty>
    );
  const reasons = (own: PersonStrikes) =>
    own.strikes.length > 0 && (
      <Reasons
        own={own.strikes}
        {...(own.can.cancel
          ? {
              act: (strike: Strike) => (
                <Button
                  kind="quiet"
                  className="strike-cancel"
                  onClick={() => open({ kind: "cancel", own, strike })}
                >
                  {t("Cancel this strike", "ألغِ هذا الإنذار")}
                </Button>
              ),
            }
          : {})}
      />
    );
  return (
    <>
      {board.banned.length > 0 && (
        <section className="strike-part">
          <h2 className="mid">{t("Banned from bidding", "محظورون من التقديم")}</h2>
          <div className="bans">
            {board.banned.map((own) => (
              <article key={own.person.id} className="ban raised">
                <div className="ban-cloth">
                  <Seal count={own.count} of={banAt} broken size={104} />
                </div>
                <div className="ban-who">
                  <Face who={own.person} size={56} />
                  <strong className="ban-name" dir="auto">
                    {own.person.name}
                  </strong>
                  {own.banned_since && (
                    <p>
                      {t(
                        `Banned since ${day(own.banned_since)}`,
                        `محظور منذ ${day(own.banned_since)}`,
                      )}
                    </p>
                  )}
                  <p>
                    {t(
                      "Keeps and finishes the work already held.",
                      "يحتفظ بالعمل الذي لديه وينهيه.",
                    )}
                  </p>
                </div>
                {reasons(own)}
                {own.can.lift ? (
                  <Button
                    kind="solid"
                    icon={<Unlock size={17} />}
                    onClick={() => open({ kind: "lift", own })}
                  >
                    {t("Lift the ban", "ارفع الحظر")}
                  </Button>
                ) : (
                  <p className="hint">
                    {status.is_admin
                      ? t("Another admin has to lift your ban.", "يرفع الحظر عنك مسؤول آخر.")
                      : t("Only an admin can lift the ban.", "رفع الحظر لأحد المسؤولين فقط.")}
                  </p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {board.marked.length > 0 && (
        <section className="strike-part">
          <h2 className="mid">{t("Still allowed to bid", "ما زال التقديم متاحًا لهم")}</h2>
          <ul className="strike-list">
            {board.marked.map((own) => (
              <li key={own.person.id} className="raised">
                <Seal count={own.count} of={banAt} broken={false} size={64} />
                <div>
                  <Who who={own.person} sub={l(strikesOf(own.count, banAt))} />
                </div>
                {reasons(own)}
                {own.can.strike && (
                  <Button
                    onClick={() => open({ kind: "give", own })}
                    aria-label={t(
                      `Give ${own.person.name} another strike`,
                      `أعطِ ${own.person.name} إنذارًا آخر`,
                    )}
                  >
                    {t("Give another", "أعطِ إنذارًا آخر")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Off() {
  const { t } = useText();
  const { status } = useAuction();
  return (
    <Empty
      art="seal"
      title={t("Strikes are not in use", "الإنذارات غير مستخدمة")}
      action={
        status.is_admin && (
          <Link
            to="/auction-houses/settings"
            search={{ group: "strikes" }}
            className="btn btn-solid"
          >
            <Settings2 size={16} />
            {t("Open the strike settings", "افتح إعدادات الإنذارات")}
          </Link>
        )
      }
    >
      {t(
        "No strikes count and nobody is banned while they are off. Earlier ones are kept, and count again when strikes are turned on.",
        "لا يُحتسب أي إنذار ولا يُحظر أحد ما دامت غير مفعّلة. تبقى الإنذارات السابقة محفوظة وتُحتسب من جديد عند التفعيل.",
      )}
    </Empty>
  );
}

const Waiting = () => {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the strikes", "جارٍ تحميل الإنذارات")}
      </p>
      <div className="bans" aria-hidden="true">
        {[0, 1].map((i) => (
          <Skeleton key={i} style={{ height: 380, borderRadius: 20 }} />
        ))}
      </div>
    </>
  );
};
