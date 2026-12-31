import { useEffect, useState } from "react";
import { CrestWall } from "../../kit/hero";
import { GROUP_ICONS, Lock, Search, SlidersHorizontal } from "../../kit/icons";
import { useText } from "../../kit/i18n";
import { Badge, Button, Crest, Empty } from "../../kit/kit";
import {
  current,
  describe,
  edit,
  findProblem,
  isOwn,
  matching,
  toRequest,
  visible,
  type Draft,
} from "../../model/settings";
import type {
  Catalogue,
  Directory,
  HouseCard,
  Setting,
  SettingChange,
  SettingsAt,
  SettingValue,
} from "../../model/types";
import { checkTermsReason } from "../../model/task-form";
import { OwnTerms, Unlinked, WhyTerms } from "../OwnTerms";
import { Control, allPeople, personKey } from "./controls";

/** "company", or a house id. A task's rules open from the task and show the task as a third level. */
export type Scope = { level: "company" } | { level: "house" | "task"; id: string };
const scopeKey = (scope: Scope) =>
  scope.level === "company" ? "company" : `${scope.level}:${scope.id}`;
const COMPANY = { everyone: true, teams: [] };

export function RulesView({
  isAdmin,
  catalogue,
  houses,
  directory,
  at,
  loading,
  closed,
  held,
  scope,
  onScope,
  group,
  onGroup,
  onSave,
  onDirty,
  saving,
  failure,
  history,
}: {
  isAdmin: boolean;
  catalogue: Catalogue;
  houses: HouseCard[];
  directory: Directory | undefined;
  at: SettingsAt;
  scope: Scope;
  onScope: (scope: Scope) => void;
  /** `at` is still the previous place while the chosen one is on its way. It cannot be edited then. */
  loading: boolean;
  /** The rules of a task this reader works on: to be read, not changed. */
  closed?: boolean;
  /** Somebody has this task, so changing its rules takes a reason. */
  held?: boolean;
  group: string;
  onGroup: (group: string) => void;
  onSave: (change: ReturnType<typeof toRequest> & { reason?: string }) => Promise<boolean>;
  onDirty: (dirty: boolean) => void;
  saving: boolean;
  failure: { key: string | null; text: string } | null;
  history: SettingChange[];
}) {
  const { t, l, lang, count } = useText();
  const [find, setFind] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [why, setWhy] = useState("");
  const [asked, setAsked] = useState(false);
  const [leaving, setLeaving] = useState<Scope | null>(null);
  const level = at.level;
  const items = catalogue.settings.filter((item) => item.levels.includes(level));
  const changes = Object.keys(draft);
  const dirty = changes.length > 0;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  const people = allPeople(directory);
  const personName = (id: string) =>
    people.find((one) => personKey(one) === id)?.name ??
    t("someone not on your list", "شخص ليس في قائمتك");
  const show = (item: Setting, value: SettingValue | undefined) =>
    describe(item, value, lang, t, personName);
  const source = (from: SettingsAt["inherited"][string]["source"]) =>
    from === "house"
      ? at.house
        ? l(at.house.name)
        : t("the house", "الدار")
      : from === "company"
        ? t("the company", "الشركة")
        : t("the starting value", "القيمة الأولية");
  const here =
    level === "company"
      ? t("Company", "الشركة")
      : level === "task"
        ? (at.task?.title ?? "")
        : at.house
          ? l(at.house.name)
          : "";

  const local = findProblem(items, at, draft, t);
  const refused = failure?.key
    ? catalogue.settings.find((item) => item.key === failure.key)
    : undefined;
  const problem =
    local ??
    (refused && failure ? { key: refused.key, group: refused.group, text: failure.text } : null);
  const reveal = (key: string, inGroup: string) => {
    setFind("");
    onGroup(inGroup);
    requestAnimationFrame(() => {
      const row = document.getElementById(`setting-${key}`);
      row?.scrollIntoView({ block: "center" });
      row?.querySelector<HTMLElement>("input, button, select")?.focus({ preventScroll: true });
    });
  };
  const save = async () => {
    if (local) return reveal(local.key, local.group);
    if (held && checkTermsReason(why)) return setAsked(true);
    if (await onSave({ ...toRequest(draft), ...(held && { reason: why.trim() }) })) {
      setDraft({});
      setWhy("");
      setAsked(false);
    }
  };
  const change = (next: Scope) => {
    if (scopeKey(next) === scopeKey(scope)) return;
    if (dirty) setLeaving(next);
    else onScope(next);
  };

  const groups = catalogue.groups.filter((one) => items.some((item) => item.group === one.id));
  const active = groups.find((one) => one.id === group) ?? groups[0]!;
  const ActiveIcon = GROUP_ICONS[active.icon] ?? SlidersHorizontal;
  const searching = find.trim().length > 0;
  const matches = matching(items, find);

  const row = (item: Setting) => {
    const parent = at.inherited[item.key]!;
    const users = houses.filter((house) => at.differs[item.key]?.includes(house.id));
    const wide = ["columns", "metrics", "people", "event", "name"].includes(item.kind);
    const wrong = problem?.key === item.key;
    return (
      <div
        key={item.key}
        id={`setting-${item.key}`}
        className={`setting${wide ? " is-wide" : ""}${item.needs ? " is-sub" : ""}${item.key in draft ? " is-changed" : ""}`}
      >
        <div className="setting-text">
          <strong>{l(item.label)}</strong>
          {item.help && <p>{l(item.help)}</p>}
        </div>
        <div className="setting-control">
          <Control
            item={item}
            value={current(item, at, draft)}
            onChange={(value) => setDraft((all) => edit(item, value, at, all))}
            catalogue={catalogue}
            directory={directory}
            invalid={wrong}
          />
          {wrong && (
            <p className="field-error" role="alert">
              {problem.text}
            </p>
          )}
        </div>
        <p className="setting-from">
          {level === "company" ? (
            users.length > 0 && (
              <>
                {t("Different in", "مختلف في")}{" "}
                {users.map((one) => (
                  <button
                    key={one.id}
                    type="button"
                    aria-label={t(`Open the rules of ${l(one.name)}`, `افتح قواعد ${l(one.name)}`)}
                    onClick={() => change({ level: "house", id: one.id })}
                  >
                    <Crest house={one} size={18} rim="transparent" />
                    {l(one.name)}
                  </button>
                ))}
              </>
            )
          ) : isOwn(item, at, draft) ? (
            <>
              <Badge tone="info">
                {level === "task"
                  ? t("Set for this task", "خاص بهذه المهمة")
                  : t("Set for this house", "خاص بهذه الدار")}
              </Badge>
              <button
                type="button"
                onClick={() => setDraft((all) => edit(item, undefined, at, all))}
              >
                {t(
                  `Use the value from ${source(parent.source)}: ${show(item, parent.value)}`,
                  `استخدم القيمة من ${source(parent.source)}: ${show(item, parent.value)}`,
                )}
              </button>
            </>
          ) : (
            <>{t(`From ${source(parent.source)}`, `من ${source(parent.source)}`)}</>
          )}
        </p>
      </div>
    );
  };

  return (
    <>
      <CrestWall
        label={t("Rules for", "قواعد")}
        value={scopeKey(scope)}
        onChange={(key) => {
          const [next, id] = key.split(":");
          change(
            next === "company"
              ? { level: "company" }
              : { level: next as "house" | "task", id: id! },
          );
        }}
        items={[
          ...(isAdmin
            ? [
                {
                  value: "company",
                  house: COMPANY,
                  name: t("Company", "الشركة"),
                  sub: t("Used by every house", "تستخدمها كل الدور"),
                },
              ]
            : []),
          ...houses.map((one) => ({ value: `house:${one.id}`, house: one, name: l(one.name) })),
          ...(scope.level === "task" && at.task && at.house
            ? [
                {
                  value: `task:${scope.id}`,
                  house: at.house,
                  name: at.task.title,
                  sub: t("This task only", "هذه المهمة فقط"),
                },
              ]
            : []),
        ]}
      />
      {leaving && (
        <div className="confirm" role="alert">
          <p>{t(`You have unsaved changes to ${here}.`, `لديك تغييرات غير محفوظة في ${here}.`)}</p>
          <div className="row">
            <Button kind="solid" onClick={() => setLeaving(null)}>
              {t("Keep editing", "متابعة التعديل")}
            </Button>
            <Button
              kind="danger"
              onClick={() => {
                setDraft({});
                onScope(leaving);
                setLeaving(null);
              }}
            >
              {t("Discard changes", "تجاهل التغييرات")}
            </Button>
          </div>
        </div>
      )}
      <Unlinked at={at} isAdmin={isAdmin} />
      <div className="settings" inert={loading} aria-busy={loading}>
        <nav className="settings-nav" aria-label={t("Sections", "الأقسام")}>
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              aria-label={t("Find a setting", "ابحث عن إعداد")}
              placeholder={t("Find a setting", "ابحث عن إعداد")}
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          </label>
          {groups.map((one) => {
            const Icon = GROUP_ICONS[one.icon] ?? SlidersHorizontal;
            const own =
              level === "company"
                ? 0
                : items.filter((item) => item.group === one.id && isOwn(item, at, draft)).length;
            return (
              <button
                key={one.id}
                type="button"
                aria-current={!searching && one.id === active.id ? "true" : undefined}
                onClick={() => {
                  onGroup(one.id);
                  setFind("");
                }}
              >
                <Icon size={18} />
                <span>{l(one.name)}</span>
                {own > 0 && (
                  <span className="num" title={t("Different here", "مختلف هنا")}>
                    {own}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <section className="settings-body">
          {closed && <OwnTerms />}
          {searching ? (
            matches.length ? (
              groups.map((one) => {
                const found = matches.filter((item) => item.group === one.id);
                return (
                  found.length > 0 && (
                    <div key={one.id}>
                      <h2>{l(one.name)}</h2>
                      <fieldset className="settings-rows" disabled={closed}>
                        {found.map(row)}
                      </fieldset>
                    </div>
                  )
                );
              })
            ) : (
              <Empty
                art="keys"
                title={t("No setting matches", "لا يوجد إعداد مطابق")}
                action={
                  <Button onClick={() => setFind("")}>{t("Clear the search", "امسح البحث")}</Button>
                }
              >
                {t(
                  `Nothing here is called “${find}”. Try a shorter word.`,
                  `لا يوجد إعداد باسم «${find}». جرّب كلمة أقصر.`,
                )}
              </Empty>
            )
          ) : (
            <div key={active.id} className="settings-group">
              <header>
                <span className="group-icon">
                  <ActiveIcon size={26} />
                </span>
                <h2>{l(active.name)}</h2>
                <p>{l(active.about)}</p>
              </header>
              {active.id === "form" && (
                <div className="setting">
                  <div className="setting-text">
                    <strong>{t("Title", "العنوان")}</strong>
                  </div>
                  <div className="setting-control">
                    <span className="ah-fixed">
                      <Lock size={14} />
                      {t("Always required", "إلزامي دائمًا")}
                    </span>
                  </div>
                </div>
              )}
              <fieldset className="settings-rows" disabled={closed}>
                {items
                  .filter((item) => item.group === active.id && visible(item, catalogue, at, draft))
                  .map(row)}
              </fieldset>
            </div>
          )}
        </section>
      </div>
      {dirty && (
        <div className="award-bar save-bar">
          <div>
            <strong>
              {t(
                `${count(changes.length, ["change", "changes"], ["", "", "", ""])} to ${here}`,
                `${count(changes.length, ["", ""], ["تغيير واحد", "تغييران", "تغييرات", "تغييرًا"])} في ${here}`,
              )}
            </strong>
            <ul>
              {changes.slice(0, 3).map((key) => {
                const item = catalogue.settings.find((one) => one.key === key)!;
                return (
                  <li key={key}>
                    {l(item.label)}: {show(item, current(item, at, draft))}
                  </li>
                );
              })}
              {changes.length > 3 && (
                <li>{t(`and ${changes.length - 3} more`, `و${changes.length - 3} أخرى`)}</li>
              )}
            </ul>
            {held && (
              <WhyTerms
                value={why}
                error={asked ? checkTermsReason(why) : undefined}
                onChange={setWhy}
              />
            )}
            {(problem || failure) && (
              <p className="field-error" role="alert">
                {problem ? problem.text : failure!.text}
              </p>
            )}
          </div>
          <Button kind="solid" onClick={() => void save()} aria-busy={saving}>
            {saving ? t("Saving", "جارٍ الحفظ") : t("Save changes", "احفظ التغييرات")}
          </Button>
          <Button kind="quiet" onClick={() => setDraft({})}>
            {t("Discard", "تجاهل")}
          </Button>
        </div>
      )}
      {history.length > 0 && (
        <section className="raised">
          <h2 className="mid">{t("Recent changes", "آخر التغييرات")}</h2>
          <History rows={history} catalogue={catalogue} show={show} />
        </section>
      )}
    </>
  );
}

function History({
  rows,
  catalogue,
  show,
}: {
  rows: SettingChange[];
  catalogue: Catalogue;
  show: (item: Setting, value: SettingValue | undefined) => string;
}) {
  const { t, l, dateTime } = useText();
  return (
    <div
      className="table-wrap"
      tabIndex={0}
      role="region"
      aria-label={t("Recent changes", "آخر التغييرات")}
    >
      <table className="ah-table">
        <thead>
          <tr>
            <th>{t("Setting", "الإعداد")}</th>
            <th>{t("Where", "المكان")}</th>
            <th>{t("Before", "قبل")}</th>
            <th>{t("After", "بعد")}</th>
            <th>{t("Changed by", "بواسطة")}</th>
            <th>{t("When", "الوقت")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((one) => {
            const item = catalogue.settings.find((setting) => setting.key === one.key);
            const text = (side: SettingChange["before"]) =>
              !("value" in side)
                ? t("Inherited", "موروثة")
                : item
                  ? show(item, side.value)
                  : JSON.stringify(side.value);
            return (
              <tr key={one.id}>
                <th scope="row">{item ? l(item.label) : one.key}</th>
                <td>
                  <span dir="auto">
                    {one.level === "company" || !one.owner_name
                      ? t("Company", "الشركة")
                      : l(one.owner_name)}
                  </span>
                </td>
                <td>{text(one.before)}</td>
                <td>{text(one.after)}</td>
                <td>
                  <span dir="auto">{one.changed_by}</span>
                </td>
                <td>{dateTime(one.created_at)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
