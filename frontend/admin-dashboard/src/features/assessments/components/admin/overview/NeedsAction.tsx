// Point-in-time work for this admin. Entries the admin can't act on (null in
// the response) are hidden; only non-zero rows show, highest first, each with
// a verb-first button. All zero collapses to one "nothing is waiting" row.
import { Link } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import { buttonVariants } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  formatNumber,
  needsView,
  type NeedsKey,
  type OverviewStats,
} from "../../../model/overview";

const copy = (t: OverviewStrings): Record<NeedsKey, { label: string; action: string }> => ({
  requests: { label: t.needs.requests, action: t.needs.requestsAction },
  codes_ready: { label: t.needs.codes, action: t.needs.codesAction },
  to_mark: { label: t.needs.toMark, action: t.needs.toMarkAction },
  held_results: { label: t.needs.held, action: t.needs.heldAction },
  forced_to_review: { label: t.needs.forced, action: t.needs.forcedAction },
  open_problem_reports: { label: t.needs.reports, action: t.needs.reportsAction },
});

export function NeedsAction({
  t,
  needs,
}: {
  t: OverviewStrings;
  needs: OverviewStats["needs_action"];
}) {
  const view = needsView(needs);
  if (view.kind === "hidden") return null;
  const words = copy(t);
  if (view.kind === "clear")
    // Every count is 0: one short row so the survey card and charts move up.
    return (
      <Card className="asm-ov-clear" role="region" aria-labelledby="asm-ov-needs">
        <CircleCheck aria-hidden="true" className="asm-ov-clear-icon" />
        <h2 id="asm-ov-needs" className="asm-ov-panel-title">
          {t.needs.title}
        </h2>
        <p className="asm-ov-panel-note">{t.needs.allClear}</p>
      </Card>
    );
  return (
    <Card className="overflow-hidden p-0" role="region" aria-labelledby="asm-ov-needs">
      <div className="asm-ov-panel-head border-b border-border px-5 py-3">
        <h2 id="asm-ov-needs" className="asm-ov-panel-title">
          {t.needs.title}
        </h2>
      </div>
      <ul className="asm-ov-needs">
        {view.rows.map((entry) => (
          <li key={entry.key} className="asm-ov-need">
            <span className="asm-ov-need-count">{formatNumber(t.lang, entry.count, 0)}</span>
            <span className="asm-ov-need-label">{words[entry.key].label}</span>
            <Link
              to={entry.link.to}
              search={entry.link.search}
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              {words[entry.key].action}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
