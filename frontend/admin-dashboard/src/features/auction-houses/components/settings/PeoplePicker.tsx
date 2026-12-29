import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Check, Plus, Search, X } from "../../kit/icons";
import { useText } from "../../kit/i18n";
import { Crest, Face } from "../../kit/kit";
import { findPeople, leadersOf } from "../../model/managers";
import type { Colleague, Directory, Manager, Person, Team } from "../../model/types";

export const TeamMark = ({ team }: { team: Team }) => (
  <span className="team-mark">
    <Crest house={{ everyone: false, teams: [team] }} size={16} rim="transparent" />
    <bdi>{team.name}</bdi>
  </span>
);
export const PersonText = ({
  who,
  children,
}: {
  who: { name: string; job_title?: string | null };
  children?: ReactNode;
}) => (
  <span className="person-text">
    <strong dir="auto">{who.name}</strong>
    {who.job_title && <small dir="auto">{who.job_title}</small>}
    {children}
  </span>
);

const LIMIT = 8;
/** One search over all employees. The list opens under the field; arrows move, Enter chooses, Escape clears. */
export function EmployeeSearch({
  label,
  directory,
  taken,
  onPick,
  inputRef,
  invalid,
}: {
  label: string;
  directory: Directory;
  /** Why somebody cannot be chosen, or nothing. */ taken: (id: string) => string | undefined;
  onPick: (person: Colleague) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  invalid?: boolean;
}) {
  const { t, count } = useText();
  const id = useId();
  const [words, setWords] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const found = findPeople(directory.employees, directory.teams, words);
  const list = found.slice(0, LIMIT);
  const showing = open && words.trim() !== "";
  const free = list.map((one, i) => (taken(one.id) ? -1 : i)).filter((i) => i >= 0);
  const active = free.includes(at) ? at : (free[0] ?? -1);
  const pick = (person: Colleague) => {
    onPick(person);
    setWords("");
    setAt(0);
  };
  const keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (showing && active >= 0) pick(list[active]!);
    } else if (event.key === "Escape" && words) {
      event.preventDefault();
      setWords("");
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && free.length) {
      event.preventDefault();
      setOpen(true);
      const spot = free.indexOf(active) + (event.key === "ArrowDown" ? 1 : -1);
      setAt(free[(spot + free.length) % free.length]!);
    }
  };
  useEffect(() => {
    if (showing && active >= 0)
      document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, showing, id]);
  // The list may open under the edge of the window.
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showing) results.current?.scrollIntoView({ block: "nearest" });
  }, [showing, found.length]);
  return (
    <div
      className="people-find"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="search">
        <Search size={16} />
        <input
          ref={inputRef}
          id={id}
          type="search"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={showing}
          aria-controls={`${id}-list`}
          aria-describedby={`${id}-hint`}
          aria-invalid={invalid || undefined}
          aria-activedescendant={showing && active >= 0 ? `${id}-${active}` : undefined}
          value={words}
          onFocus={() => setOpen(true)}
          onKeyDown={keys}
          onChange={(event) => {
            setWords(event.target.value);
            setAt(0);
            setOpen(true);
          }}
        />
      </div>
      <p id={`${id}-hint`} className="hint">
        {t("Search by name, job title or team.", "ابحث بالاسم أو المسمى الوظيفي أو الفريق.")}
      </p>
      <p className="sr" role="status">
        {showing &&
          (found.length
            ? count(
                found.length,
                ["person found", "people found"],
                ["وُجد شخص واحد", "وُجد شخصان", "أشخاص", "شخصًا"],
              )
            : t("Nobody found", "لا توجد نتائج"))}
      </p>
      {showing && (
        <div
          ref={results}
          className="people-results"
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul id={`${id}-list`} role="listbox" aria-label={label}>
            {list.map((one, i) => {
              const why = taken(one.id);
              const team = directory.teams.find((it) => it.id === one.team_id);
              return (
                <li
                  key={one.id}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={why ? true : undefined}
                  onMouseMove={() => {
                    if (!why) setAt(i);
                  }}
                  onClick={() => {
                    if (!why) pick(one);
                  }}
                >
                  <Face who={one} size={36} />
                  <PersonText who={one} />
                  {why ? (
                    <span className="person-why">{why}</span>
                  ) : (
                    team && <TeamMark team={team} />
                  )}
                </li>
              );
            })}
          </ul>
          {!found.length && (
            <div className="people-none">
              <strong>{t("Nobody found", "لا توجد نتائج")}</strong>
              <p>
                {t(
                  `No employee matches “${words.trim()}”. Check the spelling, or search by job title or team.`,
                  `لا يوجد موظف يطابق «${words.trim()}». راجع الكتابة أو ابحث بالمسمى الوظيفي أو الفريق.`,
                )}
              </p>
            </div>
          )}
          {found.length > LIMIT && (
            <p className="people-more">
              {t(
                `Showing ${LIMIT} of ${found.length}. Type more letters to narrow the list.`,
                `يظهر ${LIMIT} من ${found.length}. اكتب حروفًا أكثر لتضييق القائمة.`,
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export type Managers = {
  /** Employees. */ employees: string[];
  /** Accounts linked to nobody, from before. */ unlinked: string[];
};
/** The leaders of the chosen teams first, as a suggestion, then a search over everyone. */
export function ManagersField({
  directory,
  teams,
  everyone,
  present,
  value,
  onChange,
  invalid,
  inputRef,
}: {
  directory: Directory;
  teams: Team[];
  everyone: boolean;
  /** Who manages the house now. */ present: Manager[];
  value: Managers;
  onChange: (value: Managers) => void;
  invalid: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useText();
  const [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const { leaders, without } = leadersOf(directory, teams);
  const names = without.map((team) => team.name).join(t(", ", "، "));
  // Somebody who has left since is still shown, so they can be removed.
  const chosen: {
    id: string;
    who: Pick<Person, "name" | "arms" | "avatar_url"> & { job_title?: string | null };
    linked: boolean;
    portal: boolean;
  }[] = [
    ...value.employees.flatMap((id) => {
      const now = directory.employees.find((one) => one.id === id),
        before = present.find((one) => one.employee_id === id);
      const who = now ?? before;
      return who ? [{ id, who, linked: true, portal: !(now ?? before)!.has_account }] : [];
    }),
    ...value.unlinked.flatMap((id) => {
      const who = present.find((one) => one.id === id);
      return who ? [{ id, who, linked: false, portal: false }] : [];
    }),
  ];
  const add = (who: Person) => {
    onChange({ ...value, employees: [...value.employees, who.id] });
    setSaid(t(`${who.name} added as a manager`, `أُضيف ${who.name} مديرًا`));
  };
  const remove = (id: string, name: string) => {
    onChange({
      employees: value.employees.filter((one) => one !== id),
      unlinked: value.unlinked.filter((one) => one !== id),
    });
    setSaid(t(`${name} removed`, `أُزيل ${name}`));
  };
  /** The button that was pressed is gone, so focus goes to the next person, or to the search. */
  const removeHere = (id: string, name: string, i: number) => {
    remove(id, name);
    setTimeout(() => {
      const left = list.current?.querySelectorAll<HTMLElement>(".manager-x");
      (left?.[Math.min(i, left.length - 1)] ?? inputRef.current)?.focus();
    });
  };
  return (
    <fieldset className="managers-field">
      <legend>{t("Managers", "المديرون")}</legend>
      {chosen.length > 0 ? (
        <ul ref={list} className="managers">
          {chosen.map(({ id, who, linked, portal }, i) => (
            <li key={id} className="manager">
              <Face who={who} size={42} />
              <PersonText who={who}>
                {portal && (
                  <small className="manager-note">
                    {t(
                      "Opens Manage houses from their employee portal",
                      "يفتح إدارة الدور من بوابة الموظف",
                    )}
                  </small>
                )}
                {!linked && (
                  <small className="manager-note">
                    {t(
                      "Dashboard account not linked to an employee",
                      "حساب لوحة تحكم غير مرتبط بموظف",
                    )}
                  </small>
                )}
              </PersonText>
              <button
                type="button"
                className="manager-x"
                aria-label={t(`Remove ${who.name}`, `أزل ${who.name}`)}
                onClick={() => removeHere(id, who.name, i)}
              >
                <X size={18} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={invalid ? "field-error" : "hint"} role={invalid ? "alert" : undefined}>
          {invalid
            ? t("Choose at least one manager.", "اختر مديرًا واحدًا على الأقل.")
            : t(
                "A house needs at least one manager. It can have several.",
                "تحتاج الدار إلى مدير واحد على الأقل، ويمكن أن يكون لها عدة مديرين.",
              )}
        </p>
      )}
      <p className="sr" role="status">
        {said}
      </p>
      <section className="leaders">
        <h3>
          {everyone
            ? t("Team leaders of all teams", "قادة كل الفرق")
            : t("Team leaders of the chosen teams", "قادة الفرق المختارة")}
        </h3>
        {leaders.length > 0 && (
          <ul className="leader-list">
            {leaders.map(({ person, teams: leads }) => {
              const on = value.employees.includes(person.id);
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    className="leader"
                    aria-pressed={on}
                    onClick={() => (on ? remove(person.id, person.name) : add(person))}
                  >
                    <Face who={person} size={42} />
                    <PersonText who={person} />
                    <span className="leader-add" aria-hidden="true">
                      {on ? <Check size={16} /> : <Plus size={16} />}
                    </span>
                    <span className="leader-teams">
                      <b>{t("Team leader", "قائد الفريق")}</b>
                      {leads.map((team) => (
                        <TeamMark key={team.id} team={team} />
                      ))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!teams.length ? (
          <p className="leaders-none">
            {t(
              "Choose the teams above and their leaders appear here.",
              "اختر الفرق في الأعلى ليظهر قادتها هنا.",
            )}
          </p>
        ) : (
          without.length > 0 && (
            <p className={leaders.length ? "hint" : "leaders-none"}>
              {t(
                `No team leader is set for ${names}.${leaders.length ? "" : " Find a manager with the search below."}`,
                `لا يوجد قائد محدد لـ: ${names}.${leaders.length ? "" : " ابحث عن مدير في الحقل أدناه."}`,
              )}
            </p>
          )
        )}
      </section>
      <EmployeeSearch
        label={t("Find another employee", "ابحث عن موظف آخر")}
        directory={directory}
        inputRef={inputRef}
        onPick={add}
        invalid={invalid && !chosen.length}
        taken={(id) => (value.employees.includes(id) ? t("Chosen", "تم اختياره") : undefined)}
      />
    </fieldset>
  );
}
