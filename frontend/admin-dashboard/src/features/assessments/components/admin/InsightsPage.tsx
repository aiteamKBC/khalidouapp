import { useState } from "react";
import { Plus, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SurveyAction, SurveyDimensionLabel, SurveyInsights } from "../../model/contracts";
import { SMALL_GROUP, dimensionLabel, formatScore, shapeInsights } from "../../model/admin-results";
import { errorCode, errorMessage } from "../../queries/admin-common";
import {
  useSurveyActionMutations,
  useSurveyActions,
  useSurveyInsights,
  useSurveyWindows,
} from "../../queries/admin-survey";
import { AssessmentsPage, Badge, Empty, Field, QueryState } from "./AdminParts";
import { formatDay } from "./admin-ui";

const LATEST = "latest";
const NONE = "none";
const ACTION_STATUS = {
  open: { label: "Open", tone: "pending" },
  done: { label: "Done", tone: "complete" },
  dropped: { label: "Dropped", tone: "inactive" },
} as const;

export function InsightsPage() {
  const windows = useSurveyWindows();
  const [windowId, setWindowId] = useState(LATEST);
  const chosen = windowId === LATEST ? undefined : windowId;
  const insights = useSurveyInsights(chosen);
  return (
    <AssessmentsPage
      title="Survey insights"
      description="Average answers by team and for the whole company, 1 to 10. Every figure shows how many responses it rests on."
      actions={
        <Select value={windowId} onValueChange={setWindowId}>
          <SelectTrigger aria-label="Survey window" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={LATEST}>Latest closed window</SelectItem>
            {(windows.data ?? []).map((window) => (
              <SelectItem key={window.id} value={window.id}>
                {window.period}
                {window.status === "closed"
                  ? ` (${window.response_count} responses)`
                  : window.status === "open"
                    ? " (open now)"
                    : " (not open yet)"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-[var(--admin-amber-soft)] p-3 text-sm">
        <TriangleAlert
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--admin-amber)]"
          aria-hidden="true"
        />
        <p>
          No minimum group size is applied. Where a team has fewer than {SMALL_GROUP} responses, its
          averages may point to individual people: read them with care and don't try to work out who
          answered.
        </p>
      </div>
      {insights.isError && errorCode(insights.error) === "SURVEY_WINDOW_OPEN" ? (
        <Card className="p-5 text-sm">
          <p className="font-medium">This survey window is still open</p>
          <p className="mt-1 text-muted-foreground">
            Results appear after the window closes, so nobody reads answers while people are still
            responding. Participation counts are on the Schedule page meanwhile.
          </p>
        </Card>
      ) : insights.isError && errorCode(insights.error) === "SURVEY_NOT_FOUND" ? (
        <Empty title="No closed survey window yet">
          Results appear here once the first staff survey window has closed.
        </Empty>
      ) : (
        <QueryState query={insights} subject="survey insights">
          {(data) => (
            <>
              <InsightsTable data={data} />
              <Actions
                windowId={data.window_id}
                dimensions={data.dimension_labels}
                teams={data.teams.map((team) => ({ id: team.team_id, name: team.name }))}
              />
            </>
          )}
        </QueryState>
      )}
    </AssessmentsPage>
  );
}

function InsightsTable({ data }: { data: SurveyInsights }) {
  const shaped = shapeInsights(data);
  if (shaped.dimensions.length === 0) return <Empty title="No responses in this window" />;
  return (
    <Card className="mb-5 p-0">
      <Table>
        <caption className="sr-only">Average score per dimension, with response counts</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Group</TableHead>
            <TableHead scope="col" className="text-right">
              Responses
            </TableHead>
            {shaped.dimensions.map((dimension) => (
              <TableHead key={dimension} scope="col">
                {dimensionLabel(dimension, data.dimension_labels)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shaped.rows.map((row) => (
            <TableRow key={row.key} className={row.key === "company" ? "font-semibold" : undefined}>
              <TableCell scope="row">
                {row.name}
                {row.small ? (
                  <div className="asm-small-group font-normal">Small group, read with care</div>
                ) : null}
              </TableCell>
              <TableCell className="text-right font-mono-numeric">{row.responseCount}</TableCell>
              {row.values.map((value, index) => (
                <TableCell key={shaped.dimensions[index]} className="min-w-24">
                  <span className="font-mono-numeric">{formatScore(value)}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {" "}
                    (n={row.responseCount})
                  </span>
                  {value !== null ? (
                    <span className="asm-bar" aria-hidden="true">
                      <span style={{ width: `${Math.max(0, Math.min(100, value * 10))}%` }} />
                    </span>
                  ) : null}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

type Draft = {
  id: string | null;
  revision: number;
  title: string;
  description: string;
  dimension: string;
  team_id: string;
  owner_name: string;
  due_date: string;
  status: SurveyAction["status"];
};

function Actions({
  windowId,
  teams,
  dimensions,
}: {
  windowId: string;
  teams: { id: string; name: string }[];
  dimensions: SurveyDimensionLabel[];
}) {
  const actions = useSurveyActions(windowId);
  const mutations = useSurveyActionMutations();
  const [draft, setDraft] = useState<Draft | null>(null);
  const teamName = (id: string | null) =>
    id ? (teams.find((team) => team.id === id)?.name ?? "Team") : "Whole company";
  const save = () => {
    if (!draft) return;
    const fields = {
      title: draft.title.trim(),
      description: draft.description.trim(),
      owner_name: draft.owner_name.trim(),
      due_date: draft.due_date || null,
    };
    const done = {
      onSuccess: () => {
        toast.success("Action saved.");
        setDraft(null);
      },
    };
    if (draft.id)
      mutations.update.mutate(
        {
          id: draft.id,
          body: { ...fields, status: draft.status, expected_revision: draft.revision },
        },
        done,
      );
    else
      mutations.create.mutate(
        {
          ...fields,
          dimension: draft.dimension.trim(),
          window_id: windowId,
          team_id: draft.team_id || null,
        },
        done,
      );
  };
  const saveError = mutations.create.error ?? mutations.update.error;
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">Actions</h2>
          <p className="text-xs text-muted-foreground">
            What will change because of these results, who owns it, and by when.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() =>
            setDraft({
              id: null,
              revision: 0,
              title: "",
              description: "",
              dimension: "",
              team_id: "",
              owner_name: "",
              due_date: "",
              status: "open",
            })
          }
        >
          <Plus className="h-4 w-4" /> Add action
        </Button>
      </div>
      <QueryState query={actions} subject="actions">
        {(rows) =>
          rows.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">No actions yet for this window.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>For</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Edit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="font-medium">{row.title}</div>
                      {row.dimension ? (
                        <div className="text-xs text-muted-foreground">
                          {dimensionLabel(row.dimension, dimensions)}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm">{teamName(row.team_id)}</TableCell>
                    <TableCell className="text-sm">{row.owner_name || "—"}</TableCell>
                    <TableCell className="text-sm">
                      {row.due_date ? formatDay(row.due_date) : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        status={ACTION_STATUS[row.status].tone}
                        label={ACTION_STATUS[row.status].label}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setDraft({
                            id: row.id,
                            revision: row.revision,
                            title: row.title,
                            description: row.description,
                            dimension: row.dimension,
                            team_id: row.team_id ?? "",
                            owner_name: row.owner_name,
                            due_date: row.due_date ?? "",
                            status: row.status,
                          })
                        }
                      >
                        Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        }
      </QueryState>
      {draft ? (
        <Dialog open onOpenChange={(open) => (!open ? setDraft(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{draft.id ? "Edit action" : "Add action"}</DialogTitle>
              <DialogDescription>
                Give it one owner and a date so it can be followed up.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <Field label="What will be done" htmlFor="action-title">
                <Input
                  id="action-title"
                  maxLength={240}
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </Field>
              <Field label="Details" htmlFor="action-description">
                <Textarea
                  id="action-description"
                  rows={3}
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="For">
                  <Select
                    value={draft.team_id || NONE}
                    disabled={Boolean(draft.id)}
                    onValueChange={(value) =>
                      setDraft({ ...draft, team_id: value === NONE ? "" : value })
                    }
                  >
                    <SelectTrigger aria-label="For">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Whole company</SelectItem>
                      {teams.map((team) => (
                        <SelectItem key={team.id} value={team.id}>
                          {team.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field
                  label="Dimension (optional)"
                  hint={
                    draft.id ? "The dimension can't change after the action is created." : undefined
                  }
                >
                  <Select
                    value={draft.dimension || NONE}
                    disabled={Boolean(draft.id)}
                    onValueChange={(value) =>
                      setDraft({ ...draft, dimension: value === NONE ? "" : value })
                    }
                  >
                    <SelectTrigger aria-label="Dimension">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No particular dimension</SelectItem>
                      {draft.dimension &&
                      !dimensions.some((entry) => entry.key === draft.dimension) ? (
                        <SelectItem value={draft.dimension}>
                          {dimensionLabel(draft.dimension, dimensions)}
                        </SelectItem>
                      ) : null}
                      {dimensions
                        .filter((entry) => entry.key.length <= 40)
                        .map((entry) => (
                          <SelectItem key={entry.key} value={entry.key}>
                            {dimensionLabel(entry.key, dimensions)}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Owner" htmlFor="action-owner">
                  <Input
                    id="action-owner"
                    maxLength={240}
                    value={draft.owner_name}
                    onChange={(event) => setDraft({ ...draft, owner_name: event.target.value })}
                  />
                </Field>
                <Field label="Due date" htmlFor="action-due">
                  <Input
                    id="action-due"
                    type="date"
                    value={draft.due_date}
                    onChange={(event) => setDraft({ ...draft, due_date: event.target.value })}
                  />
                </Field>
                {draft.id ? (
                  <Field label="Status">
                    <Select
                      value={draft.status}
                      onValueChange={(value) =>
                        setDraft({ ...draft, status: value as Draft["status"] })
                      }
                    >
                      <SelectTrigger aria-label="Status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(ACTION_STATUS).map(([value, entry]) => (
                          <SelectItem key={value} value={value}>
                            {entry.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
              </div>
            </div>
            {saveError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(saveError, "Couldn't save the action.")}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                disabled={!draft.title.trim()}
                loading={mutations.create.isPending || mutations.update.isPending}
                onClick={save}
              >
                Save action
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
