import { createFileRoute } from "@tanstack/react-router";
import { CyclePage } from "@/features/cycle-review/components/CyclePage";
import { validRange } from "@/features/cycle-review/model/ledger";

export const Route = createFileRoute("/_app/khaliduo-monitoring")({
  validateSearch: (search: Record<string, unknown>): { start?: string; end?: string } => {
    const { start, end } = search;
    return typeof start === "string" && typeof end === "string" && validRange({ start, end })
      ? { start, end }
      : {};
  },
  component: Monitoring,
});
function Monitoring() {
  const { start, end } = Route.useSearch();
  return <CyclePage initial={start && end ? { start, end } : undefined} />;
}
