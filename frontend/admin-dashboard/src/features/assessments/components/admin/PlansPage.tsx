import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { FlaskConical, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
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
import type { DevCriteria, DevPlan, DevPlanBody } from "../../model/contracts";
import type { CriteriaTestResult } from "../../model/admin-types";
import {
  PLAN_CONFLICT_TEXT,
  PLAN_STATUS,
  emptyPlanBody,
  formatMonth,
  periodOf,
  planErrorText,
  plannedHours,
} from "../../model/admin-plans";
import { useAssessmentAccess } from "../../queries/access";
import {
  errorCode,
  errorMessage,
  useEmployeeOptions,
  useTeamOptions,
} from "../../queries/admin-common";
import {
  useCriteria,
  useCriteriaActions,
  usePlan,
  usePlanActions,
  usePlans,
} from "../../queries/admin-plans";
import { AssessmentsPage, Badge, Empty, Field, Pager, QueryState, RtlText } from "./AdminParts";

const planError = (error: unknown, fallback: string) =>
  PLAN_CONFLICT_TEXT[errorCode(error) ?? ""] ?? errorMessage(error, fallback);
import { formatDay, formatWhen } from "./admin-ui";

export function PlansPage() {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const teams = useTeamOptions();
  const [teamId, setTeamId] = useState(() => access?.leader_team_ids[0] ?? "");
  return (
    <AssessmentsPage
      title={tx("Development plans")}
      description={tx(
        "Each team's criteria guide a one-month plan per employee. You review and edit a plan before the employee and HR see it.",
      )}
      actions={
        <Select value={teamId} onValueChange={setTeamId}>
          <SelectTrigger aria-label={tx("Team")} className="w-56">
            <SelectValue
              placeholder={teams.isPending ? tx("Loading teams…") : tx("Choose a team")}
            />
          </SelectTrigger>
          <SelectContent>
            {(teams.data ?? []).map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {!teamId ? (
        <Empty title={tx("Choose a team")}>{tx("Criteria and plans are kept per team.")}</Empty>
      ) : (
        <Tabs key={teamId} defaultValue="plans">
          <TabsList className="mb-3">
            <TabsTrigger value="plans">{tx("Team plans")}</TabsTrigger>
            <TabsTrigger value="criteria">{tx("Development criteria")}</TabsTrigger>
          </TabsList>
          <TabsContent value="plans">
            <TeamPlans teamId={teamId} />
          </TabsContent>
          <TabsContent value="criteria">
            <CriteriaPanel teamId={teamId} />
          </TabsContent>
        </Tabs>
      )}
    </AssessmentsPage>
  );
}

// ---- criteria ------------------------------------------------------------------

function CriteriaPanel({ teamId }: { teamId: string }) {
  const tx = useAdminText();
  const criteria = useCriteria(teamId);
  return (
    <QueryState query={criteria} subject={tx("development criteria")}>
      {(data) => (
        <CriteriaForm key={`${teamId}:${data.current.version}`} teamId={teamId} data={data} />
      )}
    </QueryState>
  );
}

function CriteriaForm({ teamId, data }: { teamId: string; data: DevCriteria }) {
  const tx = useAdminText();
  const actions = useCriteriaActions(teamId);
  const employees = useEmployeeOptions();
  const [body, setBody] = useState(data.current.body);
  const [confirmReset, setConfirmReset] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [trial, setTrial] = useState<CriteriaTestResult | null>(null);
  const dirty = body !== data.current.body;
  const members = (employees.data ?? []).filter((employee) => employee.teamIds.includes(teamId));
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card className="p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{tx("Criteria for this team")}</h2>
            <p className="text-xs text-muted-foreground">
              {data.current.version === 0
                ? tx("Not saved yet: this is the default text.")
                : tx(
                    "Version {0}{1}{2}, {3}.",
                    data.current.version,
                    data.current.is_default ? " (the default text)" : "",
                    data.current.author ? `, by ${data.current.author}` : "",
                    tx.time(formatDay(data.current.created_at)),
                  )}{" "}
              {tx("Write it like instructions: what matters in this role, what to focus on first.")}
            </p>
          </div>
        </div>
        <Textarea
          aria-label={tx("Development criteria")}
          rows={16}
          value={body}
          maxLength={20000}
          onChange={(event) => setBody(event.target.value)}
        />
        <p className="mt-2 text-xs text-muted-foreground">
          {tx(
            "The AI only ever receives passed levels, scores and exams not yet taken. It never sees questions, answer keys, individual answers, survey or wellbeing data, or tracking data.",
          )}
        </p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmReset(true)}>
            <RotateCcw className="h-4 w-4" /> {tx("Reset to default")}
          </Button>
          <Button
            disabled={!dirty || !body.trim()}
            loading={actions.save.isPending}
            onClick={() =>
              actions.save.mutate(body, {
                onSuccess: () => toast.success(tx("Criteria saved as a new version.")),
                onError: (error) =>
                  toast.error(errorMessage(error, tx("Couldn't save the criteria."))),
              })
            }
          >
            {tx("Save criteria")}
          </Button>
        </div>
      </Card>

      <div className="grid content-start gap-4">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">{tx("Test on an employee")}</h2>
          <p className="text-xs text-muted-foreground">
            {tx("Generates a plan from the text above without saving it or showing it to anyone.")}
          </p>
          <div className="mt-3 flex gap-2">
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger aria-label={tx("Employee")} className="flex-1">
                <SelectValue
                  placeholder={employees.isPending ? tx("Loading…") : tx("Choose a team member")}
                />
              </SelectTrigger>
              <SelectContent>
                {members.map((employee) => (
                  <SelectItem key={employee.id} value={employee.id}>
                    {employee.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={!employeeId || !body.trim()}
              loading={actions.test.isPending}
              onClick={() =>
                actions.test.mutate(
                  { employeeId, body },
                  {
                    onSuccess: setTrial,
                    onError: (error) =>
                      setTrial({
                        status: "error",
                        error_code: errorCode(error) ?? "http_error",
                        language: "en",
                      }),
                  },
                )
              }
            >
              <FlaskConical className="h-4 w-4" /> {tx("Test")}
            </Button>
          </div>
          {trial ? (
            <div className="mt-4 border-t border-border pt-3">
              {trial.status === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {tx.label(planErrorText(trial.error_code))}
                </p>
              ) : (
                <>
                  <PlanView plan={trial.plan} />
                  {trial.note_for_team_leader ? (
                    <p className="mt-3 text-xs text-muted-foreground">
                      {tx("Note for you:")} {trial.note_for_team_leader}
                    </p>
                  ) : null}
                  {trial.dropped_exams > 0 ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {trial.dropped_exams} {tx("suggested")}{" "}
                      {trial.dropped_exams === 1 ? tx("exam was") : tx("exams were")}{" "}
                      {tx("removed because the employee can't request")}{" "}
                      {trial.dropped_exams === 1 ? tx("it") : tx("them")} {tx("yet.")}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold">{tx("Version history")}</h2>
          <ol className="mt-2 grid gap-1 text-sm">
            {[...data.versions]
              .sort((a, b) => b.version - a.version)
              .map((version) => (
                <li key={version.version} className="flex justify-between gap-2">
                  <span>
                    {tx("Version")} {version.version}
                    {version.is_default ? " " + tx("(default text)") : ""}
                    {version.version === data.current.version ? " " + tx("(current)") : ""}
                  </span>
                  <span className="text-muted-foreground">
                    {version.author ? `${version.author}, ` : ""}
                    {tx.time(formatWhen(version.created_at))}
                  </span>
                </li>
              ))}
          </ol>
          {data.versions.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {tx("No saved versions. The default text applies.")}
            </p>
          ) : null}
        </Card>
      </div>

      {confirmReset ? (
        <Dialog open onOpenChange={(open) => (!open ? setConfirmReset(false) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{tx("Reset to the default criteria?")}</DialogTitle>
              <DialogDescription>
                {tx(
                  "Saves the default text as a new version. Earlier versions stay in the history.",
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmReset(false)}>
                {tx("Cancel")}
              </Button>
              <Button
                loading={actions.reset.isPending}
                onClick={() =>
                  actions.reset.mutate(undefined, {
                    onSuccess: () => {
                      toast.success(tx("Criteria reset to the default."));
                      setConfirmReset(false);
                    },
                    onError: (error) =>
                      toast.error(planError(error, tx("Couldn't reset the criteria."))),
                  })
                }
              >
                {tx("Reset to default")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

// ---- plans ---------------------------------------------------------------------

function TeamPlans({ teamId }: { teamId: string }) {
  const tx = useAdminText();
  const [period, setPeriod] = useState(() => periodOf(Date.now()));
  const [page, setPage] = useState(1);
  const plans = usePlans(teamId, period, page);
  const actions = usePlanActions();
  const employees = useEmployeeOptions();
  const [generateFor, setGenerateFor] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const members = (employees.data ?? []).filter((employee) => employee.teamIds.includes(teamId));
  const generate = (employeeId: string) =>
    actions.generate.mutate(employeeId, {
      onSuccess: () =>
        toast.success(tx("Generating the plan. It appears here as a draft when ready.")),
      onError: (error) => toast.error(planError(error, tx("Couldn't start the plan."))),
    });
  return (
    <>
      <Card className="mb-3 flex flex-wrap items-end justify-between gap-3 p-4">
        <Field label={tx("Month")} htmlFor="plan-period">
          <Input
            id="plan-period"
            type="month"
            className="w-44"
            value={period}
            onChange={(event) => {
              setPeriod(event.target.value);
              setPage(1);
            }}
          />
        </Field>
        <div className="flex gap-2">
          <Select value={generateFor} onValueChange={setGenerateFor}>
            <SelectTrigger aria-label={tx("Employee to generate for")} className="w-56">
              <SelectValue placeholder={tx("Choose a team member")} />
            </SelectTrigger>
            <SelectContent>
              {members.map((employee) => (
                <SelectItem key={employee.id} value={employee.id}>
                  {employee.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            disabled={!generateFor}
            loading={actions.generate.isPending}
            onClick={() => generate(generateFor)}
          >
            <Sparkles className="h-4 w-4" /> {tx("Generate now")}
          </Button>
        </div>
      </Card>
      <Card className="p-0">
        <QueryState query={plans} subject={tx("team plans")}>
          {({ data: rows, meta }) =>
            rows.length === 0 ? (
              <div className="p-4">
                <Empty title={tx("No plans for this month")}>
                  {tx(
                    "Plans are generated on the 1st, after each exam result, or when you generate one.",
                  )}
                </Empty>
              </div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{tx("Employee")}</TableHead>
                      <TableHead>{tx("Status")}</TableHead>
                      <TableHead>{tx("Language")}</TableHead>
                      <TableHead className="text-right">{tx("Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((plan) => (
                      <TableRow key={plan.id}>
                        <TableCell className="font-medium">{plan.employee.name}</TableCell>
                        <TableCell>
                          <Badge
                            status={PLAN_STATUS[plan.status].tone}
                            label={tx.label(PLAN_STATUS[plan.status].label)}
                          />
                          {plan.status === "error" ? (
                            <div className="mt-1 max-w-sm text-xs text-destructive">
                              {tx.label(planErrorText(plan.error_code))}
                            </div>
                          ) : null}
                          {plan.published_at ? (
                            <div className="mt-1 text-xs text-muted-foreground">
                              {tx("Published")} {tx.time(formatDay(plan.published_at))}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-sm">
                          {plan.language === "both"
                            ? tx("Arabic and English")
                            : plan.language === "ar"
                              ? tx("Arabic")
                              : tx("English")}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex gap-2">
                            {plan.status === "error" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                loading={actions.generate.isPending}
                                onClick={() => generate(plan.employee.id)}
                              >
                                {tx("Try again")}
                              </Button>
                            ) : null}
                            {plan.status === "draft" || plan.status === "published" ? (
                              <Button size="sm" onClick={() => setOpenId(plan.id)}>
                                {plan.status === "draft" ? tx("Review") : tx("View")}
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="px-4 pb-3">
                  <Pager meta={meta} onPage={setPage} />
                </div>
              </>
            )
          }
        </QueryState>
      </Card>
      {openId ? <PlanDialog id={openId} close={() => setOpenId(null)} /> : null}
    </>
  );
}

function PlanDialog({ id, close }: { id: string; close: () => void }) {
  const tx = useAdminText();
  const plan = usePlan(id, true);
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-auto">
        <QueryState query={plan} subject={tx("the plan")}>
          {(data) => <PlanEditor key={`${data.id}:${data.revision}`} plan={data} close={close} />}
        </QueryState>
      </DialogContent>
    </Dialog>
  );
}

/** plan_rules: a plan holds 3 to 6 study actions. */
const MIN_ACTIONS = 3;
const MAX_ACTIONS = 6;

function PlanEditor({ plan, close }: { plan: DevPlan; close: () => void }) {
  const tx = useAdminText();
  const actions = usePlanActions();
  const languages = (["en", "ar"] as const).filter((language) => plan.plan?.[language]);
  const [language, setLanguage] = useState<"en" | "ar">(languages[0] ?? "en");
  const [bodies, setBodies] = useState(() => ({ ...plan.plan }));
  const [note, setNote] = useState(plan.note_for_team_leader ?? "");
  const [dirty, setDirty] = useState(false);
  const editable = plan.status === "draft";
  const body = bodies[language] ?? emptyPlanBody();
  const setBody = (next: DevPlanBody) => {
    setBodies({ ...bodies, [language]: next });
    setDirty(true);
  };
  // Both languages must keep the same number of entries per section, so adding
  // or removing an entry changes every language at once (text edits do not).
  const reshape = (change: (body: DevPlanBody) => DevPlanBody) => {
    const next = { ...bodies };
    languages.forEach((value) => {
      next[value] = change(next[value] ?? emptyPlanBody());
    });
    setBodies(next);
    setDirty(true);
  };
  // The editor is keyed by the plan's revision, so the refetch after a save or
  // publish can remount it before a per-call mutate callback runs (React Query then
  // skips that callback: no toast, dialog left open). Promises still settle.
  const save = (then?: () => void) =>
    actions.update
      .mutateAsync({
        id: plan.id,
        body: { plan: bodies, note_for_team_leader: note, expected_revision: plan.revision },
      })
      .then(
        () => {
          setDirty(false);
          if (then) then();
          else toast.success(tx("Plan saved."));
        },
        (error) => toast.error(planError(error, tx("Couldn't save the plan."))),
      );
  const publish = () =>
    actions.publish.mutateAsync({ id: plan.id, revision: plan.revision }).then(
      () => {
        toast.success(tx("Published. {0} and HR can see it now.", plan.employee.name));
        close();
      },
      (error) => toast.error(planError(error, tx("Couldn't publish the plan."))),
    );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {plan.employee.name}
          {tx(": plan for")} {formatMonth(plan.period)}
        </DialogTitle>
        <DialogDescription>
          {editable
            ? tx(
                "Edit anything that doesn't fit, then publish. The note for you is never shown to the employee.",
              )
            : tx("Published plans are read-only. A new plan replaces this one next month.")}
        </DialogDescription>
      </DialogHeader>
      {languages.length > 1 ? (
        <div
          className="inline-flex w-fit rounded-lg border border-border p-0.5"
          role="group"
          aria-label={tx("Plan language")}
        >
          {languages.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={language === value}
              className={`rounded-md px-3 py-1 text-sm ${language === value ? "bg-primary text-primary-foreground" : ""}`}
              onClick={() => setLanguage(value)}
            >
              {value === "en" ? tx("English") : "العربية"}
            </button>
          ))}
        </div>
      ) : null}
      <fieldset
        disabled={!editable}
        className="grid gap-4"
        dir={language === "ar" ? "rtl" : undefined}
        lang={language}
      >
        <Field label={tx("Summary")} htmlFor="plan-summary">
          <Textarea
            id="plan-summary"
            rows={3}
            className={language === "ar" ? "asm-rtl" : ""}
            value={body.summary}
            onChange={(event) => setBody({ ...body, summary: event.target.value })}
          />
        </Field>
        <div className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{tx("Focus areas")}</h3>
          {body.focus_areas.map((area, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[12rem_1fr]"
            >
              <span className="text-sm font-medium">
                {area.subject}
                {area.target_level ? " " + tx("(to level {0})", area.target_level) : ""}
              </span>
              <Input
                aria-label={tx("Why {0}", area.subject)}
                className={language === "ar" ? "asm-rtl" : ""}
                value={area.why}
                onChange={(event) =>
                  setBody({
                    ...body,
                    focus_areas: body.focus_areas.map((entry, at) =>
                      at === index ? { ...entry, why: event.target.value } : entry,
                    ),
                  })
                }
              />
            </div>
          ))}
        </div>
        <div className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{tx("Exams to request")}</h3>
          {body.exams_to_request.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tx("None this month.")}</p>
          ) : null}
          {body.exams_to_request.map((exam, index) => (
            <div key={index} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {exam.exam}
                {exam.level ? tx(", level {0}", exam.level) : ""}
                {tx(", week")} {exam.suggested_week}
              </span>
              {editable ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tx("Remove {0}", exam.exam)}
                  onClick={() =>
                    reshape((entry) => ({
                      ...entry,
                      exams_to_request: entry.exams_to_request.filter((_, at) => at !== index),
                    }))
                  }
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        <div className="grid gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            {tx("Study actions (")}
            {plannedHours(body)} {tx("hours in all)")}
          </h3>
          {body.study_actions.map((action, index) => (
            <div key={index} className="grid items-center gap-2 sm:grid-cols-[1fr_6rem_auto]">
              <Input
                aria-label={tx("Study action {0}", index + 1)}
                className={language === "ar" ? "asm-rtl" : ""}
                value={action.action}
                onChange={(event) =>
                  setBody({
                    ...body,
                    study_actions: body.study_actions.map((entry, at) =>
                      at === index ? { ...entry, action: event.target.value } : entry,
                    ),
                  })
                }
              />
              <Input
                aria-label={tx("Hours for action {0}", index + 1)}
                inputMode="decimal"
                value={String(action.estimated_hours)}
                onChange={(event) =>
                  setBody({
                    ...body,
                    study_actions: body.study_actions.map((entry, at) =>
                      at === index
                        ? { ...entry, estimated_hours: Number(event.target.value) || 0 }
                        : entry,
                    ),
                  })
                }
              />
              {editable ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tx("Remove action {0}", index + 1)}
                  disabled={body.study_actions.length <= MIN_ACTIONS}
                  title={
                    body.study_actions.length <= MIN_ACTIONS
                      ? tx("A plan keeps at least {0} study actions", MIN_ACTIONS)
                      : undefined
                  }
                  onClick={() =>
                    reshape((entry) => ({
                      ...entry,
                      study_actions: entry.study_actions.filter((_, at) => at !== index),
                    }))
                  }
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
          ))}
          {editable && body.study_actions.length < MAX_ACTIONS ? (
            <Button
              size="sm"
              variant="outline"
              className="justify-self-start"
              onClick={() =>
                reshape((entry) => ({
                  ...entry,
                  study_actions: [
                    ...entry.study_actions,
                    {
                      action: "",
                      estimated_hours: 1,
                      focus_area: entry.focus_areas[0]?.subject ?? "",
                    },
                  ],
                }))
              }
            >
              <Plus className="h-4 w-4" /> {tx("Add action")}
            </Button>
          ) : null}
        </div>
      </fieldset>
      <Field
        label={tx("Note for the team leader (never shown to the employee)")}
        htmlFor="plan-note"
      >
        <Textarea
          id="plan-note"
          rows={2}
          disabled={!editable}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            setDirty(true);
          }}
        />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          {tx("Close")}
        </Button>
        {editable ? (
          <>
            <Button
              variant="outline"
              disabled={!dirty}
              loading={actions.update.isPending}
              onClick={() => save()}
            >
              {tx("Save changes")}
            </Button>
            <Button
              loading={actions.publish.isPending}
              disabled={dirty}
              onClick={publish}
              title={dirty ? tx("Save your changes first") : undefined}
            >
              {tx("Publish to employee")}
            </Button>
          </>
        ) : null}
      </DialogFooter>
    </>
  );
}

function PlanView({ plan }: { plan: NonNullable<DevPlan["plan"]> }) {
  return (
    <div className="grid gap-3 text-sm">
      {plan.en ? <PlanBodyView body={plan.en} /> : null}
      {plan.ar ? (
        <RtlText>
          <PlanBodyView body={plan.ar} />
        </RtlText>
      ) : null}
    </div>
  );
}

function PlanBodyView({ body }: { body: DevPlanBody }) {
  const tx = useAdminText();
  return (
    <div className="grid gap-2">
      <p>{body.summary}</p>
      {body.focus_areas.length > 0 ? (
        <ul className="list-disc ps-5">
          {body.focus_areas.map((area, index) => (
            <li key={index}>
              <b>{area.subject}</b>: {area.why}
            </li>
          ))}
        </ul>
      ) : null}
      {body.study_actions.length > 0 ? (
        <ul className="list-disc ps-5 text-muted-foreground">
          {body.study_actions.map((action, index) => (
            <li key={index}>
              {action.action} ({action.estimated_hours} {tx("h)")}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
