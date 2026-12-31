import { useRef, useState } from "react";
import { CrestWall } from "../../kit/hero";
import { Plus } from "../../kit/icons";
import { useText } from "../../kit/i18n";
import { Button, Crest, NameInputs, Switch } from "../../kit/kit";
import type { Directory, HouseCard, Name } from "../../model/types";
import { splitManagers } from "../../model/managers";
import { ManagersField } from "./PeoplePicker";

export type HouseInput = {
  name: Name;
  everyone: boolean;
  team_ids: string[];
  /** Employees. */ manager_ids: string[];
  /** Accounts linked to nobody that stay. */ unlinked_manager_ids: string[];
};

export function HousesView({
  houses,
  directory,
  picked,
  onPick,
  onSave,
  onArchive,
  onRules,
  saving,
  failure,
}: {
  houses: HouseCard[];
  directory: Directory;
  picked: string;
  onPick: (id: string) => void;
  onSave: (input: HouseInput, house: HouseCard | null) => void;
  onArchive: (house: HouseCard, archived: boolean) => void;
  onRules: (house: HouseCard) => void;
  saving: boolean;
  failure: string | null;
}) {
  const { t, l } = useText();
  const house = houses.find((one) => one.id === picked) ?? null;
  return (
    <>
      <CrestWall
        label={t("Houses", "الدور")}
        value={house ? house.id : "new"}
        onChange={onPick}
        items={[
          ...houses.map((one) => ({
            value: one.id,
            house: one,
            name: l(one.name),
            ...(one.status === "archived" ? { sub: t("Archived", "مؤرشفة") } : {}),
          })),
          {
            value: "new",
            house: { everyone: false, teams: [] },
            name: t("New house", "دار جديدة"),
            icon: (
              <span className="new-crest">
                <Plus size={22} />
              </span>
            ),
          },
        ]}
      />
      <div className="narrow">
        <HouseForm
          key={house?.id ?? "new"}
          house={house}
          directory={directory}
          saving={saving}
          failure={failure}
          onSave={(input) => onSave(input, house)}
          onArchive={onArchive}
          onRules={onRules}
        />
      </div>
    </>
  );
}

function HouseForm({
  house,
  directory,
  onSave,
  onArchive,
  onRules,
  saving,
  failure,
}: {
  house: HouseCard | null;
  directory: Directory;
  onSave: (input: HouseInput) => void;
  onArchive: (house: HouseCard, archived: boolean) => void;
  onRules: (house: HouseCard) => void;
  saving: boolean;
  failure: string | null;
}) {
  const { t, l, count } = useText();
  const [name, setName] = useState<Name>(house?.name ?? { en: "", ar: "" });
  const [everyone, setEveryone] = useState(house?.everyone ?? false);
  const [teamIds, setTeamIds] = useState(house?.teams.map((one) => one.id) ?? []);
  const [managers, setManagers] = useState(() => splitManagers(house?.managers ?? []));
  const search = useRef<HTMLInputElement>(null);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const teams = directory.teams.filter((one) => teamIds.includes(one.id));
  const errors = {
    name: tried && !name.en.trim() && !name.ar.trim(),
    teams: tried && !everyone && !teams.length,
    managers: tried && !managers.employees.length && !managers.unlinked.length,
  };
  const submit = () => {
    setTried(true);
    if ((!name.en.trim() && !name.ar.trim()) || (!everyone && !teams.length)) return;
    if (!managers.employees.length && !managers.unlinked.length) return search.current?.focus();
    onSave({
      name,
      everyone,
      team_ids: everyone ? [] : teams.map((one) => one.id),
      manager_ids: managers.employees,
      unlinked_manager_ids: managers.unlinked,
    });
  };
  return (
    <form
      className="pane house-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="arms-now">
        <Crest house={{ everyone, teams }} size={104} rim="transparent" />
        <div className="grow">
          <h2 dir="auto">{l(name) || t("New house", "دار جديدة")}</h2>
          <NameInputs
            label={t("House name", "اسم الدار")}
            value={name}
            onChange={setName}
            invalid={errors.name}
          />
          <p
            className={errors.name ? "field-error" : "hint"}
            role={errors.name ? "alert" : undefined}
          >
            {errors.name
              ? t("Name the house in English or Arabic.", "اكتب اسم الدار بالإنجليزية أو العربية.")
              : t(
                  "One language is enough. It then shows in both.",
                  "تكفي لغة واحدة، وعندها يظهر الاسم في اللغتين.",
                )}
          </p>
        </div>
      </div>
      <fieldset>
        <legend>{t("Teams", "الفرق")}</legend>
        <Switch
          on={everyone}
          onChange={setEveryone}
          label={t("Open to every team, including new ones", "مفتوحة لكل الفرق، بما فيها الجديدة")}
        />
        {!everyone && (
          <div className="ticks">
            {directory.teams.map((one) => (
              <label key={one.id} className="check">
                <input
                  type="checkbox"
                  checked={teamIds.includes(one.id)}
                  onChange={() =>
                    setTeamIds((all) =>
                      all.includes(one.id) ? all.filter((id) => id !== one.id) : [...all, one.id],
                    )
                  }
                />
                <Crest house={{ everyone: false, teams: [one] }} size={20} rim="transparent" />
                <span dir="auto">{one.name}</span>
              </label>
            ))}
          </div>
        )}
        <p
          className={errors.teams ? "field-error" : "hint"}
          role={errors.teams ? "alert" : undefined}
        >
          {errors.teams
            ? t("Choose at least one team.", "اختر فريقًا واحدًا على الأقل.")
            : everyone
              ? t("Everyone in the company can take part.", "يمكن لكل موظفي الشركة المشاركة.")
              : teams.length
                ? count(
                    teams.reduce((n, one) => n + one.member_count, 0),
                    ["membership in the chosen teams", "memberships in the chosen teams"],
                    [
                      "عضوية واحدة في الفرق المختارة",
                      "عضويتان في الفرق المختارة",
                      "عضويات في الفرق المختارة",
                      "عضوية في الفرق المختارة",
                    ],
                  )
                : t("A team may belong to several houses.", "يمكن للفريق أن ينتمي إلى عدة دور.")}
        </p>
      </fieldset>
      <ManagersField
        directory={directory}
        teams={everyone ? directory.teams : teams}
        everyone={everyone}
        present={house?.managers ?? []}
        value={managers}
        onChange={setManagers}
        invalid={errors.managers}
        inputRef={search}
      />
      <footer className="pane-foot">
        {failure && (
          <p className="field-error" role="alert">
            {failure}
          </p>
        )}
        <Button kind="solid" type="submit" aria-busy={saving}>
          {saving
            ? t("Saving", "جارٍ الحفظ")
            : house
              ? t("Save the house", "احفظ الدار")
              : t("Create the house", "أنشئ الدار")}
        </Button>
        {house && (
          <Button onClick={() => onRules(house)}>{t("Open its rules", "افتح قواعدها")}</Button>
        )}
        {house &&
          (house.status === "archived" ? (
            <Button kind="quiet" onClick={() => onArchive(house, false)}>
              {t("Bring back", "أعد تفعيلها")}
            </Button>
          ) : (
            <Button kind="quiet" onClick={() => setAsking(true)}>
              {t("Archive", "أرشفة")}
            </Button>
          ))}
      </footer>
      {asking && house && (
        <div className="confirm" role="alert">
          <p>
            {t(
              `Archive ${l(house.name)}? Nobody can add work to it, and its history stays. You can bring it back.`,
              `هل تريد أرشفة ${l(house.name)}؟ لن يمكن إضافة عمل إليها، ويبقى سجلها محفوظًا. يمكنك إعادتها لاحقًا.`,
            )}
          </p>
          <div className="row">
            <Button
              kind="danger"
              onClick={() => {
                setAsking(false);
                onArchive(house, true);
              }}
            >
              {t("Archive the house", "أرشف الدار")}
            </Button>
            <Button onClick={() => setAsking(false)}>{t("Keep it", "أبقِها")}</Button>
          </div>
        </div>
      )}
    </form>
  );
}
