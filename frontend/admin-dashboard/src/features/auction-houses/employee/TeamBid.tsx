import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Modes, SplitEditor } from "../kit/Execution";
import { useText } from "../kit/i18n";
import { cleanCrew, leadPercent, valueOfShare, type Crew, type Option } from "../model/plan";
import { bidTotal, type Draft } from "../model/auctions";
import type { AuctionDetail, EmployeeClient } from "../model/types";

type Context = { lot: AuctionDetail; client: EmployeeClient };
type Names = Record<string, string>;

function useTeammates(
  lot: AuctionDetail,
  client: EmployeeClient,
  team: boolean,
  onNames?: Dispatch<SetStateAction<Names>>,
) {
  const [search, filter] = useState("");
  const [people, show] = useState<Option[]>([]);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!team) return;
    let live = true;
    const timer = setTimeout(() => {
      client
        .teammates(lot.task_id, search.trim())
        .then((rows) => {
          if (!live) return;
          show(rows);
          fail(false);
          onNames?.((old) => ({ ...old, ...Object.fromEntries(rows.map((p) => [p.id, p.name])) }));
        })
        .catch(() => {
          if (live) {
            fail(true);
            show([]);
          }
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, team, lot.task_id, search, onNames]);
  return { people, filter, failed };
}

export function BidCrew({
  lot,
  client,
  draft,
  set,
  onNames,
}: Context & {
  draft: Draft;
  set: (v: Partial<Draft>) => void;
  onNames: Dispatch<SetStateAction<Names>>;
}) {
  const { t } = useText();
  const team = lot.execution_mode === "team" || !!draft.crew;
  const { people, filter, failed } = useTeammates(lot, client, team, onNames);
  return (
    <section className="execution-plan">
      {lot.execution_mode === "either" && (
        <Modes
          value={team ? "team" : "solo"}
          set={(mode) => set({ crew: mode === "solo" ? undefined : (draft.crew ?? cleanCrew()) })}
        />
      )}
      {team && (
        <>
          <small>
            {t(
              "Invitees must confirm before the auction closes. A sealed bid is final.",
              "لازم المشاركين يوافقوا قبل إغلاق المزاد. العرض نهائي.",
            )}
          </small>
          {failed && (
            <span role="alert">
              {t("Search again to load teammates.", "ابحث مرة أخرى لتحميل الأسماء.")}
            </span>
          )}
          <SplitEditor
            lead={lot.me.name}
            crew={draft.crew}
            total={bidTotal(draft, lot)}
            people={people}
            filter={filter}
            max={lot.max_people ?? 20}
            keep={Math.max(1, lot.keep_percent ?? 1)}
            set={(crew) => set({ crew })}
          />
        </>
      )}
    </section>
  );
}

export function ReviewCrew({ crew, total, names }: { crew: Crew; total: number; names: Names }) {
  const { t } = useText();
  const pct = leadPercent(crew.members);
  return (
    <div className="crew-editor">
      <strong>
        {t("You", "أنت")} · {pct}% · {valueOfShare(total, pct)} {t("pts", "نقطة")}
      </strong>
      <span dir="auto">{crew.lead_job}</span>
      {crew.members.map((row) => (
        <div key={row.employee_id}>
          <strong>{names[row.employee_id] ?? t("Review teammate", "راجع المشارك")}</strong> ·{" "}
          {row.percent}% · {valueOfShare(total, row.percent)} {t("pts", "نقطة")}
          <div dir="auto">{row.job}</div>
        </div>
      ))}
    </div>
  );
}

export function TeamReplies({ client, lot, refresh }: Context & { refresh: () => void }) {
  const { t } = useText();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const answer = async (id: string, accept: boolean) => {
    if (busy) return;
    fail(false);
    wait(true);
    try {
      await client.respondToTeam(lot.task_id, id, accept);
      refresh();
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  };
  return (
    <section className="execution-plan">
      <strong>{t("Team invitations", "دعوات الفريق")}</strong>
      <small>
        {t(
          "Accepting commits you to one bid in this auction.",
          "الموافقة تلزمك بعرض واحد في هذا المزاد.",
        )}
      </small>
      {lot.invitations?.map((inv) => (
        <div key={inv.id}>
          <b>{inv.lead}</b> · {inv.percent}% · {inv.points} {t("pts", "نقطة")}
          <p dir="auto">{inv.job}</p>
          {inv.state === "waiting" ? (
            <div className="crew-head">
              {!lot.bid && !lot.invitations?.some((i) => i.state === "accepted") && (
                <button
                  type="button"
                  disabled={busy}
                  className="btn btn-solid"
                  onClick={() => void answer(inv.id, true)}
                >
                  {t("Accept role", "موافق")}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                className="btn btn-quiet"
                onClick={() => void answer(inv.id, false)}
              >
                {t("Decline", "رفض")}
              </button>
            </div>
          ) : (
            <strong>
              {inv.state === "accepted" ? t("Accepted", "وافقت") : t("Declined", "رفضت")}
            </strong>
          )}
        </div>
      ))}
      {failed && (
        <span role="alert">
          {t(
            "Could not save. Refresh and check the invitation.",
            "تعذر الحفظ. حدث الصفحة وراجع الدعوة.",
          )}
        </span>
      )}
    </section>
  );
}

/** Only a bid owner can see replaceable invitation IDs. The price and agreed shares stay fixed. */
export function BidChanges({ lot, client, refresh }: Context & { refresh: () => void }) {
  const { t } = useText();
  const [id, edit] = useState("");
  const [next, pick] = useState("");
  const [busy, wait] = useState(false);
  const [error, setError] = useState(false);
  const rows = lot.participants ?? [];
  const row = rows.find((r) => r.invitation_id === id);
  const { people, filter, failed } = useTeammates(lot, client, Boolean(row));
  if (!lot.bid || !rows.some((r) => r.invitation_id)) return null;
  const change = async (replacement: string | null) => {
    if (!row || busy) return;
    wait(true);
    setError(false);
    try {
      await client.replaceInvitation(lot.task_id, id, replacement);
      edit("");
      pick("");
      filter("");
    } catch {
      setError(true);
    } finally {
      wait(false);
      refresh();
    }
  };
  return (
    <section className="execution-plan">
      <strong>
        {t("Resolve invitations before bidding closes", "أكمل الدعوات قبل إغلاق المزاد")}
      </strong>
      <small>
        {t(
          "Your bid needs all replies to be accepted. Its total stays fixed.",
          "يلزم قبول جميع المشاركين. يظل مجموع نقاط العرض ثابتا.",
        )}
      </small>
      {rows.map(
        (r) =>
          r.invitation_id && (
            <button
              key={r.invitation_id}
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => {
                edit(id === r.invitation_id ? "" : r.invitation_id!);
                filter("");
                pick("");
                setError(false);
              }}
            >
              {t("Change invitation", "تعديل الدعوة")} · {r.name} · {r.percent}%
            </button>
          ),
      )}
      {row && (
        <fieldset key={id} disabled={busy} className="crew-editor">
          <strong>
            {row.name} · {row.job} · {valueOfShare(lot.bid.points, row.percent)} {t("pts", "نقطة")}
          </strong>
          <input
            type="search"
            className="input"
            aria-label={t("Find teammates", "بحث بالأسماء")}
            placeholder={t("Find teammates", "بحث بالأسماء")}
            maxLength={80}
            onChange={(e) => {
              pick("");
              filter(e.target.value);
            }}
          />
          {failed && (
            <small role="alert">
              {t("Search again to load teammates.", "ابحث مجددا لتحميل الأسماء.")}
            </small>
          )}
          <select
            className="input"
            value={next}
            onChange={(e) => pick(e.target.value)}
            aria-label={t("Replacement", "البديل")}
          >
            <option value="">{t("Choose a replacement", "اختر بديلا")}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-solid"
            disabled={!next || !people.some((p) => p.id === next)}
            onClick={() => void change(next)}
          >
            {t("Invite instead · same share", "دعوة البديل بنفس الحصة")}
          </button>
          {(rows.length > 1 || lot.execution_mode === "either") && (
            <button type="button" className="btn btn-quiet" onClick={() => void change(null)}>
              {rows.length > 1
                ? t("Take over this role and share", "أتولى الدور وأحصل على حصته")
                : t(
                    `Continue solo · ${lot.bid.points} pts`,
                    `أكمل بمفردي · ${lot.bid.points} نقطة`,
                  )}
            </button>
          )}
        </fieldset>
      )}
      {error && (
        <span role="alert">
          {t(
            "Invitation unchanged. Review the latest replies and try again.",
            "لم تتغير الدعوة. راجع آخر الردود وحاول مجددا.",
          )}
        </span>
      )}
    </section>
  );
}
