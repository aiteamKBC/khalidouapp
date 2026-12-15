// Point-in-time work for this admin. Entries the admin can't act on (null in
// the response) are hidden; each row has a verb-first button to the page.
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import {
  formatNumber,
  needsEntries,
  type NeedsKey,
  type OverviewStats,
} from "../../../model/overview";

const copy = (t: OverviewStrings): Record<NeedsKey, { label: string; action: string }> => ({
  requests: { label: t.needs.requests, action: t.needs.requestsAction },
  codes_ready: { label: t.needs.codes, action: t.needs.codesAction },
  to_mark: { label: t.needs.toMark, action: t.needs.toMarkAction },
  held_results: { label: t.needs.held, action: t.needs.heldAction },
});

export function NeedsAction({
  t,
  needs,
}: {
  t: OverviewStrings;
  needs: OverviewStats["needs_action"];
}) {
  const entries = needsEntries(needs);
  if (entries.length === 0) return null;
  const words = copy(t);
  const allClear = entries.every((entry) => entry.count === 0);
  return (
    <Card className="overflow-hidden p-0" role="region" aria-labelledby="asm-ov-needs">
      <div className="asm-ov-panel-head border-b border-border px-5 py-3">
        <h2 id="asm-ov-needs" className="asm-ov-panel-title">
          {t.needs.title}
        </h2>
        {allClear ? <p className="asm-ov-panel-note">{t.needs.allClear}</p> : null}
      </div>
      <ul className="asm-ov-needs">
        {entries.map((entry) => (
          <li key={entry.key} className="asm-ov-need">
            <span className="asm-ov-need-count" data-zero={entry.count === 0}>
              {formatNumber(t.lang, entry.count, 0)}
            </span>
            <span className="asm-ov-need-label">{words[entry.key].label}</span>
            <Link
              to={entry.link.to}
              search={entry.link.search}
              className={buttonVariants({
                variant: entry.count > 0 ? "default" : "outline",
                size: "sm",
              })}
            >
              {words[entry.key].action}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
