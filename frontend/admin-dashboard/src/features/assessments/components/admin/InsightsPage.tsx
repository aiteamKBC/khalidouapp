import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Download, Plus, RefreshCw, TriangleAlert } from "lucide-react";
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
import { actionPrefill } from "../../model/admin-survey";
import { downloadFailureMessage } from "../../model/downloads";
import type { ReportFormat } from "../../api/downloads";
import { useAssessmentAccess } from "../../queries/access";
import {
  useRefreshSurveyLive,
  useSurveyActionMutations,
  useSurveyActions,
  useSurveyInsights,
  useSurveyReportDownload,
  useSurveyWindows,
} from "../../queries/admin-survey";
import { AssessmentsPage, Badge, Empty, Field, QueryState } from "./AdminParts";
import { AnsweredCount, CloseSurveyButton, LiveBadge, ReadingCard } from "./SurveyLiveParts";
import { formatDay, formatWhen } from "./admin-ui";

const LATEST = "latest";
const NONE = "none";
const ACTION_STATUS = {
  open: { label: "Open", tone: "pending" },
  done: { label: "Done", tone: "complete" },
  dropped: { label: "Dropped", tone: "inactive" },
} as const;

export function InsightsPage() {
  const tx = useAdminText();
  const windows = useSurveyWindows();
  const access = useAssessmentAccess();
  const refresh = useRefreshSurveyLive();
  const [windowId, setWindowId] = useState(LATEST);
  const [refreshing, setRefreshing] = useState(false);
  const chosen = windowId === LATEST ? undefined : windowId;
  const insights = useSurveyInsights(chosen);
  const isHr = Boolean(access.data?.is_hr);
  const refreshNow = () => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  };
  return (
    <AssessmentsPage
      title={tx("Survey insights")}
      description={tx(
        "Average answers by team and for the whole company, 1 to 10. Every figure shows how many responses it rests on.",
      )}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={windowId} onValueChange={setWindowId}>
            <SelectTrigger aria-label={tx("Survey window")} className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={LATEST}>{tx("Open or latest window")}</SelectItem>
              {(windows.data ?? [])
                .filter((window) => window.status !== "scheduled")
                .map((window) => (
                  <SelectItem key={window.id} value={window.id}>
                    {window.period}
                    {window.status === "open"
                      ? " " + tx("(open, {0} so far)", window.response_count)
                      : " " + tx("({0} responses)", window.response_count)}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" loading={refreshing} onClick={refreshNow}>
            <RefreshCw className="h-4 w-4" /> {tx("Refresh")}
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-[var(--admin-amber-soft)] p-3 text-sm">
        <TriangleAlert
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--admin-amber)]"
          aria-hidden="true"
        />
        <p>
          {tx(
            "Results are live: they change as each answer arrives, and no minimum group size is applied. Where a team has fewer than",
          )}{" "}
          {SMALL_GROUP}{" "}
          {tx(
            "responses, or few people have answered yet, its averages may point to individual people. Read them with care and don't try to work out who answered.",
          )}
        </p>
      </div>
      {insights.isError && errorCode(insights.error) === "SURVEY_NOT_FOUND" ? (
        <Empty title={tx("No survey window has opened yet")}>
          {tx(
            "Results appear here as soon as the first staff survey opens and people start answering.",
          )}
        </Empty>
      ) : (
        <QueryState query={insights} subject={tx("survey insights")}>
          {(data) => <LiveInsights key={data.window_id} data={data} isHr={isHr} />}
        </QueryState>
      )}
    </AssessmentsPage>
  );
}

function LiveInsights({ data, isHr }: { data: SurveyInsights; isHr: boolean }) {
  const tx = useAdminText();
  const [draft, setDraft] = useState<Draft | null>(null);
  const teams = data.teams.map((team) => ({ id: team.team_id, name: team.name }));
  return (
    <>
      <div className="asm-live">
        <LiveBadge status={data.status} closesAt={data.closes_at} />
        <AnsweredCount participation={data.participation_count} eligible={data.eligible_count} />
        <span className="asm-live-updated">
          {tx("Updated")} {tx.time(formatWhen(data.as_of))}
          {data.status === "open" ? tx(", refreshes every minute while this page is open") : ""}
        </span>
        {isHr && data.status === "open" ? (
          <CloseSurveyButton
            window={{
              id: data.window_id,
              period: data.period,
              participation_count: data.participation_count,
              eligible_count: data.eligible_count,
            }}
          />
        ) : null}
        {isHr ? <SurveyDownloads windowId={data.window_id} period={data.period} /> : null}
      </div>
      <ReadingCard
        windowId={data.window_id}
        windowStatus={data.status}
        labels={data.dimension_labels}
        canAnalyse={isHr}
        onCreateAction={(action) =>
          setDraft({ ...blankDraft(), ...actionPrefill(action), fromReading: true })
        }
      />
      <InsightsTable data={data} />
      <Actions
        windowId={data.window_id}
        dimensions={data.dimension_labels}
        teams={teams}
        draft={draft}
        setDraft={setDraft}
      />
    </>
  );
}

/** HR downloads what this page shows for the window, as one print document (PDF or HTML). */
function SurveyDownloads({ windowId, period }: { windowId: string; period: string }) {
  const tx = useAdminText();
  const download = useSurveyReportDownload();
  const [pending, setPending] = useState<ReportFormat | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const start = (format: ReportFormat) => {
    if (download.isPending) return;
    setProblem(null);
    setPending(format);
    download.mutate(
      { windowId, period, format },
      {
        onSuccess: (name) => toast.success(tx("Downloaded {0}", name)),
        onError: (failure) =>
          setProblem(
            downloadFailureMessage(
              errorCode(failure),
              errorMessage(failure, tx("Couldn't download the survey report. Try again.")),
            ),
          ),
        onSettled: () => setPending(null),
      },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2 sm:ms-auto">
      <Button
        variant="outline"
        size="sm"
        loading={pending === "pdf"}
        disabled={download.isPending && pending !== "pdf"}
        onClick={() => start("pdf")}
      >
        <Download className="h-4 w-4" aria-hidden="true" /> {tx("Download PDF")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        loading={pending === "html"}
        disabled={download.isPending && pending !== "html"}
        onClick={() => start("html")}
      >
        <Download className="h-4 w-4" aria-hidden="true" /> {tx("Download HTML")}
      </Button>
      {problem ? (
        <p role="alert" className="basis-full text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function InsightsTable({ data }: { data: SurveyInsights }) {
  const tx = useAdminText();
  const shaped = shapeInsights(data);
  if (shaped.dimensions.length === 0)
    return (
      <div className="mb-5">
        <Empty title={tx("No responses in this window yet")}>
          {data.status === "open"
            ? tx("Averages appear here as soon as the first person answers.")
            : undefined}
        </Empty>
      </div>
    );
  return (
    <Card className="mb-5 p-0">
      <Table>
        <caption className="sr-only">
          {tx("Average score per dimension, with response counts")}
        </caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{tx("Group")}</TableHead>
            <TableHead scope="col" className="text-right">
              {tx("Responses")}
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
                  <div className="asm-small-group font-normal">
                    {tx("Small group, read with care")}
                  </div>
                ) : null}
              </TableCell>
              <TableCell className="text-right font-mono-numeric">{row.responseCount}</TableCell>
              {row.values.map((value, index) => (
                <TableCell key={shaped.dimensions[index]} className="min-w-24">
                  <span className="font-mono-numeric">{formatScore(value)}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {" "}
                    {tx("(n=")}
                    {row.responseCount})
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
  /** Pre-filled from an AI-suggested action: HR must still pick owner and due date. */
  fromReading: boolean;
};

const blankDraft = (): Draft => ({
  id: null,
  revision: 0,
  title: "",
  description: "",
  dimension: "",
  team_id: "",
  owner_name: "",
  due_date: "",
  status: "open",
  fromReading: false,
});

function Actions({
  windowId,
  teams,
  dimensions,
  draft,
  setDraft,
}: {
  windowId: string;
  teams: { id: string; name: string }[];
  dimensions: SurveyDimensionLabel[];
  draft: Draft | null;
  setDraft: (draft: Draft | null) => void;
}) {
  const tx = useAdminText();
  const actions = useSurveyActions(windowId);
  const mutations = useSurveyActionMutations();
  const needsOwner = Boolean(draft?.fromReading && (!draft.owner_name.trim() || !draft.due_date));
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
        toast.success(tx("Action saved."));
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
          <h2 className="text-sm font-semibold">{tx("Actions")}</h2>
          <p className="text-xs text-muted-foreground">
            {tx("What will change because of these results, who owns it, and by when.")}
          </p>
        </div>
        <Button size="sm" onClick={() => setDraft(blankDraft())}>
          <Plus className="h-4 w-4" /> {tx("Add action")}
        </Button>
      </div>
      <QueryState query={actions} subject={tx("actions")}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">
              {tx("No actions yet for this window.")}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx("Action")}</TableHead>
                  <TableHead>{tx("For")}</TableHead>
                  <TableHead>{tx("Owner")}</TableHead>
                  <TableHead>{tx("Due")}</TableHead>
                  <TableHead>{tx("Status")}</TableHead>
                  <TableHead className="text-right">{tx("Edit")}</TableHead>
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
                      {row.due_date ? tx.time(formatDay(row.due_date)) : "—"}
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
                            fromReading: false,
                          })
                        }
                      >
                        {tx("Edit")}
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
              <DialogTitle>{draft.id ? tx("Edit action") : tx("Add action")}</DialogTitle>
              <DialogDescription>
                {draft.fromReading
                  ? tx(
                      "Filled in from the AI's suggestion. Edit it as you need, then choose the owner and the due date.",
                    )
                  : tx("Give it one owner and a date so it can be followed up.")}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <Field label={tx("What will be done")} htmlFor="action-title">
                <Input
                  id="action-title"
                  maxLength={240}
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </Field>
              <Field label={tx("Details")} htmlFor="action-description">
                <Textarea
                  id="action-description"
                  rows={3}
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tx("For")}>
                  <Select
                    value={draft.team_id || NONE}
                    disabled={Boolean(draft.id)}
                    onValueChange={(value) =>
                      setDraft({ ...draft, team_id: value === NONE ? "" : value })
                    }
                  >
                    <SelectTrigger aria-label={tx("For")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{tx("Whole company")}</SelectItem>
                      {teams.map((team) => (
                        <SelectItem key={team.id} value={team.id}>
                          {team.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field
                  label={tx("Dimension (optional)")}
                  hint={
                    draft.id
                      ? tx("The dimension can't change after the action is created.")
                      : undefined
                  }
                >
                  <Select
                    value={draft.dimension || NONE}
                    disabled={Boolean(draft.id)}
                    onValueChange={(value) =>
                      setDraft({ ...draft, dimension: value === NONE ? "" : value })
                    }
                  >
                    <SelectTrigger aria-label={tx("Dimension")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{tx("No particular dimension")}</SelectItem>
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
                <Field label={tx("Owner")} htmlFor="action-owner">
                  <Input
                    id="action-owner"
                    maxLength={240}
                    value={draft.owner_name}
                    onChange={(event) => setDraft({ ...draft, owner_name: event.target.value })}
                  />
                </Field>
                <Field label={tx("Due date")} htmlFor="action-due">
                  <Input
                    id="action-due"
                    type="date"
                    value={draft.due_date}
                    onChange={(event) => setDraft({ ...draft, due_date: event.target.value })}
                  />
                </Field>
                {draft.id ? (
                  <Field label={tx("Status")}>
                    <Select
                      value={draft.status}
                      onValueChange={(value) =>
                        setDraft({ ...draft, status: value as Draft["status"] })
                      }
                    >
                      <SelectTrigger aria-label={tx("Status")}>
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
                {errorMessage(saveError, tx("Couldn't save the action."))}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setDraft(null)}>
                {tx("Cancel")}
              </Button>
              <Button
                disabled={!draft.title.trim() || needsOwner}
                loading={mutations.create.isPending || mutations.update.isPending}
                onClick={save}
              >
                {tx("Save action")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
