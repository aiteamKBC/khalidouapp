// Assignments: every "Who is this for?" rule in one list (HR: all; a team
// leader: rules of the tests he wrote). The staff survey is a fixed row.
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import {
  DELIVERY_TEXT,
  RULE_STATUS_TEXT,
  SOURCE_TEXT,
  canAssignTests,
  countText,
  timingPhrase,
  type Delivery,
  type FixedRow,
  type Rule,
  type RuleFilters,
  type RuleStatus,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { useRules } from "../../queries/assignments";
import { AssessmentsPage, Badge, Empty, Pager, QueryState } from "./AdminParts";
import { formatDay, useDebounced } from "./admin-ui";
import { RuleActionsMenu, RuleStatusBadge } from "./assignments-ui";
import { RuleEditorDialog } from "./RuleEditor";

const ANY = "any";
const PAGE_SIZE = 25;

export function AssignmentsPage() {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const [filters, setFilters] = useState<RuleFilters>({
    status: "",
    delivery: "",
    instrument_id: "",
    source: "",
    search: "",
    page: 1,
    page_size: PAGE_SIZE,
  });
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText, 300);
  const rules = useRules({ ...filters, search });
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const set = (patch: Partial<RuleFilters>) =>
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  const filtered = Boolean(filters.status || filters.delivery || search.trim());

  return (
    <AssessmentsPage
      title={tx("Assignments")}
      description={
        access?.is_hr
          ? tx("Who gets each test, how and when. Ending or pausing a rule never removes results.")
          : tx(
              "Who gets the tests you wrote, in your teams. Ending or pausing a rule never removes results.",
            )
      }
      actions={
        canAssignTests(access) ? (
          <Button onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> {tx("Assign a test")}
          </Button>
        ) : null
      }
    >
      <Card className="mb-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="w-60"
            placeholder={tx("Search test or audience")}
            aria-label={tx("Search rules")}
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
              set({});
            }}
          />
          <Select
            value={filters.status || ANY}
            onValueChange={(value) => set({ status: value === ANY ? "" : (value as RuleStatus) })}
          >
            <SelectTrigger aria-label={tx("Status")} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{tx("Any status")}</SelectItem>
              {(Object.keys(RULE_STATUS_TEXT) as RuleStatus[]).map((status) => (
                <SelectItem key={status} value={status}>
                  {tx.label(RULE_STATUS_TEXT[status])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filters.delivery || ANY}
            onValueChange={(value) => set({ delivery: value === ANY ? "" : (value as Delivery) })}
          >
            <SelectTrigger aria-label={tx("Delivery")} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{tx("Any delivery")}</SelectItem>
              {(Object.keys(DELIVERY_TEXT) as Delivery[]).map((delivery) => (
                <SelectItem key={delivery} value={delivery}>
                  {tx.label(DELIVERY_TEXT[delivery])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Card>
      <Card className="p-0">
        <QueryState query={rules} subject={tx("assignments")}>
          {(page) => {
            // The list asks the server for the delivery too; this keeps the page honest
            // if an older server ignores that filter.
            const items = filters.delivery
              ? page.items.filter((rule) => rule.delivery === filters.delivery)
              : page.items;
            const fixed = filtered ? [] : page.fixed;
            if (items.length === 0 && fixed.length === 0)
              return (
                <div className="p-4">
                  <Empty
                    title={
                      filtered
                        ? tx("No rules match these filters")
                        : tx("No tests are assigned yet")
                    }
                  >
                    {filtered
                      ? tx("Clear the filters to see every rule.")
                      : tx("Use “Assign a test”, or open a test in the bank and add an audience.")}
                  </Empty>
                </div>
              );
            return (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{tx("Test")}</TableHead>
                        <TableHead>{tx("Who")}</TableHead>
                        <TableHead>{tx("How")}</TableHead>
                        <TableHead>{tx("When")}</TableHead>
                        <TableHead className="text-right">{tx("Reached")}</TableHead>
                        <TableHead className="text-right">{tx("Done")}</TableHead>
                        <TableHead className="text-right">{tx("Overdue")}</TableHead>
                        <TableHead>{tx("Status")}</TableHead>
                        <TableHead className="text-right">
                          <span className="sr-only">{tx("Actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {fixed.map((row) => (
                        <FixedRuleRow
                          key={row.kind}
                          row={row}
                          canSchedule={Boolean(access?.is_hr)}
                        />
                      ))}
                      {items.map((rule) => (
                        <RuleRow key={rule.id} rule={rule} onEdit={setEditing} />
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="px-4 pb-3">
                  <Pager
                    meta={{
                      page: page.page,
                      page_size: page.page_size,
                      total: page.total,
                      total_pages: Math.ceil(page.total / Math.max(1, page.page_size)),
                    }}
                    onPage={(next) => setFilters((current) => ({ ...current, page: next }))}
                  />
                </div>
              </>
            );
          }}
        </QueryState>
      </Card>
      {editing ? (
        <RuleEditorDialog
          rule={editing === "new" ? undefined : editing}
          close={() => setEditing(null)}
        />
      ) : null}
    </AssessmentsPage>
  );
}

function FixedRuleRow({ row, canSchedule }: { row: FixedRow; canSchedule: boolean }) {
  const tx = useAdminText();
  return (
    <TableRow className="asm-fixed-row">
      <TableCell>
        <span className="font-medium">{row.title}</span>
        <div className="text-xs text-muted-foreground">
          {tx("Always goes to everyone; it can't be narrowed.")}
        </div>
      </TableCell>
      <TableCell className="text-sm">{row.audience_phrase}</TableCell>
      <TableCell className="text-sm">{tx.label(DELIVERY_TEXT[row.delivery])}</TableCell>
      <TableCell className="text-sm">{row.timing}</TableCell>
      <TableCell className="text-right tabular-nums">{row.reached_count}</TableCell>
      <TableCell className="text-right tabular-nums">{row.completed_count}</TableCell>
      <TableCell className="text-right text-muted-foreground">—</TableCell>
      <TableCell>
        <Badge status="active" label={tx("Always on")} />
      </TableCell>
      <TableCell className="text-right">
        {canSchedule ? (
          <Link to="/assessments/schedule" className="text-sm underline underline-offset-4">
            {tx("Schedule")}
          </Link>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function RuleRow({ rule, onEdit }: { rule: Rule; onEdit: (rule: Rule) => void }) {
  const tx = useAdminText();
  const counted = rule.last_evaluated_at;
  return (
    <TableRow>
      <TableCell>
        <Link
          to="/assessments/bank/$instrumentId"
          params={{ instrumentId: rule.instrument.id }}
          className="font-medium hover:underline"
        >
          {rule.instrument.title}
        </Link>
        <div className="text-xs text-muted-foreground">
          {rule.instrument.code}
          {rule.source !== "manual" ? `, ${tx.label(SOURCE_TEXT[rule.source]).toLowerCase()}` : ""}
        </div>
      </TableCell>
      <TableCell className="max-w-xs text-sm">
        {rule.audience_phrase}
        {rule.saved_audience ? (
          <div className="text-xs text-muted-foreground">
            {tx("Saved audience:")} {rule.saved_audience.name}
          </div>
        ) : null}
      </TableCell>
      <TableCell className="text-sm">{tx.label(DELIVERY_TEXT[rule.delivery])}</TableCell>
      <TableCell className="max-w-xs text-sm">{timingPhrase(rule, formatDay)}</TableCell>
      <TableCell className="text-right tabular-nums">
        {countText(rule.reached_count, counted)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {counted === null ? "—" : rule.completed_count}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {rule.delivery !== "assigned" || counted === null ? "—" : rule.overdue_count}
      </TableCell>
      <TableCell>
        <RuleStatusBadge rule={rule} />
      </TableCell>
      <TableCell className="text-right">
        <RuleActionsMenu rule={rule} onEdit={onEdit} />
      </TableCell>
    </TableRow>
  );
}
