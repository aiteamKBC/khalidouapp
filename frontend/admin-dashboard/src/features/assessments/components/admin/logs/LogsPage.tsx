// Spec 021 part 3: Assessments > Logs (HR and general admin only). Three tabs
// share one filter row in the URL: Activity, Errors (repeats grouped) and
// Problem reports. Server pages; the CSV holds the current filter.
import { useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { logsAr } from "../../../i18n/admin-logs-ar";
import { logsEn, type LogsStrings } from "../../../i18n/admin-logs-en";
import { resultsAr } from "../../../i18n/admin-results-ar";
import { resultsEn, type ResultsStrings } from "../../../i18n/admin-results-en";
import { tableAr } from "../../../i18n/admin-table-ar";
import { tableEn, type TableStrings } from "../../../i18n/admin-table-en";
import { formatDayNumeric } from "../../../model/list-search";
import {
  LOG_TABS,
  activeLogFilters,
  defaultRangeOf,
  isLogTab,
  resetLogFilters,
  tabOf,
  withLogFilters,
  withTab,
  type LogFilterKey,
  type LogPerson,
  type LogTab,
  type LogsSearch,
} from "../../../model/logs";
import { errorMessage } from "../../../queries/admin-common";
import { useLogEvents, useLogsCsv, useProblemReports } from "../../../queries/admin-logs";
import { AssessmentsPage } from "../AdminParts";
import type { PickedTest } from "../results/ResultsFilters";
import {
  Header,
  ListFrame,
  ListTable,
  MessageRow,
  SkeletonRows,
  TableEmpty,
  TableError,
  TablePager,
} from "../table/DataTable";
import { EventRows } from "./EventRows";
import { LogsFilters } from "./LogsFilters";
import { ReportRows } from "./ReportRows";
import { TimelineDialog } from "./TimelineDialog";
import "./logs.css";

export function LogsPage({
  search,
  onSearch,
}: {
  search: LogsSearch;
  onSearch: (next: LogsSearch) => void;
}) {
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, logsEn, logsAr);
  const tr = pickAdminStrings(language, resultsEn, resultsAr);
  const tt = pickAdminStrings(language, tableEn, tableAr);
  const tab = tabOf(search);
  const csv = useLogsCsv();
  const download = () =>
    csv.mutate(search, {
      onSuccess: (name) => toast.success(t.actions.downloaded(name)),
      onError: (error) => toast.error(errorMessage(error, t.actions.downloadFailed)),
    });
  return (
    <AssessmentsPage
      translated
      title={t.title}
      description={t.description}
      actions={
        <Button variant="outline" onClick={download} disabled={csv.isPending}>
          <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
          {csv.isPending ? t.actions.downloading : t.actions.download}
        </Button>
      }
    >
      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (isLogTab(next)) onSearch(withTab(search, next));
        }}
      >
        <TabsList aria-label={t.tabsLabel}>
          {LOG_TABS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {t.tabs[key]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="asm-log-tab">
          <LogsList t={t} tr={tr} tt={tt} tab={tab} search={search} onSearch={onSearch} />
        </TabsContent>
      </Tabs>
    </AssessmentsPage>
  );
}

function LogsList({
  t,
  tr,
  tt,
  tab,
  search,
  onSearch,
}: {
  t: LogsStrings;
  tr: ResultsStrings;
  tt: TableStrings;
  tab: LogTab;
  search: LogsSearch;
  onSearch: (next: LogsSearch) => void;
}) {
  const events = useLogEvents(search);
  const reports = useProblemReports(search);
  const list = tab === "reports" ? reports : events;
  const [picked, setPicked] = useState<PickedTest | null>(null);
  const [person, setPerson] = useState<LogPerson | null>(null);
  const [timeline, setTimeline] = useState<{ id: string; name: string | null } | null>(null);
  const grouped = tab === "errors" && !search.flat;
  const columns = tab === "reports" ? 8 : grouped ? 8 : 7;
  const active = activeLogFilters(search);
  const personName = person && person.id === search.person ? person.name : null;
  const describe = active
    .map((key) => filterWord(t, key, search, personName, picked))
    .filter(Boolean)
    .join(", ");
  const choosePerson = (chosen: LogPerson) => {
    setPerson(chosen);
    onSearch(withLogFilters(search, { person: chosen.id }));
  };
  const openTimeline = (id: string, name: string | null) => setTimeline({ id, name });
  const total = list.data?.meta.total;
  const empty =
    tab === "reports"
      ? { title: t.empty.reports, body: t.empty.reportsBody }
      : tab === "errors"
        ? { title: t.empty.errors, body: t.empty.errorsBody }
        : { title: t.empty.activity, body: t.empty.activityBody };
  return (
    <>
      <LogsFilters
        t={t}
        tr={tr}
        tt={tt}
        search={search}
        personName={personName}
        updating={list.isFetching && !list.isPending}
        picked={picked}
        onPick={setPicked}
        onSearch={onSearch}
        defaultRange={tab === "reports" ? null : defaultRangeOf(events.data?.meta)}
      />
      <ListFrame label={t.caption[tab]} busy={list.isFetching}>
        <div className="asm-dt-head">
          <span className="asm-dt-count" role="status" aria-live="polite">
            {typeof total === "number" ? t.count(total, tab) : ""}
          </span>
        </div>
        {list.isError && list.data ? (
          <TableError
            t={tt}
            subject={t.subject[tab]}
            error={list.error}
            retry={() => void list.refetch()}
            stale
          />
        ) : null}
        <ListTable caption={t.caption[tab]} stale={list.isPlaceholderData}>
          <thead>
            {tab === "reports" ? (
              <tr>
                <th scope="col" className="asm-log-toggle">
                  <span className="sr-only">{t.row.detail}</span>
                </th>
                <Header>{t.columns.time}</Header>
                <Header>{t.columns.problem}</Header>
                <Header>{t.columns.where}</Header>
                <Header flex={{ share: "40%", min: "10rem" }}>{t.columns.person}</Header>
                <Header>{t.columns.test}</Header>
                <Header>{t.columns.status}</Header>
                <Header>{t.columns.handledBy}</Header>
              </tr>
            ) : (
              <tr>
                <th scope="col" className="asm-log-toggle">
                  <span className="sr-only">{t.row.detail}</span>
                </th>
                <Header>{t.columns.time}</Header>
                <Header>{t.columns.event}</Header>
                <Header flex={{ share: "45%", min: "12rem" }}>{t.columns.summary}</Header>
                <Header>{t.columns.person}</Header>
                <Header>{t.columns.test}</Header>
                {grouped ? <Header align="end">{t.columns.seen}</Header> : null}
                <Header>{t.columns.by}</Header>
              </tr>
            )}
          </thead>
          {list.isPending ? (
            <SkeletonRows columns={columns} t={tt} />
          ) : list.isError && !list.data ? (
            <MessageRow columns={columns}>
              <TableError
                t={tt}
                subject={t.subject[tab]}
                error={list.error}
                retry={() => void list.refetch()}
              />
            </MessageRow>
          ) : (list.data?.data.length ?? 0) === 0 ? (
            <MessageRow columns={columns}>
              <TableEmpty
                t={tt}
                title={active.length > 0 ? t.empty.filtered : empty.title}
                body={active.length > 0 ? undefined : empty.body}
                filterText={active.length > 0 ? describe : null}
                onReset={() => onSearch(resetLogFilters(search))}
              />
            </MessageRow>
          ) : tab === "reports" ? (
            <ReportRows
              t={t}
              rows={reports.data?.data ?? []}
              columns={columns}
              onPerson={choosePerson}
              onTimeline={openTimeline}
            />
          ) : (
            <EventRows
              t={t}
              rows={events.data?.data ?? []}
              grouped={grouped}
              columns={columns}
              onPerson={choosePerson}
              onTimeline={openTimeline}
            />
          )}
        </ListTable>
        {list.data ? (
          <TablePager
            t={tt}
            meta={list.data.meta}
            onPage={(page) => onSearch({ ...search, page: page > 1 ? page : undefined })}
          />
        ) : null}
      </ListFrame>
      {timeline || search.timeline ? (
        <TimelineDialog
          attemptId={timeline?.id ?? search.timeline!}
          name={timeline?.name ?? null}
          close={() => {
            setTimeline(null);
            if (search.timeline) onSearch({ ...search, timeline: undefined });
          }}
        />
      ) : null}
    </>
  );
}

/** One active filter in words, for the empty state. */
function filterWord(
  t: LogsStrings,
  key: LogFilterKey,
  search: LogsSearch,
  personName: string | null,
  picked: PickedTest | null,
): string | null {
  switch (key) {
    case "q":
      return search.q ? t.filterWords.q(search.q) : null;
    case "person":
      return search.person ? t.filterWords.person(personName ?? t.filters.chosenPerson) : null;
    case "test":
      return search.test
        ? t.filterWords.test(picked?.id === search.test ? picked.label : search.test.slice(0, 8))
        : null;
    case "attempt":
      return search.attempt ? t.filterWords.attempt : null;
    case "type":
      return search.type ? t.filterWords.type(t.events[search.type] ?? search.type) : null;
    case "status":
      return search.status ? t.filterWords.status(t.statuses[search.status]) : null;
    case "from":
      return search.from ? t.filterWords.from(formatDayNumeric(search.from)) : null;
    case "to":
      return search.to ? t.filterWords.to(formatDayNumeric(search.to)) : null;
  }
}
