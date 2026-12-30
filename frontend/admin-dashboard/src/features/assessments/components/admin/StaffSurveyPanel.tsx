// The anonymous staff survey (spec 013): its windows, reminders and settings.
// Unlike questionnaires, nothing here is ever linked to a person.
import { useState } from "react";
import { BellRing } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { SurveySettingsView } from "../../model/admin-types";
import {
  NOTICE_MAX,
  PHASE_TEXT,
  SUGGESTED_NOTICE,
  noticeProblems,
  participationText,
} from "../../model/admin-survey";
import type { SurveyWindowSummary } from "../../model/contracts";
import { usePublishedTests } from "../../queries/admin-bank";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useSchedule, useScheduleActions, useSurveySettings } from "../../queries/admin-survey";
import { Badge, Empty, Field, QueryState } from "./AdminParts";
import { AnsweredCount, CloseSurveyButton, LiveBadge } from "./SurveyLiveParts";
import { formatDay } from "./admin-ui";

const PHASE_TONE = { scheduled: "pending" } as const;

export function StaffSurveyPanel() {
  const schedule = useSchedule();
  const settings = useSurveySettings();
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <QueryState query={schedule} subject="the survey windows">
        {(data) => <SurveyWindows windows={data.survey.windows} />}
      </QueryState>
      <QueryState query={settings} subject="the survey settings">
        {(view) => <SurveySettings key={JSON.stringify(view)} settings={view} />}
      </QueryState>
    </div>
  );
}

function SurveyWindows({ windows }: { windows: SurveyWindowSummary[] }) {
  const actions = useScheduleActions();
  const [reminding, setReminding] = useState<SurveyWindowSummary | null>(null);
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Staff survey windows</h2>
        <p className="text-xs text-muted-foreground">
          Windows open on the 10th for 7 days. Responses are stored without names or employee IDs.
          Participation is a separate yes/no flag, used only to stop reminders. Results are live on
          Survey insights while a window is open.
        </p>
      </div>
      {windows.length === 0 ? (
        <div className="p-4">
          <Empty title="No survey windows yet">
            Switch the survey on below; the next window opens on the 10th.
          </Empty>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead>Dates</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Answered</TableHead>
              <TableHead>Responses</TableHead>
              <TableHead>Screenshots paused</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {windows.map((window) => (
              <TableRow key={window.id}>
                <TableCell className="font-medium">{window.period}</TableCell>
                <TableCell className="whitespace-nowrap text-sm">
                  {formatDay(window.opens_at)} to {formatDay(window.closes_at)}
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
                    <span className="text-sm text-muted-foreground">Not open yet</span>
                  ) : (
                    <AnsweredCount
                      participation={window.participation_count}
                      eligible={window.eligible_count}
                    />
                  )}
                </TableCell>
                <TableCell className="font-mono-numeric text-sm">{window.response_count}</TableCell>
                <TableCell className="font-mono-numeric text-sm">
                  {window.paused_minutes ?? 0} min
                </TableCell>
                <TableCell className="text-right">
                  {window.status === "open" ? (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setReminding(window)}>
                        <BellRing className="h-4 w-4" /> Send reminder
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
              <DialogTitle>Remind everyone who hasn't taken part?</DialogTitle>
              <DialogDescription>
                {participationText(reminding.participation_count, reminding.eligible_count)}. The
                system sends the reminder itself; you won't see who receives it.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReminding(null)}>
                Cancel
              </Button>
              <Button
                loading={actions.remind.isPending}
                onClick={() =>
                  actions.remind.mutate(reminding.id, {
                    onSuccess: (result) => {
                      toast.success(
                        result.reminders_sent === 0
                          ? "Everyone has already been reminded or has taken part."
                          : `Reminder sent to ${result.reminders_sent} ${result.reminders_sent === 1 ? "person" : "people"}.`,
                      );
                      setReminding(null);
                    },
                    onError: (error) =>
                      toast.error(errorMessage(error, "Couldn't send the reminder.")),
                  })
                }
              >
                Send reminder
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

function SurveySettings({ settings }: { settings: SurveySettingsView }) {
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
        onSuccess: () => toast.success("Survey settings saved."),
        onError: (error) =>
          toast.error(
            errorCode(error) === "SURVEY_INSTRUMENT_NOT_READY"
              ? "Every survey questionnaire needs a published version with reviewed scoring before the survey can be switched on."
              : errorMessage(error, "Couldn't save the survey settings."),
          ),
      },
    );
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Staff survey settings</h2>
          <p className="text-xs text-muted-foreground">
            Changes apply from the next window; an open window keeps its questions.
            {settings.current_window
              ? ` Open now until ${formatDay(settings.current_window.closes_at)}.`
              : settings.next_window
                ? ` Next window opens ${formatDay(settings.next_window.opens_at)}.`
                : ""}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Survey on" />
          {enabled ? "Survey on" : "Survey off"}
        </label>
      </div>
      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Field label={`Questionnaires in the survey (${instrumentIds.length} of up to 10)`}>
          <div className="grid max-h-60 gap-1 overflow-auto rounded-md border border-border p-2">
            {surveys.isPending ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
            {surveys.isError ? (
              <p className="text-sm text-destructive">
                Couldn't load survey papers.{" "}
                <button type="button" className="underline" onClick={() => void surveys.refetch()}>
                  Try again
                </button>
              </p>
            ) : null}
            {surveys.isSuccess && options.size === 0 ? (
              <p className="text-sm text-muted-foreground">
                No published staff-survey questionnaires yet. Publish one in the test bank (kind
                "Staff survey", taken on the employee's own device), then choose it here.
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
          label="Notice shown before the survey"
          htmlFor="survey-notice"
          hint="Say plainly that no name or ID is stored with the answers. Don't promise answers can never be recognised: in a small team or in written comments they sometimes can be."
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
                  Use the standard notice
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setNotice(SUGGESTED_NOTICE)}>
                Use shorter wording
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
          Save survey settings
        </Button>
      </div>
    </Card>
  );
}
