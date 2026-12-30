// Exams > Schedule (spec 024): named questionnaire schedules, the month they
// make, and the anonymous staff survey. Leaders see only their own schedules.
import { useState } from "react";
import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { pickAdminStrings } from "../../i18n/admin";
import { schedulesAr } from "../../i18n/questionnaires-schedules-ar";
import { schedulesEn } from "../../i18n/questionnaires-schedules-en";
import { has } from "../../model/admin-access";
import { monthIn, type ScheduleTab } from "../../model/schedules";
import { useAssessmentAccess } from "../../queries/access";
import { useSchedules } from "../../queries/schedules";
import { LoadState } from "../questionnaires/assign/states";
import { useAssignStrings } from "../questionnaires/assign/strings";
import { CalendarPanel } from "../questionnaires/schedules/CalendarPanel";
import { ScheduleFormDialog } from "../questionnaires/schedules/ScheduleFormDialog";
import { SchedulesPanel } from "../questionnaires/schedules/SchedulesPanel";
import { SentSoFar } from "../questionnaires/schedules/SentSoFar";
import "../questionnaires/schedules/schedules.css";
import { AssessmentsPage } from "./AdminParts";
import { StaffSurveyPanel } from "./StaffSurveyPanel";

export function SchedulePage({
  tab: asked,
  onTab,
}: {
  tab: ScheduleTab;
  onTab: (tab: ScheduleTab) => void;
}) {
  const { t, language } = useAssignStrings();
  const s = pickAdminStrings(language, schedulesEn, schedulesAr);
  const access = useAssessmentAccess().data;
  const manages = has(access, "assessments.schedule.manage");
  // The anonymous survey belongs to HR.
  const tab = asked === "survey" && !manages ? "schedules" : asked;
  const list = useSchedules();
  const [creating, setCreating] = useState(false);
  const thisMonth = list.data ? monthIn(Date.now(), list.data.timezone) : "";
  return (
    <AssessmentsPage
      translated
      title={s.page.title}
      description={access?.is_hr ? s.page.descriptionHr : s.page.descriptionLeader}
      actions={
        tab === "survey" ? null : (
          <Button disabled={!list.data} onClick={() => setCreating(true)}>
            <CalendarPlus className="h-4 w-4" /> {s.page.create}
          </Button>
        )
      }
    >
      <Tabs dir={t.dir} value={tab} onValueChange={(next) => onTab(next as ScheduleTab)}>
        <TabsList className="mb-3">
          <TabsTrigger value="schedules">{s.page.tabs.schedules}</TabsTrigger>
          <TabsTrigger value="calendar">{s.page.tabs.calendar}</TabsTrigger>
          {manages ? <TabsTrigger value="survey">{s.page.tabs.survey}</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="schedules">
          <LoadState t={t} query={list} subject={s.list.subject}>
            {(data) => <SchedulesPanel data={data} s={s} thisMonth={thisMonth} />}
          </LoadState>
          {manages ? <SentSoFar s={s} /> : null}
        </TabsContent>
        <TabsContent value="calendar">
          <LoadState t={t} query={list} subject={s.calendar.subject}>
            {() => <CalendarPanel s={s} thisMonth={thisMonth} />}
          </LoadState>
        </TabsContent>
        {manages ? (
          <TabsContent value="survey">
            <StaffSurveyPanel />
          </TabsContent>
        ) : null}
      </Tabs>
      {creating && list.data ? (
        <ScheduleFormDialog
          timezone={list.data.timezone}
          thisMonth={thisMonth}
          close={() => setCreating(false)}
        />
      ) : null}
    </AssessmentsPage>
  );
}
