// The named schedules: what each does in words, its tests, and its actions.
import { useState } from "react";
import { MoreHorizontal, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import type { SchedulesStrings } from "../../../i18n/questionnaires-schedules-en";
import {
  activeTests,
  dayIn,
  dayText,
  lastDay,
  monthText,
  scheduleActions,
  sortSchedules,
  windowState,
  type Schedule,
  type SchedulesList,
  type ScheduleStatus,
  type ScheduleTest,
} from "../../../model/schedules";
import { useScheduleMutations } from "../../../queries/schedules";
import { Badge, Empty } from "../../admin/AdminParts";
import { QuestionnaireDialog } from "../assign/dialog";
import { failureText, useAssignStrings } from "../assign/strings";
import { AddToScheduleDialog } from "./AddToScheduleDialog";
import { ScheduleFormDialog } from "./ScheduleFormDialog";

const TONE = { active: "active", paused: "pending", ended: "archived" } as const;

type Acting =
  | { kind: "edit" | "add"; schedule: Schedule }
  | { kind: "end"; schedule: Schedule }
  | { kind: "remove"; schedule: Schedule; test: ScheduleTest };

export function SchedulesPanel({
  data,
  s,
  thisMonth,
}: {
  data: SchedulesList;
  s: SchedulesStrings;
  thisMonth: string;
}) {
  const { t } = useAssignStrings();
  const mutations = useScheduleMutations();
  const [acting, setActing] = useState<Acting | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const rows = sortSchedules(data.items);
  const ended = rows.filter((row) => row.status === "ended");
  const shown = showEnded ? rows : rows.filter((row) => row.status !== "ended");
  const close = () => setActing(null);
  const fail = (error: unknown) => toast.error(failureText(t, error, s.actions.failed));

  const change = (schedule: Schedule, status: ScheduleStatus) =>
    mutations.status.mutate(
      { id: schedule.id, status, revision: schedule.revision },
      {
        onSuccess: () => {
          toast.success(
            status === "paused"
              ? s.actions.paused
              : status === "ended"
                ? s.actions.endedDone
                : s.actions.resumed,
          );
          close();
        },
        onError: fail,
      },
    );
  const remove = (schedule: Schedule, test: ScheduleTest) =>
    mutations.removeTest.mutate(
      { id: schedule.id, instrumentId: test.instrument_id, revision: schedule.revision },
      {
        onSuccess: () => {
          toast.success(s.actions.removed);
          close();
        },
        onError: fail,
      },
    );

  return (
    <div className="grid gap-3">
      {shown.length === 0 ? <Empty title={s.list.emptyTitle}>{s.list.empty}</Empty> : null}
      {shown.map((schedule) => (
        <ScheduleCard
          key={schedule.id}
          schedule={schedule}
          timezone={data.timezone}
          s={s}
          act={setActing}
          change={change}
          busy={mutations.status.isPending}
        />
      ))}
      {ended.length > 0 ? (
        <div>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={showEnded}
            onClick={() => setShowEnded((value) => !value)}
          >
            {showEnded ? s.list.hideEnded : s.list.showEnded(ended.length)}
          </Button>
        </div>
      ) : null}

      {acting?.kind === "edit" ? (
        <ScheduleFormDialog
          schedule={acting.schedule}
          timezone={data.timezone}
          thisMonth={thisMonth}
          close={close}
        />
      ) : null}
      {acting?.kind === "add" ? (
        <AddToScheduleDialog schedule={acting.schedule} close={close} />
      ) : null}
      {acting?.kind === "end" || acting?.kind === "remove" ? (
        <QuestionnaireDialog
          title={
            acting.kind === "end"
              ? s.actions.endTitle(acting.schedule.name)
              : s.actions.removeTitle(acting.test.title)
          }
          description={acting.kind === "end" ? s.actions.endText : s.actions.removeText}
          close={close}
          footer={
            <>
              <Button variant="outline" onClick={close}>
                {s.actions.keep}
              </Button>
              <Button
                variant="destructive"
                loading={mutations.status.isPending || mutations.removeTest.isPending}
                onClick={() =>
                  acting.kind === "end"
                    ? change(acting.schedule, "ended")
                    : remove(acting.schedule, acting.test)
                }
              >
                {acting.kind === "end" ? s.actions.endConfirm : s.actions.removeConfirm}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}

function ScheduleCard({
  schedule,
  timezone,
  s,
  act,
  change,
  busy,
}: {
  schedule: Schedule;
  timezone: string;
  s: SchedulesStrings;
  act: (next: Acting) => void;
  change: (schedule: Schedule, status: ScheduleStatus) => void;
  busy: boolean;
}) {
  const { t, language } = useAssignStrings();
  const l = s.list;
  const can = scheduleActions(schedule);
  const tests = activeTests(schedule);
  const state = windowState(schedule, Date.now());
  const opens = schedule.next_opens_at
    ? dayText(dayIn(Date.parse(schedule.next_opens_at), timezone), language)
    : "";
  const closes = schedule.next_closes_at
    ? dayText(lastDay(schedule.next_closes_at, timezone), language)
    : "";
  return (
    <Card
      className="qs-schedule"
      role="region"
      aria-label={schedule.name}
      data-status={schedule.status}
    >
      <div className="qs-schedule-head">
        <div className="min-w-0">
          <h2>
            {schedule.name}
            <Badge status={TONE[schedule.status]} label={l.status[schedule.status]} />
          </h2>
          {schedule.status === "ended" ? null : (
            <p
              className="qs-schedule-next"
              data-state={schedule.status === "active" ? state : undefined}
            >
              {schedule.status === "paused"
                ? l.pausedNote
                : state === "open"
                  ? l.openNow(closes)
                  : state === "next"
                    ? l.opensNext(opens, closes)
                    : l.noneLeft}
            </p>
          )}
        </div>
        {can.edit ? (
          <div className="flex shrink-0 gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => act({ kind: "edit", schedule })}
              aria-label={`${s.actions.edit}: ${schedule.name}`}
            >
              <Pencil className="h-4 w-4" /> {s.actions.edit}
            </Button>
            <DropdownMenu dir={t.dir}>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label={s.actions.menu(schedule.name)}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can.addTests ? (
                  <DropdownMenuItem onSelect={() => act({ kind: "add", schedule })}>
                    {s.actions.addTests}
                  </DropdownMenuItem>
                ) : null}
                {can.pause ? (
                  <DropdownMenuItem disabled={busy} onSelect={() => change(schedule, "paused")}>
                    {s.actions.pause}
                  </DropdownMenuItem>
                ) : null}
                {can.resume ? (
                  <DropdownMenuItem disabled={busy} onSelect={() => change(schedule, "active")}>
                    {s.actions.resume}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive"
                  onSelect={() => act({ kind: "end", schedule })}
                >
                  {s.actions.end}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      <div className="qs-facts">
        <span>
          <b>
            <bdi>{schedule.is_everyone ? t.who.everyone : schedule.audience_phrase}</bdi>
          </b>
          {language === "ar" ? "، " : ", "}
          {l.reaches(schedule.reached_count)}
        </span>
        <span>{l.days(schedule.open_day, schedule.open_days)}</span>
        <span>
          {schedule.repeat === "once"
            ? l.once(monthText(schedule.first_month, language))
            : l.every(
                schedule.repeat_months ?? 1,
                monthText(schedule.first_month, language),
                schedule.last_month ? monthText(schedule.last_month, language) : null,
              )}
        </span>
        <span>{l.load(tests.length, schedule.question_count)}</span>
        {schedule.remind_days_before ? <span>{l.remind(schedule.remind_days_before)}</span> : null}
        {schedule.remind_overdue ? <span>{l.remindOverdue}</span> : null}
      </div>
      {tests.length === 0 ? (
        <p className="text-sm text-muted-foreground">{l.noTests}</p>
      ) : (
        <ul className="asm-chips" aria-label={l.tests(schedule.name)}>
          {tests.map((test) => (
            <li key={test.rule_id} className="qs-test-chip" title={`${test.title} (${test.code})`}>
              {test.title}
              <small>
                {l.testQuestions(test.item_count)}
                {test.once && schedule.repeat === "every_months" ? `, ${l.onceTag}` : ""}
              </small>
              {can.edit ? (
                <button
                  type="button"
                  aria-label={s.actions.removeTest(test.title)}
                  onClick={() => act({ kind: "remove", schedule, test })}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </li>
          ))}
          {can.addTests ? (
            <li>
              <button
                type="button"
                className="asm-more px-2 py-1"
                aria-label={`${s.actions.addTests}: ${schedule.name}`}
                onClick={() => act({ kind: "add", schedule })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> {s.actions.addTests}
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </Card>
  );
}
