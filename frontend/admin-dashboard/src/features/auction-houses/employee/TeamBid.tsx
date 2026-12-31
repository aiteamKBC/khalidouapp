import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Modes, SplitEditor } from "../kit/Execution";
import { useText } from "../kit/i18n";
import { cleanCrew, leadPercent, valueOfShare, type Crew, type Option } from "../model/plan";
import { bidTotal, type Draft } from "../model/auctions";
import type { AuctionDetail, EmployeeClient } from "../model/types";

type Context = { lot: AuctionDetail; client: EmployeeClient };
type Names = Record<string, string>;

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
          onNames((old) => ({ ...old, ...Object.fromEntries(rows.map((p) => [p.id, p.name])) }));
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
  return (
    <section className="execution-plan">
      {lot.execution_mode === "either" && (
        <Modes
          value={team ? "team" : "solo"}
          set={(mode) => set({ crew: mode === "solo" ? undefined : cleanCrew() })}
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
