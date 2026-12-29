import { useRef, useState, type ReactNode } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Settings2 } from "../kit/icons";
import { Choice, Empty, Skeleton } from "../kit/kit";
import type { SettingsSearch } from "../model/access";
import { explain } from "../model/messages";
import { termsClosed } from "../model/task-form";
import { HouseError, type HouseCard, type SettingsAt } from "../model/types";
import {
  useAccountLinks,
  useAccounts,
  useDirectory,
  useHouseActions,
  useHouses,
} from "../queries/houses";
import { useTask } from "../queries/tasks";
import {
  useCatalogue,
  useSaveSettings,
  useSettingsAt,
  useSettingsHistory,
} from "../queries/settings";
import { Ask } from "./Ask";
import { LanguageButton, PageFailed, useAuction } from "./AuctionLayout";
import { AccountsView } from "./settings/AccountsView";
import { CrestsView } from "./settings/CrestsView";
import { HousesView } from "./settings/HousesView";
import { RulesView, type Scope } from "./settings/RulesView";

type Page = "rules" | "crests" | "houses" | "accounts";
type Props = { search: SettingsSearch; onSearch: (next: SettingsSearch) => void };

/** Rules for everyone here; team crests, houses and accounts for admins only. The address says which one is open. */
export function SettingsPage({ search, onSearch }: Props) {
  const { t } = useText();
  const { status } = useAuction();
  const unsaved = useRef(false);
  const leaving = useBlocker({
    shouldBlockFn: () => unsaved.current,
    enableBeforeUnload: () => unsaved.current,
    withResolver: true,
  });
  const page: Page = !status.is_admin ? "rules" : search.new ? "houses" : (search.view ?? "rules");
  const back = (
    <>
      <ChevronLeft size={18} />
      <span>
        {search.task
          ? t("Task", "المهمة")
          : search.house
            ? t("Board", "اللوحة")
            : t("Houses", "الدور")}
      </span>
    </>
  );
  return (
    <div className="page page-settings">
      <Bar
        icon={<Settings2 size={22} />}
        title={t("Settings", "الإعدادات")}
        back={
          search.house && page === "rules" ? (
            <Link
              to="/auction-houses/$houseId"
              params={{ houseId: search.house }}
              search={search.task ? { task: search.task } : {}}
              className="btn btn-quiet back"
            >
              {back}
            </Link>
          ) : (
            <Link to="/auction-houses" className="btn btn-quiet back">
              <ChevronLeft size={18} />
              <span>{t("Houses", "الدور")}</span>
            </Link>
          )
        }
      >
        {status.is_admin && (
          <div className="settings-tabs">
            <Choice<Page>
              label={t("Settings pages", "صفحات الإعدادات")}
              value={page}
              onChange={(next) => next !== page && onSearch(next === "rules" ? {} : { view: next })}
              options={[
                { value: "rules", label: t("Rules", "القواعد") },
                { value: "crests", label: t("Team crests", "شارات الفرق") },
                { value: "houses", label: t("Houses", "الدور") },
                { value: "accounts", label: t("Accounts", "الحسابات") },
              ]}
            />
          </div>
        )}
        <LanguageButton />
      </Bar>
      {page === "rules" ? (
        <Rules search={search} onSearch={onSearch} unsaved={unsaved} />
      ) : page === "crests" ? (
        <Crests />
      ) : page === "accounts" ? (
        <Accounts />
      ) : (
        <Houses search={search} onSearch={onSearch} />
      )}
      {leaving.status === "blocked" && (
        <Ask
          title={t("Leave without saving?", "هل تغادر دون حفظ؟")}
          body={t("The rules you changed are not saved yet.", "لم تُحفظ القواعد التي غيّرتها بعد.")}
          confirm={t("Discard changes", "تجاهل التغييرات")}
          cancel={t("Keep editing", "تابع التعديل")}
          onConfirm={leaving.proceed}
          onCancel={leaving.reset}
        />
      )}
    </div>
  );
}

type Read = { data: unknown; error: unknown; refetch: () => unknown };
/** The first of these that failed with nothing to show, or the page while any is still loading. */
function Waiting({ reads }: { reads: Read[] }): ReactNode {
  const { t } = useText();
  const failed = reads.find((read) => read.error && !read.data);
  if (failed)
    return (
      <PageFailed
        error={failed.error}
        onRetry={() =>
          reads.forEach((read) => {
            if (!read.data) void read.refetch();
          })
        }
      />
    );
  return (
    <div className="settings-wait" role="status">
      <span className="sr">{t("Loading the settings", "جارٍ تحميل الإعدادات")}</span>
      <Skeleton style={{ height: 60, width: "min(620px, 100%)", justifySelf: "center" }} />
      <div className="settings" aria-hidden="true">
        <div className="settings-nav">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} style={{ height: 40 }} />
          ))}
        </div>
        <div className="settings-body">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ height: 64, marginBottom: 12 }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Rules({ search, onSearch, unsaved }: Props & { unsaved: { current: boolean } }) {
  const { t, l } = useText();
  const { status, notify } = useAuction();
  const houses = useHouses();
  const directory = useDirectory();
  const catalogue = useCatalogue();
  const save = useSaveSettings();
  const [group, setGroup] = useState(search.group ?? "form");
  const task = useTask(search.task ?? "", Boolean(search.task));
  const last = useRef<SettingsAt | undefined>(undefined);
  const list = houses.data?.houses ?? [];

  const first = list[0]?.id;
  const scope: Scope | null = search.task
    ? { level: "task", id: search.task }
    : search.house
      ? { level: "house", id: search.house }
      : status.is_admin
        ? { level: "company" }
        : first
          ? { level: "house", id: first }
          : null;
  const level = scope?.level ?? "company",
    ownerId = scope && scope.level !== "company" ? scope.id : null;
  const at = useSettingsAt(level, ownerId, scope !== null);
  const history = useSettingsHistory(level, ownerId, 30, scope !== null);
  if (at.data) last.current = at.data;

  if (!scope && houses.data)
    return (
      <Empty art="keys" title={t("You do not manage a house", "لا تدير أي دار")}>
        {t(
          "An admin names the managers of each house. The rules of yours will appear here.",
          "يعيّن المسؤولون مديري كل دار، وستظهر قواعد دارك هنا.",
        )}
      </Empty>
    );
  const shown = at.data ?? (at.error ? undefined : last.current);
  // Whoever works on the task may only read its rules. Until that is known, nothing here looks open to change.
  if (!scope || !shown || !catalogue.data || !houses.data || (search.task && !task.data))
    return (
      <>
        <Waiting reads={[catalogue, houses, at, ...(search.task ? [task] : [])]} />
        {at.error && status.is_admin && level !== "company" && (
          <p className="mid">
            <Link to="/auction-houses/settings" search={{}} className="btn btn-quiet">
              {t("Open the company rules", "افتح قواعد الشركة")}
            </Link>
          </p>
        )}
      </>
    );

  const go = (next: Scope) => {
    unsaved.current = false; // RulesView has already asked
    save.reset();
    onSearch(
      next.level === "company"
        ? {}
        : next.level === "house"
          ? { house: next.id }
          : { ...(shown.house && { house: shown.house.id }), task: next.id },
    );
  };
  const key =
    save.error instanceof HouseError && typeof save.error.details.key === "string"
      ? save.error.details.key
      : null;
  return (
    <RulesView
      isAdmin={status.is_admin}
      catalogue={catalogue.data}
      houses={list}
      directory={directory.data}
      at={shown}
      loading={!at.data}
      closed={Boolean(search.task) && termsClosed(task.data?.can)}
      held={Boolean(search.task && task.data?.holder)}
      scope={scope}
      onScope={go}
      group={group}
      onGroup={setGroup}
      onDirty={(dirty) => {
        unsaved.current = dirty;
      }}
      saving={save.isPending}
      failure={save.error ? { key, text: l(explain(save.error)) } : null}
      history={history.data ?? []}
      onSave={async (change) => {
        if (save.isPending || !at.data) return false;
        try {
          await save.mutateAsync({ level, owner_id: ownerId, ...change });
        } catch {
          return false; // shown beside the rule, from `failure`
        }
        notify({
          title: t("Rules saved", "حُفظت القواعد"),
          ...(shown.house ? { house: shown.house } : {}),
          body:
            level === "company"
              ? t(
                  "They apply to every house that has not set its own.",
                  "تسري على كل دار لم تحدد قيمها الخاصة.",
                )
              : (shown.task?.title ?? (shown.house ? l(shown.house.name) : "")),
        });
        return true;
      }}
    />
  );
}

function Crests() {
  const { t, l } = useText();
  const { notify } = useAuction();
  const directory = useDirectory();
  const houses = useHouses();
  const { saveArms } = useHouseActions();
  if (!directory.data || !houses.data) return <Waiting reads={[directory, houses]} />;
  const { teams } = directory.data;
  return (
    <CrestsView
      teams={teams}
      houses={houses.data.houses}
      saving={saveArms.isPending}
      failure={saveArms.error ? l(explain(saveArms.error)) : null}
      onSave={(teamId, arms) => {
        if (saveArms.isPending) return;
        saveArms.mutate(
          { teamId, arms },
          {
            onSuccess: () =>
              notify({
                title: t("Crest saved", "حُفظت الشارة"),
                body: teams.find((team) => team.id === teamId)?.name ?? "",
              }),
          },
        );
      }}
    />
  );
}

function Accounts() {
  const { t, l } = useText();
  const { notify } = useAuction();
  const accounts = useAccounts();
  const directory = useDirectory();
  const links = useAccountLinks();
  if (!accounts.data || !directory.data) return <Waiting reads={[accounts, directory]} />;
  return (
    <AccountsView
      accounts={accounts.data}
      directory={directory.data}
      saving={links.isPending}
      failure={links.error ? l(explain(links.error)) : null}
      onReset={links.reset}
      onLink={async (account, employee) => {
        try {
          await links.mutateAsync({ accountId: account.id, employeeId: employee?.id ?? null });
        } catch {
          return false; // shown in the open row, from `failure`
        }
        notify(
          employee
            ? {
                title: t("Linked", "تم الربط"),
                body: t(
                  `${account.name}'s account now belongs to ${employee.name}.`,
                  `أصبح حساب ${account.name} تابعًا للموظف ${employee.name}.`,
                ),
              }
            : {
                title: t("Unlinked", "أُلغي الربط"),
                body: t(
                  `${account.name}'s account is now in the first list.`,
                  `انتقل حساب ${account.name} إلى القائمة الأولى.`,
                ),
              },
        );
        return true;
      }}
    />
  );
}

function Houses({ search, onSearch }: Props) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const directory = useDirectory();
  const active = useHouses();
  const archived = useHouses("archived");
  const { create, update } = useHouseActions();
  if (!directory.data || !active.data || !archived.data)
    return <Waiting reads={[directory, active, archived]} />;
  const houses = [...active.data.houses, ...archived.data.houses];
  const picked = search.new ? "new" : (search.house ?? houses[0]?.id ?? "new");
  const pick = (id: string) => {
    create.reset();
    update.reset();
    onSearch(id === "new" ? { view: "houses", new: true } : { view: "houses", house: id });
  };
  const said = (title: string) => (house: HouseCard) =>
    notify({ title, body: l(house.name), house });
  const error = create.error ?? update.error;
  const saving = create.isPending || update.isPending;
  return (
    <HousesView
      houses={houses}
      directory={directory.data}
      picked={picked}
      onPick={pick}
      saving={saving}
      failure={error ? l(explain(error)) : null}
      onRules={(house) => onSearch({ house: house.id })}
      onSave={(input, house) => {
        if (saving) return;
        if (house)
          return update.mutate(
            { houseId: house.id, body: input },
            { onSuccess: said(t("House saved", "حُفظت الدار")) },
          );
        const { unlinked_manager_ids: _, ...fresh } = input;
        create.mutate(fresh, {
          onSuccess: (made) => {
            said(t("House opened", "افتُتحت الدار"))(made);
            pick(made.id);
          },
        });
      }}
      onArchive={(house, toArchive) => {
        if (saving) return;
        update.mutate(
          { houseId: house.id, body: { status: toArchive ? "archived" : "active" } },
          {
            onSuccess: said(
              toArchive
                ? t("House archived", "أُرشفت الدار")
                : t("House is open again", "أُعيد فتح الدار"),
            ),
          },
        );
      }}
    />
  );
}
