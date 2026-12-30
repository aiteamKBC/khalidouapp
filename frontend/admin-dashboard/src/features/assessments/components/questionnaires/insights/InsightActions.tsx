// Spec 024 phase 3: actions on a finding, with one owner and a due date. The
// next month's figure shows whether the finding moved.
import { useId } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import {
  COMPANY,
  actionReady,
  monthName,
  score,
  signed,
  teamIdOf,
  type CompanyInsights,
  type InsightAction,
} from "../../../model/questionnaire-insights";
import { errorCode, errorStatus } from "../../../queries/admin-common";
import {
  useInsightActionMutations,
  useInsightActions,
} from "../../../queries/questionnaire-insights";
import { Badge } from "../../admin/AdminParts";
import { ChangeMark, FigureTable } from "../charts/marks";
import { PickOne } from "./parts";
import { groupNameOf } from "./TestFigures";

const TONE = { open: "pending", done: "complete", dropped: "inactive" } as const;

export type ActionDraft = {
  id: string | null;
  revision: number;
  /** "<instrument_id>:<name>", the finding this is about. */
  dimension: string;
  group: string;
  title: string;
  description: string;
  owner_name: string;
  due_date: string;
  status: InsightAction["status"];
};
export const newDraft = (dimension: string, group: string): ActionDraft => ({
  id: null,
  revision: 0,
  dimension,
  group,
  title: "",
  description: "",
  owner_name: "",
  due_date: "",
  status: "open",
});

const day = (t: InsightsStrings, iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(
    t.lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" },
  );

export function InsightActions({
  t,
  data,
  defaultDimension,
  draft,
  setDraft,
}: {
  t: InsightsStrings;
  data: CompanyInsights;
  defaultDimension: string;
  draft: ActionDraft | null;
  setDraft: (draft: ActionDraft | null) => void;
}) {
  const actions = useInsightActions(data.period);
  const id = useId();
  const nameOf = (action: InsightAction) => action.finding_dimension || action.dimension;
  const edit = (action: InsightAction) =>
    setDraft({
      id: action.id,
      revision: action.revision,
      dimension: `${action.instrument_id}:${nameOf(action)}`,
      group: action.team_id ?? COMPANY,
      title: action.title,
      description: action.description,
      owner_name: action.owner_name,
      due_date: action.due_date ?? "",
      status: action.status,
    });
  return (
    <section className="qz-card" aria-labelledby={id}>
      <div className="qz-head">
        <div>
          <h2 id={id}>{t.actions.title}</h2>
          <p className="qz-note">{t.actions.note}</p>
        </div>
        <Button
          size="sm"
          disabled={!defaultDimension}
          onClick={() => setDraft(newDraft(defaultDimension, COMPANY))}
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> {t.actions.add}
        </Button>
      </div>
      {actions.isPending ? (
        <p role="status" className="qz-note">
          {t.actions.loading}
        </p>
      ) : actions.isError ? (
        <div role="alert" className="qz-alert">
          {t.actions.failed}{" "}
          <button type="button" className="qz-link" onClick={() => void actions.refetch()}>
            {t.error.retry}
          </button>
        </div>
      ) : actions.data.length === 0 ? (
        <p className="qz-note">{t.actions.empty}</p>
      ) : (
        <FigureTable
          caption={t.actions.title}
          head={[
            t.actions.action,
            t.actions.finding,
            t.actions.owner,
            t.actions.due,
            t.actions.status,
            t.actions.progress,
            <span key="e" className="sr-only">
              {t.actions.edit}
            </span>,
          ]}
          rows={actions.data.map((action) => ({
            key: action.id,
            cells: [
              action.title,
              <span key="f">
                <bdi>{nameOf(action)}</bdi>
                <span className="qz-muted" style={{ display: "block", fontSize: 12 }}>
                  <bdi>{groupNameOf(t, data, action.team_id ?? COMPANY)}</bdi>
                  {action.period ? `, ${monthName(action.period, t.lang)}` : ""}
                </span>
              </span>,
              <bdi key="o">{action.owner_name || "–"}</bdi>,
              action.due_date ? day(t, action.due_date) : "–",
              <Badge
                key="s"
                status={TONE[action.status]}
                label={t.actions.statuses[action.status]}
              />,
              action.progress && action.progress.now !== null ? (
                <span key="p">
                  <ChangeMark
                    value={action.progress.change}
                    text={signed(action.progress.change)}
                  />
                  <span className="qz-muted" style={{ display: "block", fontSize: 12 }}>
                    {t.actions.moved(score(action.progress.then), score(action.progress.now))}
                    {action.progress.now_period
                      ? `, ${monthName(action.progress.now_period, t.lang)}`
                      : ""}
                  </span>
                </span>
              ) : (
                <span key="p" className="qz-muted">
                  {t.actions.noProgress}
                </span>
              ),
              <Button
                key="e"
                variant="outline"
                size="sm"
                aria-label={t.actions.editLabel(action.title)}
                onClick={() => edit(action)}
              >
                {t.actions.edit}
              </Button>,
            ],
          }))}
        />
      )}
      {draft ? <ActionDialog t={t} data={data} draft={draft} setDraft={setDraft} /> : null}
    </section>
  );
}

function ActionDialog({
  t,
  data,
  draft,
  setDraft,
}: {
  t: InsightsStrings;
  data: CompanyInsights;
  draft: ActionDraft;
  setDraft: (draft: ActionDraft | null) => void;
}) {
  const mutations = useInsightActionMutations();
  const id = useId();
  const error = mutations.create.error ?? mutations.update.error;
  const pending = mutations.create.isPending || mutations.update.isPending;
  const change = (next: Partial<ActionDraft>) => setDraft({ ...draft, ...next });
  const save = () => {
    const fields = {
      title: draft.title.trim(),
      description: draft.description.trim(),
      owner_name: draft.owner_name.trim(),
      due_date: draft.due_date || null,
    };
    const done = {
      onSuccess: () => {
        toast.success(t.actions.saved);
        setDraft(null);
      },
    };
    if (draft.id) {
      mutations.update.mutate(
        {
          id: draft.id,
          body: { ...fields, status: draft.status, expected_revision: draft.revision },
        },
        done,
      );
      return;
    }
    const split = draft.dimension.indexOf(":");
    mutations.create.mutate(
      {
        ...fields,
        period: data.period,
        instrument_id: draft.dimension.slice(0, split),
        dimension: draft.dimension.slice(split + 1),
        team_id: teamIdOf(draft.group),
        owner_admin_user_id: null,
      },
      done,
    );
  };
  const testTitle = (instrumentId: string) =>
    data.tests.find((test) => test.instrument_id === instrumentId)?.title ?? "";
  return (
    <Dialog open onOpenChange={(open) => (!open ? setDraft(null) : undefined)}>
      <DialogContent dir={t.lang === "ar" ? "rtl" : "ltr"} lang={t.lang}>
        <DialogHeader>
          <DialogTitle>{draft.id ? t.actions.editTitle : t.actions.addTitle}</DialogTitle>
          <DialogDescription>{t.actions.dialog}</DialogDescription>
        </DialogHeader>
        <form
          className="qz"
          onSubmit={(event) => {
            event.preventDefault();
            if (actionReady(draft) && !pending) save();
          }}
        >
          {draft.id ? null : (
            <div className="qz-columns">
              <PickOne
                lang={t.lang}
                label={t.actions.dimension}
                value={draft.dimension}
                onChange={(dimension) => change({ dimension })}
                options={data.dimensions.map((entry) => ({
                  value: entry.key,
                  label: `${entry.name} (${testTitle(entry.instrument_id)})`,
                }))}
              />
              <PickOne
                lang={t.lang}
                label={t.actions.for}
                value={draft.group}
                onChange={(group) => change({ group })}
                options={[
                  { value: COMPANY, label: t.company },
                  ...data.teams
                    .filter((team) => teamIdOf(team.key))
                    .map((team) => ({ value: team.key, label: team.name })),
                ]}
              />
            </div>
          )}
          <div className="qz-field">
            <label htmlFor={`${id}-title`}>{t.actions.what}</label>
            <Input
              id={`${id}-title`}
              maxLength={240}
              dir="auto"
              value={draft.title}
              onChange={(event) => change({ title: event.target.value })}
            />
          </div>
          <div className="qz-field">
            <label htmlFor={`${id}-details`}>{t.actions.details}</label>
            <Textarea
              id={`${id}-details`}
              rows={3}
              dir="auto"
              value={draft.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          </div>
          <div className="qz-columns">
            <div className="qz-field">
              <label htmlFor={`${id}-owner`}>{t.actions.owner}</label>
              <Input
                id={`${id}-owner`}
                maxLength={240}
                dir="auto"
                value={draft.owner_name}
                onChange={(event) => change({ owner_name: event.target.value })}
              />
            </div>
            <div className="qz-field">
              <label htmlFor={`${id}-due`}>{t.actions.due}</label>
              <Input
                id={`${id}-due`}
                type="date"
                value={draft.due_date}
                onChange={(event) => change({ due_date: event.target.value })}
              />
            </div>
            {draft.id ? (
              <PickOne
                lang={t.lang}
                label={t.actions.status}
                value={draft.status}
                onChange={(status) => change({ status: status as ActionDraft["status"] })}
                options={(["open", "done", "dropped"] as const).map((value) => ({
                  value,
                  label: t.actions.statuses[value],
                }))}
              />
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="qz-alert">
              {errorStatus(error) === 409 || errorCode(error)?.includes("CONFLICT")
                ? t.actions.conflict
                : t.actions.saveFailed}
            </p>
          ) : actionReady(draft) ? null : (
            <p className="qz-note">{t.actions.needed}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDraft(null)}>
              {t.actions.cancel}
            </Button>
            <Button type="submit" disabled={!actionReady(draft)} loading={pending}>
              {t.actions.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
