import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Link2, Plus, Search, Unlink, UserCog, X } from "lucide-react";
import { TEAMS, house, type TeamId } from "./data";
import { Bar } from "./hero";
import { useText } from "./i18n";
import { Badge, Button, Crest, Empty, Face } from "./kit";
import { SettingsTabs } from "./settings";
import { EMPLOYEES, employee, leadersOf, type Account, type Employee } from "./staff";
import { useStore } from "./store";

/** Search forgives the letters people type differently: hamza, ta marbuta, final ya. */
const plain = (text: string) => text.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\u064b-\u0652]/g, "").trim();
const matches = (one: Employee, words: string) => {
  const team = TEAMS[one.team].name;
  const text = plain([one.name.en, one.name.ar, one.job.en, one.job.ar, team.en, team.ar, one.email].join(" "));
  return plain(words).split(/\s+/).every((word) => text.includes(word));
};
const LIMIT = 8;

/** One search over all employees. The list opens under the field; arrows move, Enter chooses, Escape clears. */
export function EmployeeSearch({ label, taken, onPick, inputRef }: {
  label: string; /** Why somebody cannot be chosen, or nothing. */ taken: (id: string) => string | undefined; onPick: (id: string) => void; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const { t, l, count } = useText();
  const id = useId();
  const [words, setWords] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const found = words.trim() ? EMPLOYEES.filter((one) => matches(one, words)) : [];
  const list = found.slice(0, LIMIT);
  const showing = open && words.trim() !== "";
  const free = list.map((one, i) => (taken(one.id) ? -1 : i)).filter((i) => i >= 0);
  const active = free.includes(at) ? at : free[0] ?? -1;
  const pick = (who: string) => { onPick(who); setWords(""); setAt(0); };
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Enter") { event.preventDefault(); if (showing && active >= 0) pick(list[active]!.id); }
    else if (event.key === "Escape" && words) { event.preventDefault(); setWords(""); }
    else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && free.length) {
      event.preventDefault();
      setOpen(true);
      const spot = free.indexOf(active) + (event.key === "ArrowDown" ? 1 : -1);
      setAt(free[(spot + free.length) % free.length]!);
    }
  };
  useEffect(() => { if (showing && active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, showing, id]);
  /* The list may open under the edge of the window. */
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => { if (showing) results.current?.scrollIntoView({ block: "nearest" }); }, [showing, found.length]);
  return (
    <div className="people-find" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <label htmlFor={id}>{label}</label>
      <div className="search"><Search size={16} aria-hidden="true" />
        <input ref={inputRef} id={id} type="search" role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={showing} aria-controls={`${id}-list`} aria-describedby={`${id}-hint`}
          aria-activedescendant={showing && active >= 0 ? `${id}-${active}` : undefined} value={words} onFocus={() => setOpen(true)} onKeyDown={keys}
          onChange={(event) => { setWords(event.target.value); setAt(0); setOpen(true); }} /></div>
      <p id={`${id}-hint`} className="hint">{t("Search by name, job title or team.", "ابحث بالاسم أو المسمى الوظيفي أو الفريق.")}</p>
      <p className="sr" role="status">{showing && (found.length ? count(found.length, ["person found", "people found"], ["وُجد شخص واحد", "وُجد شخصان", "أشخاص", "شخصًا"]) : t("Nobody found", "لا توجد نتائج"))}</p>
      {showing && <div ref={results} className="people-results" onMouseDown={(event) => event.preventDefault()}>
        <ul id={`${id}-list`} role="listbox" aria-label={label}>{list.map((one, i) => { const why = taken(one.id); return (
          <li key={one.id} id={`${id}-${i}`} role="option" aria-selected={i === active} aria-disabled={why ? true : undefined} onMouseMove={() => { if (!why) setAt(i); }} onClick={() => { if (!why) pick(one.id); }}>
            <Face id={one.id} size={36} /><span className="person-text"><strong>{l(one.name)}</strong><small>{l(one.job)}</small></span>
            {why ? <span className="person-why">{why}</span> : <TeamMark team={one.team} />}</li>); })}</ul>
        {!found.length && <div className="people-none"><strong>{t("Nobody found", "لا توجد نتائج")}</strong><p>{t(`No employee matches \u201c${words.trim()}\u201d. Check the spelling, or search by job title or team.`, `لا يوجد موظف يطابق \u00ab${words.trim()}\u00bb. راجع الكتابة أو ابحث بالمسمى الوظيفي أو الفريق.`)}</p></div>}
        {found.length > LIMIT && <p className="people-more">{t(`Showing ${LIMIT} of ${found.length}. Type more letters to narrow the list.`, `يظهر ${LIMIT} من ${found.length}. اكتب حروفًا أكثر لتضييق القائمة.`)}</p>}
      </div>}
    </div>
  );
}
const TeamMark = ({ team, children }: { team: TeamId; children?: ReactNode }) => {
  const { l } = useText();
  return <span className="team-mark"><Crest teams={[team]} size={16} rim="transparent" />{children}{l(TEAMS[team].name)}</span>;
};

/* ---------- managers of a house ---------- */
export function ManagersField({ teams, everyone, value, onChange, invalid, inputRef }: {
  teams: TeamId[]; everyone: boolean; value: string[]; onChange: (value: string[]) => void; invalid: boolean; inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { t, l } = useText();
  const { accounts } = useStore();
  const [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const leaders = leadersOf(teams);
  const without = teams.filter((team) => !leaders.some((one) => one.leads.includes(team)));
  const names = (ids: TeamId[]) => ids.map((team) => l(TEAMS[team].name)).join(t(", ", "، "));
  const add = (id: string) => { onChange([...value, id]); setSaid(t(`${employee(id).name.en} added as a manager`, `أُضيف ${employee(id).name.ar} مديرًا`)); };
  const remove = (id: string) => { onChange(value.filter((one) => one !== id)); setSaid(t(`${employee(id).name.en} removed`, `أُزيل ${employee(id).name.ar}`)); };
  /** The button that was pressed is gone, so focus goes to the next person, or to the search. */
  const removeHere = (id: string, i: number) => { remove(id); setTimeout(() => { const left = list.current?.querySelectorAll<HTMLElement>(".manager-x"); (left?.[Math.min(i, left.length - 1)] ?? inputRef.current)?.focus(); }); };
  return (
    <fieldset className="managers-field"><legend>{t("Managers", "المديرون")}</legend>
      {value.length > 0
        ? <ul ref={list} className="managers">{value.map((id, i) => { const who = employee(id); return (
          <li key={id} className="manager"><Face id={id} size={42} />
            <span className="person-text"><strong>{l(who.name)}</strong><small>{l(who.job)}</small>{!accounts.some((one) => one.employee === id) && <small className="manager-note">{t("Opens Manage houses from their employee portal", "يفتح إدارة الدور من بوابة الموظف")}</small>}</span>
            <button type="button" className="manager-x" aria-label={t(`Remove ${who.name.en}`, `أزل ${who.name.ar}`)} onClick={() => removeHere(id, i)}><X size={18} /></button></li>); })}</ul>
        : <p className={invalid ? "field-error" : "hint"} role={invalid ? "alert" : undefined}>{invalid ? t("Choose at least one manager.", "اختر مديرًا واحدًا على الأقل.") : t("A house needs at least one manager. It can have several.", "تحتاج الدار إلى مدير واحد على الأقل، ويمكن أن يكون لها عدة مديرين.")}</p>}
      <p className="sr" role="status">{said}</p>
      <section className="leaders"><h3>{everyone ? t("Team leaders of all teams", "قادة كل الفرق") : t("Team leaders of the chosen teams", "قادة الفرق المختارة")}</h3>
        {leaders.length > 0 && <ul className="leader-list">{leaders.map(({ id, leads }) => { const on = value.includes(id); const who = employee(id); return (
          <li key={id}><button type="button" className="leader" aria-pressed={on} onClick={() => (on ? remove(id) : add(id))}>
            <Face id={id} size={42} /><span className="person-text"><strong>{l(who.name)}</strong><small>{l(who.job)}</small></span>
            <span className="leader-add" aria-hidden="true">{on ? <Check size={16} /> : <Plus size={16} />}</span>
            <span className="leader-teams"><b>{t("Team leader", "قائد الفريق")}</b>{leads.map((team) => <TeamMark key={team} team={team} />)}</span></button></li>); })}</ul>}
        {!teams.length ? <p className="leaders-none">{t("Choose the teams above and their leaders appear here.", "اختر الفرق في الأعلى ليظهر قادتها هنا.")}</p>
          : without.length > 0 && <p className={leaders.length ? "hint" : "leaders-none"}>{t(`No team leader is set for ${names(without)}.${leaders.length ? "" : " Find a manager with the search below."}`, `لا يوجد قائد محدد لـ: ${names(without)}.${leaders.length ? "" : " ابحث عن مدير في الحقل أدناه."}`)}</p>}
      </section>
      <EmployeeSearch label={t("Find another employee", "ابحث عن موظف آخر")} inputRef={inputRef} onPick={add} taken={(id) => (value.includes(id) ? t("Chosen", "تم اختياره") : undefined)} />
    </fieldset>
  );
}

/* ---------- dashboard accounts and the employees they belong to ---------- */
const initials = (name: string) => name.split(" ").map((part) => part[0]).slice(0, 2).join("\u200c");

export function Accounts() {
  const { t, l, count } = useText();
  const { accounts, setAccounts, notify } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const heads = { open: useRef<HTMLHeadingElement>(null), linked: useRef<HTMLHeadingElement>(null) };
  const open = accounts.filter((one) => !one.employee);
  const linked = accounts.filter((one) => one.employee);
  const houses = (one: Account) => (one.role === "admin" ? t("every house", "كل الدور") : one.houses.map((id) => l(house(id).name)).join(t(", ", "، ")));
  /** The row moves to the other list, so focus goes to that list's heading. */
  const link = (one: Account, who: string | undefined) => {
    const { employee: before, ...rest } = one;
    setAccounts((all) => all.map((it) => (it.id !== one.id ? it : who ? { ...rest, employee: who } : rest)));
    setBusy(null);
    const teams = [employee(who ?? before!).team];
    if (who) notify(t("Linked", "تم الربط"), t(`${one.name.en}'s account now belongs to ${employee(who).name.en}.`, `أصبح حساب ${one.name.ar} تابعًا للموظف ${employee(who).name.ar}.`), teams);
    else notify(t("Unlinked", "أُلغي الربط"), t(`${one.name.en}'s account is now in the first list.`, `انتقل حساب ${one.name.ar} إلى القائمة الأولى.`), teams);
    setTimeout(() => heads[who ? "linked" : "open"].current?.focus());
  };
  const row = (one: Account) => {
    const who = one.employee ? employee(one.employee) : null;
    const working = busy === one.id;
    return (
      <li key={one.id} className={`account${working ? " is-open" : ""}`}>
        {who ? <Face id={who.id} size={42} /> : <span className="face account-face" aria-hidden="true">{initials(l(one.name))}</span>}
        <div className="account-text">
          <h3>{l(one.name)}</h3><bdi className="account-mail">{one.email}</bdi>
          <div className="account-facts"><Badge>{one.role === "admin" ? t("Company admin", "مسؤول الشركة") : t("House manager", "مدير دار")}</Badge>
            {one.role === "admin" ? <span><Crest teams={[]} size={18} rim="transparent" />{t("Every house", "كل الدور")}</span>
              : one.houses.length ? one.houses.map((id) => <span key={id}><Crest teams={house(id).teams} size={18} rim="transparent" />{l(house(id).name)}</span>) : <span>{t("No house yet", "بلا دار حتى الآن")}</span>}</div>
          {who && <p className="account-owner"><Link2 size={15} aria-hidden="true" />{t(`Linked to ${who.name.en}, ${who.job.en}`, `مرتبط بـ ${who.name.ar}، ${who.job.ar}`)}</p>}
        </div>
        {!working && <Button className="account-do" kind={who ? "quiet" : "plain"} icon={who ? <Unlink size={16} /> : <Link2 size={16} />} aria-label={who ? t(`Unlink ${one.name.en}`, `إلغاء ربط ${one.name.ar}`) : t(`Link ${one.name.en} to an employee`, `اربط ${one.name.ar} بموظف`)} onClick={() => setBusy(one.id)}>{who ? t("Unlink", "إلغاء الربط") : t("Link to an employee", "اربط بموظف")}</Button>}
        {working && (who
          ? <InPlace onCancel={() => setBusy(null)} label={t(`Unlink ${one.name.en}`, `إلغاء ربط ${one.name.ar}`)}>
            <p><strong>{t(`Unlink this account from ${who.name.en}?`, `هل تريد إلغاء ربط هذا الحساب بـ ${who.name.ar}؟`)}</strong></p>
            <p>{houses(one) ? t(`Until it is linked again, ${who.name.en} cannot bid or take on work in houses the account can manage: ${houses(one)}.`, `إلى أن يُربط من جديد، لن يتمكن ${who.name.ar} من تقديم العروض أو استلام العمل في الدور التي يديرها الحساب: ${houses(one)}.`) : t(`Until it is linked again, ${who.name.en} cannot bid or take on work in houses the account can manage. It manages none today.`, `إلى أن يُربط من جديد، لن يتمكن ${who.name.ar} من تقديم العروض أو استلام العمل في الدور التي يديرها الحساب. ولا يدير أي دار اليوم.`)}</p>
            <div className="row"><Button kind="danger" onClick={() => link(one, undefined)}>{t("Unlink the account", "ألغِ ربط الحساب")}</Button><Button kind="quiet" onClick={() => setBusy(null)}>{t("Keep it linked", "أبقِه مرتبطًا")}</Button></div></InPlace>
          : <LinkForm one={one} onCancel={() => setBusy(null)} onLink={(id) => link(one, id)} />)}
      </li>
    );
  };
  const size = (n: number) => count(n, ["account", "accounts"], ["حساب واحد", "حسابان", "حسابات", "حسابًا"]);
  return (
    <div className="page"><Bar icon={<UserCog size={24} />} title={t("Accounts", "الحسابات")}><SettingsTabs /></Bar>
      <section className="raised accounts"><header><h2 ref={heads.open} tabIndex={-1}>{t("Not linked to an employee", "غير مرتبطة بموظف")}</h2>
        <p>{open.length ? t("Khaliduo cannot tell whose accounts these are. Link each one to the person who uses it.", "لا يعرف Khaliduo أصحاب هذه الحسابات. اربط كل حساب بالشخص الذي يستخدمه.") : null}</p></header>
        {open.length ? <ul>{open.map(row)}</ul> : <Empty art="keys" title={t("Every account is linked", "كل الحسابات مرتبطة")}>{t("A new dashboard account that matches no employee will appear here.", "سيظهر هنا أي حساب جديد لا يطابق موظفًا.")}</Empty>}</section>
      <section className="raised accounts"><header><h2 ref={heads.linked} tabIndex={-1}>{t("Linked accounts", "الحسابات المرتبطة")}</h2><p>{size(linked.length)}</p></header>
        {linked.length > 0 && <ul>{linked.map(row)}</ul>}</section>
    </div>
  );
}

/** Opens inside the row, takes the focus, and gives it back to the row's button on Escape or cancel. */
function InPlace({ label, onCancel, children }: { label: string; onCancel: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current?.closest("li");
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "nearest" });
    return () => { setTimeout(() => { if (document.activeElement === document.body) row?.querySelector<HTMLElement>(".account-do")?.focus(); }); };
  }, []);
  return <div ref={ref} className="account-panel" role="group" aria-label={label} tabIndex={-1} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) onCancel(); }}>{children}</div>;
}

function LinkForm({ one, onCancel, onLink }: { one: Account; onCancel: () => void; onLink: (id: string) => void }) {
  const { t, l } = useText();
  const { accounts } = useStore();
  const taken = (id: string) => (accounts.some((it) => it.employee === id) ? t("Has an account", "لديه حساب") : undefined);
  const same = EMPLOYEES.find((it) => it.email === one.email && !taken(it.id));
  const [chosen, setChosen] = useState<string | null>(same?.id ?? null);
  const options = [...new Set([same?.id, chosen].filter((id): id is string => Boolean(id)))];
  return (
    <InPlace onCancel={onCancel} label={t(`Link ${one.name.en} to an employee`, `اربط ${one.name.ar} بموظف`)}>
      {options.length > 0 ? <ul className="link-options">{options.map((id) => { const who = employee(id); return (
        <li key={id}><button type="button" className="leader" aria-pressed={chosen === id} onClick={() => setChosen(id)}><Face id={id} size={42} />
          <span className="person-text"><strong>{l(who.name)}</strong><small>{l(who.job)}</small></span><span className="leader-add" aria-hidden="true">{chosen === id && <Check size={16} />}</span>
          <span className="leader-teams">{id === same?.id && <b>{t("Same email", "البريد نفسه")}</b>}<TeamMark team={who.team} /></span></button></li>); })}</ul>
        : <p className="hint">{t("No employee has this email address. Search for the person who uses the account.", "لا يوجد موظف بهذا البريد. ابحث عن الشخص الذي يستخدم الحساب.")}</p>}
      <EmployeeSearch label={same ? t("Find another employee", "ابحث عن موظف آخر") : t("Find an employee", "ابحث عن موظف")} taken={taken} onPick={setChosen} />
      <div className="row">{chosen && <Button kind="solid" onClick={() => onLink(chosen)}>{t(`Link to ${employee(chosen).name.en}`, `اربط بـ ${employee(chosen).name.ar}`)}</Button>}<Button kind="quiet" onClick={onCancel}>{t("Cancel", "إلغاء")}</Button></div>
    </InPlace>
  );
}
