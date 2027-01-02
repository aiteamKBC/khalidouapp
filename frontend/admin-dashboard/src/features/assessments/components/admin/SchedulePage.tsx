import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { BellRing, Send } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import type { SurveyWindowSummary } from "../../model/contracts";
import type {
  AssessmentSchedule,
  ScheduleCampaign,
  SurveySettingsView,
} from "../../model/admin-types";
import { KIND_TEXT } from "../../model/admin-labels";
import { percent } from "../../model/admin-results";
import {
  NOTICE_MAX,
  PHASE_TEXT,
  SUGGESTED_NOTICE,
  isoDateOffset,
  noticeProblems,
  participationText,
} from "../../model/admin-survey";
import { errorCode, errorMessage, newRequestKey } from "../../queries/admin-common";
import { usePublishedTests } from "../../queries/admin-bank";
import { useSchedule, useScheduleActions, useSurveySettings } from "../../queries/admin-survey";
import { AssessmentsPage, Badge, Empty, Field, QueryState } from "./AdminParts";
import { AnsweredCount, CloseSurveyButton, LiveBadge } from "./SurveyLiveParts";
import { formatDay } from "./admin-ui";

const PHASE_TONE = { scheduled: "pending", open: "in_progress", closed: "inactive" } as const;

function Counts({ done, total, noun }: { done: number; total: number; noun: string }) {
  const tx = useAdminText();
  const share = percent(done, total);
  return (
    <div className="min-w-32 text-sm">
      <span className="font-mono-numeric">
        {done} {tx("of")} {total}
      </span>{" "}
      <span className="text-muted-foreground">{noun}</span>
      {share !== null ? (
        <span className="asm-bar" aria-hidden="true">
          <span style={{ width: `${share}%` }} />
        </span>
      ) : null}
    </div>
  );
}

function campaignLabel(campaign: ScheduleCampaign) {
  const repeat =
    campaign.repeat_months === 1
      ? ", repeats monthly"
      : campaign.repeat_months
        ? `, repeats every ${campaign.repeat_months} months`
        : "";
  return `${campaign.instrument_code}${repeat}`;
}

export function SchedulePage() {
  const tx = useAdminText();
  const schedule = useSchedule();
  const settings = useSurveySettings();
  return (
    <AssessmentsPage
      title={tx("Open assessment schedule")}
      description={tx(
        "Staff survey windows open on the 10th for 7 days; check-ins on the 20th. Only counts are shown here, never who answered.",
      )}
    >
      <QueryState query={schedule} subject={tx("the schedule")}>
        {(data) => (
          <div className="grid gap-5">
            <SurveyWindows windows={data.survey.windows} />
            <div className="grid gap-5 xl:grid-cols-2">
              <Checkins data={data} />
              <Rollouts data={data} />
            </div>
            <QueryState query={settings} subject={tx("the survey settings")}>
              {(view) => <SurveySettings key={JSON.stringify(view)} settings={view} />}
            </QueryState>
          </div>
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

function SurveyWindows({ windows }: { windows: SurveyWindowSummary[] }) {
  const tx = useAdminText();
  const actions = useScheduleActions();
  const [reminding, setReminding] = useState<SurveyWindowSummary | null>(null);
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{tx("Staff survey windows")}</h2>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Responses are stored without names or employee IDs. Participation is a separate yes/no flag, used only to stop reminders. Results are live on Survey insights while a window is open.",
          )}
        </p>
      </div>
      {windows.length === 0 ? (
        <div className="p-4">
          <Empty title={tx("No survey windows yet")}>
            {tx("Switch the survey on below; the next window opens on the 10th.")}
          </Empty>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Period")}</TableHead>
              <TableHead>{tx("Dates")}</TableHead>
              <TableHead>{tx("Status")}</TableHead>
              <TableHead>{tx("Answered")}</TableHead>
              <TableHead>{tx("Responses")}</TableHead>
              <TableHead>{tx("Screenshots paused")}</TableHead>
              <TableHead className="text-right">{tx("Action")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {windows.map((window) => (
              <TableRow key={window.id}>
                <TableCell className="font-medium">{window.period}</TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {tx.time(formatDay(window.opens_at))} {tx("to")}{" "}
                  {tx.time(formatDay(window.closes_at))}
                </TableCell>
                <TableCell>
                  {window.status === "scheduled" ? (
                    <Badge status={PHASE_TONE.scheduled} label={PHASE_TEXT.scheduled} />
                  ) : (
                    <LiveBadge status={window.status} closesAt={window.closes_at} />
                  )}
                </TableCell>
                <TableCell>
                  {window.status === "scheduled" ? (
                    <span className="text-sm text-muted-foreground">{tx("Not open yet")}</span>
                  ) : (
                    <AnsweredCount
                      participation={window.participation_count}
                      eligible={window.eligible_count}
                    />
                  )}
                </TableCell>
                <TableCell className="font-mono-numeric text-sm">{window.response_count}</TableCell>
                <TableCell className="font-mono-numeric text-sm">
                  {window.paused_minutes ?? 0} {tx("min")}
                </TableCell>
                <TableCell className="text-right">
                  {window.status === "open" ? (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setReminding(window)}>
                        <BellRing className="h-4 w-4" /> {tx("Send reminder")}
                      </Button>
                      <CloseSurveyButton window={window} />
                    </div>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {reminding ? (
        <Dialog open onOpenChange={(open) => (!open ? setReminding(null) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{tx("Remind everyone who hasn't taken part?")}</DialogTitle>
              <DialogDescription>
                {participationText(reminding.participation_count, reminding.eligible_count)}
                {tx(". The system sends the reminder itself; you won't see who receives it.")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReminding(null)}>
                {tx("Cancel")}
              </Button>
              <Button
                loading={actions.remind.isPending}
                onClick={() =>
                  actions.remind.mutate(reminding.id, {
                    onSuccess: (result) => {
                      toast.success(
                        result.reminders_sent === 0
                          ? tx("Everyone has already been reminded or has taken part.")
                          : tx(
                              "Reminder sent to {0} {1}.",
                              result.reminders_sent,
                              result.reminders_sent === 1 ? "person" : "people",
                            ),
                      );
                      setReminding(null);
                    },
                    onError: (error) =>
                      toast.error(errorMessage(error, tx("Couldn't send the reminder."))),
                  })
                }
              >
                {tx("Send reminder")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

function Checkins({ data }: { data: AssessmentSchedule }) {
  const tx = useAdminText();
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{tx("Monthly check-ins")}</h2>
        <p className="text-xs text-muted-foreground">
          {tx("Open on the 20th for 7 days. Screenshots pause while one is open.")}
        </p>
      </div>
      {data.checkins.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">{tx("No check-ins scheduled yet.")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Check-in")}</TableHead>
              <TableHead>{tx("Dates")}</TableHead>
              <TableHead>{tx("Submitted")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.checkins.map((checkin) => (
              <TableRow key={checkin.campaign_id}>
                <TableCell>
                  <div className="font-medium">{checkin.title}</div>
                  <div className="text-xs text-muted-foreground">{campaignLabel(checkin)}</div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {tx.time(formatDay(checkin.opens_at))} {tx("to")}{" "}
                  {tx.time(formatDay(checkin.closes_at))}
                </TableCell>
                <TableCell>
                  <Counts
                    done={checkin.submitted_count}
                    total={checkin.assigned_count}
                    noun="submitted"
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

function Rollouts({ data }: { data: AssessmentSchedule }) {
  const tx = useAdminText();
  const [open, setOpen] = useState(false);
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">
            {tx("Questionnaires, conduct and reasoning papers")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {tx("Taken on the employee's own device.")}
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Send className="h-4 w-4" /> {tx("Roll out")}
        </Button>
      </div>
      {data.rollouts.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">{tx("Nothing rolled out yet.")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tx("Paper")}</TableHead>
              <TableHead>{tx("Closes")}</TableHead>
              <TableHead>{tx("Submitted")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rollouts.map((rollout) => (
              <TableRow key={rollout.campaign_id}>
                <TableCell>
                  <div className="font-medium">{rollout.title}</div>
                  <div className="text-xs text-muted-foreground">{campaignLabel(rollout)}</div>
                </TableCell>
                <TableCell className="text-sm">{tx.time(formatDay(rollout.closes_at))}</TableCell>
                <TableCell>
                  <Counts
                    done={rollout.submitted_count}
                    total={rollout.assigned_count}
                    noun="submitted"
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {open ? <RolloutDialog close={() => setOpen(false)} /> : null}
    </Card>
  );
}

const ROLLOUT_KINDS = ["questionnaire", "conduct", "reasoning", "checkin", "wellbeing"] as const;
type RolloutKind = (typeof ROLLOUT_KINDS)[number];

const ROLLOUT_ERRORS: Record<string, string> = {
  HCI_WELLBEING_GOVERNANCE_REQUIRED:
    "A wellbeing check-in needs the care protocol and the support contact before it can open.",
  HCI_PUBLISHED_SOURCE_REQUIRED: "Publish this paper before rolling it out.",
  ASSESSMENT_NOT_OPEN_TRACK:
    "Only papers taken on the employee's own device can be rolled out. Exams are requested.",
  HCI_WINDOW_CLOSED: "Choose a closing date in the future.",
  HCI_AUDIENCE_LIMIT: "A rollout reaches at most 1000 employees.",
};

function RolloutDialog({ close }: { close: () => void }) {
  const tx = useAdminText();
  const [kind, setKind] = useState<RolloutKind>("questionnaire");
  const papers = usePublishedTests(kind);
  const actions = useScheduleActions();
  // One key per dialog: a retry after a lost answer never rolls the paper out twice.
  const [requestKey] = useState(newRequestKey);
  const [instrumentId, setInstrumentId] = useState("");
  const [title, setTitle] = useState("");
  const [closesOn, setClosesOn] = useState(() => isoDateOffset(14, Date.now()));
  const [care, setCare] = useState({ protocol: "", contact: "" });
  const paper = papers.data?.data.find((row) => row.instrument_id === instrumentId);
  const checkin = kind === "checkin" || kind === "wellbeing";
  const wellbeing = kind === "wellbeing" || paper?.code === "MWB";
  const careMissing = wellbeing && (!care.protocol.trim() || !care.contact.trim());
  const submit = () =>
    actions.rollout.mutate(
      {
        instrument_id: instrumentId,
        title: title.trim() || paper?.title || "",
        closes_on: closesOn,
        request_key: requestKey,
        ...(wellbeing
          ? {
              care_protocol_reference: care.protocol.trim(),
              care_support_contact: care.contact.trim(),
            }
          : {}),
      },
      {
        onSuccess: (result) => {
          toast.success(
            tx(
              "Rolled out to {0} {1}. They see it in My assessments.",
              result.created,
              result.created === 1 ? "employee" : "employees",
            ),
          );
          close();
        },
      },
    );
  return (
    <Dialog open onOpenChange={(value) => (!value ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tx("Roll out a paper")}</DialogTitle>
          <DialogDescription>
            {kind === "conduct"
              ? tx(
                  "Members of the teams this conduct paper is meant for get it. See and change who in Assignments.",
                )
              : checkin
                ? tx(
                    "Every current employee gets it in the next check-in window (the 20th, for 7 days).",
                  )
                : tx("Every current employee gets this paper.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label={tx("Type")}>
            <Select
              value={kind}
              onValueChange={(value) => {
                setKind(value as RolloutKind);
                setInstrumentId("");
              }}
            >
              <SelectTrigger aria-label={tx("Type")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLLOUT_KINDS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {tx.label(KIND_TEXT[value])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={tx("Published paper")}>
            {papers.isPending ? (
              <p className="text-sm text-muted-foreground">{tx("Loading papers…")}</p>
            ) : papers.isError ? (
              <p className="text-sm text-destructive">
                {tx("Couldn't load papers.")}{" "}
                <button type="button" className="underline" onClick={() => void papers.refetch()}>
                  {tx("Try again")}
                </button>
              </p>
            ) : papers.data.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tx("No published papers of this type.")}
              </p>
            ) : (
              <Select value={instrumentId} onValueChange={setInstrumentId}>
                <SelectTrigger aria-label={tx("Published paper")}>
                  <SelectValue placeholder={tx("Choose a paper")} />
                </SelectTrigger>
                <SelectContent>
                  {papers.data.data.map((row) => (
                    <SelectItem key={row.instrument_id} value={row.instrument_id}>
                      {row.title} ({row.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field label={tx("Title employees see")} htmlFor="rollout-title">
            <Input
              id="rollout-title"
              placeholder={paper?.title ?? ""}
              value={title}
              maxLength={240}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          {!checkin ? (
            <Field label={tx("Closes on")} htmlFor="rollout-closes">
              <Input
                id="rollout-closes"
                type="date"
                value={closesOn}
                onChange={(event) => setClosesOn(event.target.value)}
              />
            </Field>
          ) : null}
          {wellbeing ? (
            <>
              <Field
                label={tx("Care protocol")}
                htmlFor="rollout-care-protocol"
                hint={tx(
                  "The approved protocol followed when an answer shows someone needs support.",
                )}
              >
                <Input
                  id="rollout-care-protocol"
                  value={care.protocol}
                  maxLength={240}
                  onChange={(event) => setCare({ ...care, protocol: event.target.value })}
                />
              </Field>
              <Field
                label={tx("Support contact")}
                htmlFor="rollout-care-contact"
                hint={tx("Who employees can reach for support. Shown with the check-in.")}
              >
                <Input
                  id="rollout-care-contact"
                  value={care.contact}
                  maxLength={240}
                  onChange={(event) => setCare({ ...care, contact: event.target.value })}
                />
              </Field>
            </>
          ) : null}
        </div>
        {actions.rollout.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {ROLLOUT_ERRORS[errorCode(actions.rollout.error) ?? ""] ??
              errorMessage(actions.rollout.error, tx("Couldn't roll out the paper."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button
            disabled={!instrumentId || (!checkin && !closesOn) || careMissing}
            loading={actions.rollout.isPending}
            onClick={submit}
          >
            {tx("Roll out")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SurveySettings({ settings }: { settings: SurveySettingsView }) {
  const tx = useAdminText();
  const actions = useScheduleActions();
  const surveys = usePublishedTests("staff_survey");
  const [enabled, setEnabled] = useState(settings.enabled);
  const [notice, setNotice] = useState(settings.effective_notice);
  const [instrumentIds, setInstrumentIds] = useState(() =>
    settings.instruments.map((instrument) => instrument.instrument_id),
  );
  // The company's default notice is always accepted (the server stores it as "use default").
  const usingDefault = notice.trim() === settings.default_notice.trim();
  const problems = usingDefault ? [] : noticeProblems(notice);
  const options = new Map(
    settings.instruments.map((instrument) => [
      instrument.instrument_id,
      `${instrument.title} (${instrument.instrument_code})`,
    ]),
  );
  surveys.data?.data.forEach((row) => options.set(row.instrument_id, `${row.title} (${row.code})`));
  const save = () =>
    actions.settings.mutate(
      { enabled, notice_text: notice.trim(), instrument_ids: instrumentIds },
      {
        onSuccess: () => toast.success(tx("Survey settings saved.")),
        onError: (error) =>
          toast.error(
            errorCode(error) === "SURVEY_INSTRUMENT_NOT_READY"
              ? tx(
                  "Every survey questionnaire needs a published version with reviewed scoring before the survey can be switched on.",
                )
              : errorMessage(error, tx("Couldn't save the survey settings.")),
          ),
      },
    );
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{tx("Staff survey settings")}</h2>
          <p className="text-xs text-muted-foreground">
            {tx("Changes apply from the next window; an open window keeps its questions.")}
            {settings.current_window
              ? " " +
                tx("Open now until {0}.", tx.time(formatDay(settings.current_window.closes_at)))
              : settings.next_window
                ? " " +
                  tx("Next window opens {0}.", tx.time(formatDay(settings.next_window.opens_at)))
                : ""}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-label={tx("Survey on")} />
          {enabled ? tx("Survey on") : tx("Survey off")}
        </label>
      </div>
      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Field label={tx("Questionnaires in the survey ({0} of up to 10)", instrumentIds.length)}>
          <div className="grid max-h-60 gap-1 overflow-auto rounded-md border border-border p-2">
            {surveys.isPending ? (
              <p className="text-sm text-muted-foreground">{tx("Loading…")}</p>
            ) : null}
            {surveys.isError ? (
              <p className="text-sm text-destructive">
                {tx("Couldn't load survey papers.")}{" "}
                <button type="button" className="underline" onClick={() => void surveys.refetch()}>
                  {tx("Try again")}
                </button>
              </p>
            ) : null}
            {surveys.isSuccess && options.size === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tx(
                  'No published staff-survey questionnaires yet. Publish one in the test bank (kind "Staff survey", taken on the employee\'s own device), then choose it here.',
                )}
              </p>
            ) : null}
            {[...options].map(([id, label]) => (
              <label key={id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={instrumentIds.includes(id)}
                  disabled={!instrumentIds.includes(id) && instrumentIds.length >= 10}
                  onCheckedChange={(checked) =>
                    setInstrumentIds((current) =>
                      checked ? [...current, id] : current.filter((entry) => entry !== id),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </Field>
        <Field
          label={tx("Notice shown before the survey")}
          htmlFor="survey-notice"
          hint={tx(
            "Say plainly that no name or ID is stored with the answers. Don't promise answers can never be recognised: in a small team or in written comments they sometimes can be.",
          )}
        >
          <Textarea
            id="survey-notice"
            rows={7}
            maxLength={NOTICE_MAX}
            value={notice}
            onChange={(event) => setNotice(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ul className="grid gap-0.5 text-xs text-destructive" aria-live="polite">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
            <div className="flex gap-1">
              {!usingDefault ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setNotice(settings.default_notice)}
                >
                  {tx("Use the standard notice")}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setNotice(SUGGESTED_NOTICE)}>
                {tx("Use shorter wording")}
              </Button>
            </div>
          </div>
        </Field>
      </div>
      <div className="mt-4 flex justify-end">
        <Button
          disabled={problems.length > 0 || instrumentIds.length === 0}
          loading={actions.settings.isPending}
          onClick={save}
        >
          {tx("Save survey settings")}
        </Button>
      </div>
    </Card>
  );
}
