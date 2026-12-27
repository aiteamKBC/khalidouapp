import { useMemo, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical, Lock, Plus, Search, Trash2 } from "lucide-react";
import { CrestWall, Hero } from "./hero";
import { COLORS, SHAPES, SHAPE_IDS, type Arms } from "./arms";
import { CATALOGUE, FIELD_OPTIONS, GROUPS, MEANINGS, OWN_MOVES, type Column, type Level, type Meaning, type Metric, type Setting, type Value } from "./catalogue";
import { HOUSES, PEOPLE, TEAMS, TEAM_IDS, house, person, type HouseId, type TeamId } from "./data";
import { useText } from "./i18n";
import { Badge, Button, Choice, Crest, Empty, NameInputs, Switch, Who, said, type Name } from "./kit";
import { useStore, type Scope } from "./store";

const same = (a: Value | undefined, b: Value | undefined) => JSON.stringify(a) === JSON.stringify(b);
const levelOf = (scope: Scope): Level => (scope === "company" || scope === "task" ? scope : "house");
const TASK_HOUSE: HouseId = "studio";

export function Settings() {
  const { t, l, lang, count } = useText();
  const { scope, setScope, saved, setSaved, log, setLog, notify, admin, viewer } = useStore();
  const homes = admin ? HOUSES : HOUSES.filter((one) => one.managers.includes(viewer));
  const [group, setGroup] = useState("form");
  const [find, setFind] = useState("");
  /** undefined means "remove the value here and use the level above". */
  const [draft, setDraft] = useState<Record<string, Value | undefined>>({});
  const [leaving, setLeaving] = useState<Scope | null>(null);
  const level = levelOf(scope);
  const parentScope = (from: Scope): Scope | null => (from === "company" ? null : from === "task" ? TASK_HOUSE : "company");
  const inherited = (item: Setting, from: Scope): { value: Value; from: Scope } => {
    let up = parentScope(from);
    while (up) {
      const own = saved[up]?.[item.key];
      if (own !== undefined) return { value: own, from: up };
      up = parentScope(up);
    }
    return { value: item.value, from: "company" };
  };
  const own = (item: Setting) => (item.key in draft ? draft[item.key] : saved[scope]?.[item.key]);
  const current = (item: Setting) => own(item) ?? (own(item) === null ? null : inherited(item, scope).value);
  const items = CATALOGUE.filter((item) => item.levels.includes(level));
  const byKey = (key: string) => CATALOGUE.find((item) => item.key === key)!;
  const visible = (item: Setting) => !item.needs || ![false, null].includes(current(byKey(item.needs)) as null);
  const words = find.trim().toLowerCase();
  const matches = words ? items.filter((item) => `${item.label.en} ${item.label.ar} ${item.help?.en ?? ""} ${item.key}`.toLowerCase().includes(words)) : [];
  const groups = GROUPS.filter((one) => items.some((item) => item.group === one.id));
  const active = groups.find((one) => one.id === group) ?? groups[0]!;
  const changes = Object.keys(draft);
  const ownCount = (id: string) => items.filter((item) => item.group === id && own(item) !== undefined).length;
  const name = (which: Scope) => which === "company" ? t("Company", "الشركة") : which === "task" ? t("this task", "هذه المهمة") : l(house(which).name);
  const set = (item: Setting, value: Value | undefined) => {
    const clean = value !== undefined && level !== "company" && same(value, inherited(item, scope).value) ? undefined : value;
    setDraft(({ [item.key]: _old, ...rest }) => (same(clean, saved[scope]?.[item.key]) ? rest : { ...rest, [item.key]: clean }));
  };
  const show = (item: Setting, value: Value): string => {
    if (value === null) return item.type === "number" && item.none ? l(item.none) : t("None", "لا يوجد");
    if (typeof value === "boolean") return value ? t("On", "مفعّل") : t("Off", "متوقف");
    if (item.type === "field") return l(FIELD_OPTIONS.find((one) => one.value === value)!.label);
    if (item.type === "choice") return l(item.options.find((one) => one.value === value)!.label);
    if (item.type === "number") return `${value} ${l(item.unit)}`;
    if (item.type === "event") return (value as string[]).map((one) => l(item.options.find((o) => o.value === one)!.label)).join(t(", ", "، ")) || t("Nobody", "لا أحد");
    if (item.type === "people") return [...(value as string[]).map((id) => l(person(id).name)), t("house manager", "مدير الدار")].join(t(", then ", "، ثم "));
    if (Array.isArray(value)) return value.map((one) => (typeof one === "string" ? one : said(one.name, lang))).join(t(", ", "، "));
    if (typeof value === "object") return said(value, lang);
    return String(value);
  };
  const problem = findProblem(items, current, t);
  const save = () => {
    if (problem) {
      setFind("");
      setGroup(problem.group);
      setTimeout(() => { const row = document.getElementById(`setting-${problem.key}`); row?.scrollIntoView({ block: "center" }); row?.querySelector<HTMLElement>("input, button, select")?.focus({ preventScroll: true }); });
      return;
    }
    setSaved((all) => {
      const next = { ...(all[scope] ?? {}) };
      for (const [key, value] of Object.entries(draft)) { if (value === undefined) delete next[key]; else next[key] = value; }
      return { ...all, [scope]: next };
    });
    setLog((all) => [...changes.map((key) => { const item = byKey(key); return { who: "dalia", where: scope, key, from: show(item, saved[scope]?.[key] ?? inherited(item, scope).value), to: draft[key] === undefined ? `${show(item, inherited(item, scope).value)} (${name(inherited(item, scope).from)})` : show(item, draft[key]!), when: Date.now() }; }), ...all]);
    setDraft({});
    notify(t("Saved", "حُفظت الإعدادات"), scope === "company" ? t("Houses without their own value use it from now on.", "ستستخدمها الدور التي ليس لها قيمة خاصة.") : t("Tasks already published keep the rules they were published with.", "تحتفظ المهام المنشورة بالقواعد التي نُشرت بها."), scope === "company" ? [] : house(scope === "task" ? TASK_HOUSE : scope).teams);
  };
  const change = (next: Scope) => { if (changes.length) setLeaving(next); else setScope(next); };
  const row = (item: Setting) => {
    const parent = inherited(item, scope);
    const mine = own(item) !== undefined;
    const users = level === "company" && item.levels.includes("house") ? HOUSES.filter((one) => saved[one.id]?.[item.key] !== undefined) : [];
    const wide = ["columns", "metrics", "people", "event"].includes(item.type);
    return (
      <div key={item.key} id={`setting-${item.key}`} className={`setting${wide ? " is-wide" : ""}${item.needs ? " is-sub" : ""}${item.key in draft ? " is-changed" : ""}`}>
        <div className="setting-text"><strong>{l(item.label)}</strong>{item.help && <p>{l(item.help)}</p>}</div>
        <div className="setting-control"><Control item={item} value={current(item)} onChange={(value) => set(item, value)} />{problem?.key === item.key && <p className="field-error" role="alert">{problem.text}</p>}</div>
        <p className="setting-from">
          {level === "company"
            ? users.length > 0 && <>{t("Different in", "مختلف في")} {users.map((one) => <button key={one.id} type="button" title={l(one.name)} aria-label={t(`Open ${one.name.en} settings`, `افتح إعدادات ${one.name.ar}`)} onClick={() => change(one.id)}><Crest teams={one.teams} size={18} rim="transparent" />{l(one.name)}</button>)}</>
            : mine
              ? <><Badge tone="info">{level === "task" ? t("Set for this task", "خاص بهذه المهمة") : t("Set for this house", "خاص بهذه الدار")}</Badge><button type="button" onClick={() => set(item, undefined)}>{t(`Use ${name(parent.from)} value: ${show(item, parent.value)}`, `استخدم قيمة ${name(parent.from)}: ${show(item, parent.value)}`)}</button></>
              : <>{t(`From ${name(parent.from)}`, `من ${name(parent.from)}`)}</>}
        </p>
      </div>
    );
  };
  return (
    <div className="page page-settings">
      <Hero low art="keys" title={t("Auction settings", "إعدادات المزادات")} sub={admin ? t("The company sets the starting point. A house can differ, and one task can differ from its house.", "تحدد الشركة نقطة البداية. يمكن للدار أن تختلف عنها، ويمكن لمهمة واحدة أن تختلف عن دارها.") : t("You set the rules of the houses you manage. Anything you leave alone follows the company.", "تحدد قواعد الدور التي تديرها. وكل ما لا تغيّره يتبع إعدادات الشركة.")}>
        <SettingsTabs />
        <CrestWall label={t("Settings for", "إعدادات")} value={scope} onChange={change} items={[
          ...(admin ? [{ value: "company" as Scope, teams: [], name: t("Company", "الشركة"), sub: t("Used by every house", "تستخدمها كل الدور") }] : []),
          ...homes.map((one) => { const n = Object.keys(saved[one.id] ?? {}).length; return { value: one.id as Scope, teams: one.teams, name: l(one.name), sub: n ? count(n, ["own setting", "own settings"], ["إعداد خاص واحد", "إعدادان خاصان", "إعدادات خاصة", "إعدادًا خاصًا"]) : t("Same as company", "مثل الشركة") }; }),
          { value: "task" as Scope, teams: house(TASK_HOUSE).teams, name: t("One task", "مهمة واحدة"), sub: t("Example: alt text", "مثال: نصوص بديلة") }]} />
      </Hero>
      {leaving !== null && <div className="confirm" role="alert"><p>{t(`You have unsaved changes to ${name(scope)}.`, `لديك تغييرات غير محفوظة في ${name(scope)}.`)}</p><div className="row"><Button kind="solid" onClick={() => setLeaving(null)}>{t("Keep editing", "متابعة التعديل")}</Button><Button kind="danger" onClick={() => { setDraft({}); setScope(leaving); setLeaving(null); }}>{t("Discard changes", "تجاهل التغييرات")}</Button></div></div>}
      <div className="settings">
        <nav className="settings-nav" aria-label={t("Sections", "الأقسام")}>
          <label className="search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={t("Find a setting", "ابحث عن إعداد")} placeholder={t("Find a setting", "ابحث عن إعداد")} value={find} onChange={(e) => setFind(e.target.value)} /></label>
          {groups.map((one) => <button key={one.id} type="button" aria-current={!words && one.id === active.id ? "true" : undefined} onClick={() => { setGroup(one.id); setFind(""); }}><one.icon size={18} aria-hidden="true" /><span>{l(one.name)}</span>{level !== "company" && ownCount(one.id) > 0 && <span className="num" title={t("Different here", "مختلف هنا")}>{ownCount(one.id)}</span>}</button>)}
        </nav>
        <section className="settings-body">
          {words ? (matches.length ? <>{groups.map((one) => { const found = matches.filter((item) => item.group === one.id); return found.length > 0 && <div key={one.id}><h2>{l(one.name)}</h2>{found.map(row)}</div>; })}</>
            : <Empty art="keys" title={t("No setting matches", "لا يوجد إعداد مطابق")} action={<Button onClick={() => setFind("")}>{t("Clear the search", "امسح البحث")}</Button>}>{t(`Nothing here is called \u201c${find}\u201d. Try a shorter word.`, `لا يوجد إعداد باسم \u00ab${find}\u00bb. جرّب كلمة أقصر.`)}</Empty>)
            : <div key={active.id} className="settings-group"><header><span className="group-icon"><active.icon size={26} aria-hidden="true" /></span><h2>{l(active.name)}</h2><p>{l(active.about)}</p></header>
              {active.id === "form" && <div className="setting"><div className="setting-text"><strong>{t("Title", "العنوان")}</strong></div><div className="setting-control"><span className="fixed"><Lock size={14} />{t("Always required", "إلزامي دائمًا")}</span></div></div>}
              {items.filter((item) => item.group === active.id && visible(item)).map(row)}</div>}
        </section>
      </div>
      {changes.length > 0 && <div className="award-bar save-bar"><div><strong>{t(`${count(changes.length, ["change", "changes"], ["", "", "", ""])} to ${name(scope)}`, `${count(changes.length, ["", ""], ["تغيير واحد", "تغييران", "تغييرات", "تغييرًا"])} في ${name(scope)}`)}</strong>
        <ul>{changes.slice(0, 3).map((key) => { const item = byKey(key); const next = draft[key]; return <li key={key}>{l(item.label)}: {next === undefined ? show(item, inherited(item, scope).value) : show(item, next)}</li>; })}{changes.length > 3 && <li>{t(`and ${changes.length - 3} more`, `و${changes.length - 3} أخرى`)}</li>}</ul>{problem && <p className="field-error">{l(byKey(problem.key).label)}: {problem.text}</p>}</div>
        <Button kind="solid" onClick={save}>{t("Save changes", "احفظ التغييرات")}</Button><Button kind="quiet" onClick={() => setDraft({})}>{t("Discard", "تجاهل")}</Button></div>}
      {log.length > 0 && <section className="raised"><h2 className="mid">{t("Recent changes", "آخر التغييرات")}</h2><History /></section>}
    </div>
  );
}

function findProblem(items: Setting[], current: (item: Setting) => Value, t: (en: string, ar: string) => string) {
  for (const item of items) {
    const value = current(item);
    if (item.type === "number" && value !== null && (!Number.isInteger(value) || (value as number) < item.min || (value as number) > item.max))
      return { key: item.key, group: item.group, text: t(`Enter a whole number from ${item.min} to ${item.max}.`, `أدخل رقمًا صحيحًا من ${item.min} إلى ${item.max}.`) };
  }
  const read = (key: string) => { const item = items.find((one) => one.key === key); return item ? (current(item) as number) : null; };
  const [far, above, below] = [read("statistics.far_above"), read("statistics.above"), read("statistics.below")];
  if (far !== null && above !== null && below !== null && !(far > above && above > below))
    return { key: "statistics.above", group: "visibility", text: t("Keep the three values in order: far above, above, below.", "رتّب القيم الثلاث: أعلى بكثير، ثم أعلى، ثم أقل.") };
  const smallest = read("bulk.min_quantity"), largest = read("bulk.max_quantity");
  if (smallest !== null && largest !== null && largest < smallest)
    return { key: "bulk.max_quantity", group: "kinds", text: t("The largest quantity cannot be under the smallest.", "لا يمكن أن تقل أكبر كمية عن أصغر كمية.") };
  for (const item of items) {
    const value = current(item);
    const names = item.type === "name" ? [value as Name] : item.type === "columns" || item.type === "metrics" ? (value as { name: Name }[]).map((one) => one.name) : [];
    if (names.some((name) => !name.en.trim() && !name.ar.trim())) return { key: item.key, group: item.group, text: t("Type a name in English or Arabic.", "اكتب الاسم بالإنجليزية أو العربية.") };
  }
  return null;
}

/* ---------- one control per type ---------- */
function Control({ item, value, onChange }: { item: Setting; value: Value; onChange: (value: Value) => void }) {
  const { l, t } = useText();
  const label = l(item.label);
  switch (item.type) {
    case "switch": return <Switch on={value === true} onChange={onChange} label={value ? t("On", "مفعّل") : t("Off", "متوقف")} name={label} />;
    case "field": return <Choice small label={label} value={value as string} onChange={onChange} options={FIELD_OPTIONS.map((one) => ({ value: one.value, label: l(one.label) }))} />;
    case "choice": return <Choice small label={label} value={value as string} onChange={onChange} options={item.options.map((one) => ({ value: one.value, label: l(one.label) }))} />;
    case "name": return <NameInputs label={label} value={value as Name} onChange={onChange} />;
    case "number": return (
      <span className="number">
        {item.none && <Choice small label={label} value={value === null ? "none" : "set"} onChange={(v) => onChange(v === "none" ? null : Math.max(item.min, 3))} options={[{ value: "none", label: l(item.none) }, { value: "set", label: t("Set a number", "حدّد رقمًا") }]} />}
        {value !== null && <span><input className="input num" type="number" aria-label={label} min={item.min} max={item.max} value={Number.isNaN(value) ? "" : (value as number)} onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))} />{l(item.unit)}</span>}
      </span>);
    case "event": { const chosen = value as string[]; return <div className="ticks">{item.options.map((one) => <label key={one.value} className="check"><input type="checkbox" checked={chosen.includes(one.value)} onChange={() => onChange(item.options.map((o) => o.value).filter((v) => (v === one.value ? !chosen.includes(v) : chosen.includes(v))))} />{l(one.label)}</label>)}</div>; }
    case "people": return <Steps value={value as string[]} onChange={onChange} />;
    case "metrics": return <Metrics value={value as Metric[]} onChange={onChange} />;
    case "columns": return <Columns value={value as Column[]} onChange={onChange} />;
  }
}

function useOrder<Item>(value: Item[], onChange: (value: Item[]) => void) {
  const [held, setHeld] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length || from === to) return;
    const next = [...value];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const drag = (i: number) => ({
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => { e.preventDefault(); if (held !== null) move(held, i); setHeld(null); },
    "data-held": held === i || undefined,
  });
  const grip = (i: number) => ({ draggable: true, onDragStart: () => setHeld(i), onDragEnd: () => setHeld(null) });
  return { move, drag, grip };
}
function Arrows({ i, last, name, move }: { i: number; last: number; name: string; move: (from: number, to: number) => void }) {
  const { t } = useText();
  return <span className="arrows"><button type="button" aria-label={t(`Move ${name} earlier`, `قدّم ${name}`)} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={16} /></button><button type="button" aria-label={t(`Move ${name} later`, `أخّر ${name}`)} disabled={i === last} onClick={() => move(i, i + 1)}><ArrowDown size={16} /></button></span>;
}

function Steps({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const { t, l } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const free = PEOPLE.filter((one) => !value.includes(one.id));
  return (
    <div className="editor"><ol>
      {value.map((id, i) => <li key={id} {...drag(i)}><span className="grip" {...grip(i)}><GripVertical size={16} /></span><Who id={id} /><Arrows i={i} last={value.length - 1} name={l(person(id).name)} move={move} /><button type="button" className="icon" aria-label={t(`Remove ${person(id).name.en}`, `أزل ${person(id).name.ar}`)} onClick={() => onChange(value.filter((one) => one !== id))}><Trash2 size={16} /></button></li>)}
      <li className="is-fixed"><Lock size={15} /><strong>{t("House manager", "مدير الدار")}</strong><small>{t("Always last", "دائمًا في النهاية")}</small></li>
    </ol>
      <select className="input input-short" aria-label={t("Add a person", "أضف شخصًا")} value="" onChange={(e) => onChange([...value, e.target.value])}><option value="">{t("Add a person before the manager", "أضف شخصًا قبل المدير")}</option>{free.map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>
    </div>
  );
}

function Metrics({ value, onChange }: { value: Metric[]; onChange: (value: Metric[]) => void }) {
  const { t, lang } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const patch = (id: string, next: Partial<Metric>) => onChange(value.map((one) => (one.id === id ? { ...one, ...next } : one)));
  return (
    <div className="editor"><ol>{value.map((one, i) => (
      <li key={one.id} {...drag(i)} className={one.active ? "" : "is-off"}><span className="grip" {...grip(i)}><GripVertical size={16} /></span>
        <NameInputs label={t("Metric name", "اسم المقياس")} value={one.name} onChange={(name) => patch(one.id, { name })} />
        <Switch on={one.active} onChange={(active) => patch(one.id, { active })} label={one.active ? t("In use", "مستخدم") : t("Not used", "غير مستخدم")} name={said(one.name, lang)} />
        <Arrows i={i} last={value.length - 1} name={said(one.name, lang)} move={move} /></li>))}</ol>
      <Button icon={<Plus size={16} />} onClick={() => onChange([...value, { id: `m${Date.now()}`, name: { en: "New metric", ar: "مقياس جديد" }, active: true }])}>{t("Add a metric", "أضف مقياسًا")}</Button>
      <p className="hint">{t("Turning a metric off keeps its scores on older tasks.", "إيقاف المقياس يُبقي درجاته على المهام السابقة.")}</p></div>
  );
}

function Columns({ value, onChange }: { value: Column[]; onChange: (value: Column[]) => void }) {
  const { t, l, lang } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const patch = (id: string, next: Partial<Column>) => onChange(value.map((one) => (one.id === id ? { ...one, ...next } : one)));
  const how: Record<Meaning, string> = {
    auction: t("Cards arrive when a task is published", "تصل البطاقات عند نشر المهمة"), held: t("Cards arrive when a task is awarded or assigned", "تصل البطاقات عند الترسية أو الإسناد"),
    working: t("The person doing the work drags the card here", "ينقل المنفّذ بطاقته إلى هنا بالسحب"), submitted: t("Cards arrive when the work is handed in", "تصل البطاقات عند تسليم العمل"),
    review: t("Cards arrive when an acceptor starts", "تصل البطاقات عندما يبدأ المراجع"), done: t("Cards arrive when the last acceptor accepts", "تصل البطاقات عند قبول آخر مراجع"),
  };
  return (
    <div className="editor editor-columns"><ol>{value.map((one, i) => {
      const alone = value.filter((other) => other.meaning === one.meaning).length === 1;
      return (
        <li key={one.id} data-meaning={one.meaning} {...drag(i)}><span className="grip" {...grip(i)}><GripVertical size={16} /></span>
          <NameInputs label={t("Column name", "اسم العمود")} value={one.name} onChange={(name) => patch(one.id, { name })} />
          <select className="input" aria-label={t(`What ${said(one.name, lang)} means`, `معنى عمود ${said(one.name, lang)}`)} value={one.meaning} disabled={alone} title={alone ? t("Every meaning needs at least one column", "كل معنى يحتاج إلى عمود واحد على الأقل") : undefined} onChange={(e) => patch(one.id, { meaning: e.target.value as Meaning })}>{(Object.keys(MEANINGS) as Meaning[]).map((id) => <option key={id} value={id}>{l(MEANINGS[id])}</option>)}</select>
          <Arrows i={i} last={value.length - 1} name={said(one.name, lang)} move={move} />
          <button type="button" className="icon" disabled={alone} aria-label={t(`Remove ${said(one.name, lang)}`, `أزل ${said(one.name, lang)}`)} title={alone ? t("Every meaning needs at least one column", "كل معنى يحتاج إلى عمود واحد على الأقل") : undefined} onClick={() => onChange(value.filter((other) => other.id !== one.id))}><Trash2 size={16} /></button>
          <small className={OWN_MOVES.includes(one.meaning) && one.meaning === "working" ? "is-drag" : ""}>{how[one.meaning]}</small></li>); })}</ol>
      <Button icon={<Plus size={16} />} onClick={() => { const at = value.findLastIndex((one) => one.meaning === "working") + 1; onChange([...value.slice(0, at), { id: `c${Date.now()}`, name: { en: "New column", ar: "عمود جديد" }, meaning: "working" }, ...value.slice(at)]); }}>{t("Add a column", "أضف عمودًا")}</Button>
      <div className="mini-board" aria-hidden="true">{value.map((one) => <span key={one.id} data-meaning={one.meaning}><b>{said(one.name, lang)}</b><i /><i /></span>)}</div>
    </div>
  );
}

function History() {
  const { t, l, dateTime } = useText();
  const { log } = useStore();
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Recent changes", "آخر التغييرات")}><table className="table"><thead><tr><th>{t("Setting", "الإعداد")}</th><th>{t("Where", "المكان")}</th><th>{t("Before", "قبل")}</th><th>{t("After", "بعد")}</th><th>{t("Changed by", "بواسطة")}</th><th>{t("When", "الوقت")}</th></tr></thead>
      <tbody>{log.slice(0, 12).map((one, i) => <tr key={i}><th scope="row">{l(CATALOGUE.find((item) => item.key === one.key)!.label)}</th><td>{one.where === "company" ? t("Company", "الشركة") : one.where === "task" ? t("One task", "مهمة واحدة") : l(house(one.where).name)}</td><td>{one.from}</td><td>{one.to}</td><td>{l(person(one.who).name)}</td><td>{dateTime(new Date(one.when))}</td></tr>)}</tbody></table></div>
  );
}

export function SettingsTabs() {
  const { t } = useText();
  const { screen, go, admin } = useStore();
  if (!admin) return null;
  return <Choice label={t("Settings pages", "صفحات الإعدادات")} value={screen} onChange={go} options={[{ value: "settings", label: t("Rules", "القواعد") }, { value: "teams", label: t("Team crests", "شارات الفرق") }, { value: "house", label: t("Houses", "الدور") }]} />;
}

/* ---------- team colour and shape ---------- */
const COLOR_NAMES: Record<(typeof COLORS)[number], [string, string]> = { violet: ["Violet", "بنفسجي"], magenta: ["Magenta", "وردي داكن"], green: ["Green", "أخضر"], amber: ["Amber", "كهرماني"], blue: ["Blue", "أزرق"], crimson: ["Crimson", "قرمزي"], plum: ["Plum", "برقوقي"], graphite: ["Graphite", "رمادي داكن"] };
const SHAPE_NAMES: Record<keyof typeof SHAPES, [string, string]> = { chevron: ["Chevron", "سهم"], bend: ["Diagonal", "قُطري"], pale: ["Upright", "عمودي"], fess: ["Level", "أفقي"], lozenge: ["Diamond", "معيّن"], saltire: ["Saltire", "علامة إكس"], cross: ["Cross", "تقاطع"], chief: ["Top band", "شريط علوي"], pile: ["Wedge", "وتد"], roundel: ["Disc", "قرص"] };

export function TeamArms() {
  const { t, l, count } = useText();
  const { arms, setArms, notify } = useStore();
  const [team, setTeam] = useState<TeamId>("design");
  const [draft, setDraft] = useState<Arms>(arms[team]);
  const choose = (id: TeamId) => { setTeam(id); setDraft(arms[id]); };
  const clash = TEAM_IDS.find((id) => id !== team && arms[id].color === draft.color && arms[id].shape === draft.shape);
  const sameShape = TEAM_IDS.find((id) => id !== team && arms[id].shape === draft.shape);
  const preview = { ...arms, [team]: draft };
  const houses = HOUSES.filter((one) => one.teams.includes(team) && one.teams.length <= 4);
  return (
    <div className="page"><Hero low art="banners" title={t("Team crests", "شارات الفرق")} sub={t("Every team already has a colour and a shape. Change them here; a new team gets the next free pair by itself.", "لكل فريق لون وشكل بالفعل. غيّرهما من هنا، ويحصل أي فريق جديد على أول زوج متاح تلقائيًا.")}><SettingsTabs />
        <CrestWall label={t("Teams", "الفرق")} value={team} onChange={choose} arms={preview} items={TEAM_IDS.map((id) => ({ value: id, teams: [id], name: l(TEAMS[id].name), sub: count(TEAMS[id].members, ["member", "members"], ["عضو واحد", "عضوان", "أعضاء", "عضوًا"]) }))} /></Hero>
      <div className="narrow">
        <article className="pane arms">
          <div className="arms-now"><Crest teams={[team]} arms={preview} size={132} rim="transparent" /><div><h2>{l(TEAMS[team].name)}</h2><p>{t("In these houses:", "في هذه الدور:")}</p><div className="arms-houses">{houses.map((one) => <span key={one.id}><Crest teams={one.teams} arms={preview} size={48} rim="transparent" /><small>{l(one.name)}</small></span>)}</div></div></div>
          <fieldset><legend>{t("Colour", "اللون")}</legend><div className="swatches">{COLORS.map((id) => <button key={id} type="button" aria-pressed={draft.color === id} onClick={() => setDraft({ ...draft, color: id })}><i style={{ background: `var(--arms-${id})` }} />{t(...COLOR_NAMES[id])}</button>)}</div></fieldset>
          <fieldset><legend>{t("Shape", "الشكل")}</legend><div className="shapes">{SHAPE_IDS.map((id) => <button key={id} type="button" aria-pressed={draft.shape === id} onClick={() => setDraft({ ...draft, shape: id })}><Crest teams={[team]} arms={{ ...preview, [team]: { ...draft, shape: id } }} size={44} rim="transparent" />{t(...SHAPE_NAMES[id])}</button>)}</div></fieldset>
          <footer className="pane-foot">
            {clash ? <p className="ink-bad" role="alert">{t(`${TEAMS[clash].name.en} already has this crest. Change the colour or the shape.`, `فريق ${TEAMS[clash].name.ar} يستخدم هذه الشارة. غيّر اللون أو الشكل.`)}</p>
              : sameShape && <p className="ink-warn">{t(`${TEAMS[sameShape].name.en} has the same shape. People who do not see colour well may confuse the two.`, `لفريق ${TEAMS[sameShape].name.ar} الشكل نفسه. قد يختلط الفريقان على من لا يميّز الألوان جيدًا.`)}</p>}
            <Button kind="solid" onClick={() => { if (clash) return; setArms(preview); notify(t("Saved", "حُفظت الشارة"), t(`Every crest with ${TEAMS[team].name.en} now shows the new colour and shape.`, `تظهر الشارة الجديدة في كل شعار يضم فريق ${TEAMS[team].name.ar}.`), [team]); }}>{t("Save crest", "احفظ الشارة")}</Button>
            <Button kind="quiet" onClick={() => setDraft(arms[team])}>{t("Undo", "تراجع")}</Button>
          </footer>
        </article>
      </div>
    </div>
  );
}

/* ---------- create or edit a house ---------- */
export function HouseEditor() {
  const { t, l, count } = useText();
  const { go, notify, setScope } = useStore();
  const [picked, setPicked] = useState<HouseId | "new">("new");
  const start = picked === "new" ? null : house(picked);
  return (
    <div className="page"><Hero low art="flag" title={t("Houses", "الدور")} sub={t("Only admins create houses and choose their teams and managers.", "ينشئ المسؤولون فقط الدور ويختارون فرقها ومديريها.")}><SettingsTabs />
        <CrestWall label={t("Houses", "الدور")} value={picked} onChange={setPicked} items={[...HOUSES.map((one) => ({ value: one.id as HouseId | "new", teams: one.teams, name: l(one.name) })), { value: "new" as const, teams: [], name: t("New house", "دار جديدة"), icon: <span className="new-crest"><Plus size={22} /></span> }]} /></Hero>
      <div className="narrow">
        <HouseForm key={picked} name={start?.name ?? { en: "", ar: "" }} teams={start?.teams ?? []} managers={start?.managers ?? []} isNew={!start}
          onSave={(teams) => notify(start ? t("Saved", "حُفظت الدار") : t("House created", "أُنشئت الدار"), t("It uses the company settings until you change them.", "تستخدم إعدادات الشركة حتى تغيّرها."), teams)}
          onSettings={start ? () => { setScope(start.id); go("settings"); } : undefined} members={(teams) => count(teams.reduce((n, id) => n + TEAMS[id].members, 0), ["person can take part", "people can take part"], ["يمكن لشخص واحد المشاركة", "يمكن لشخصين المشاركة", "أشخاص يمكنهم المشاركة", "شخصًا يمكنهم المشاركة"])} />
      </div>
    </div>
  );
}
function HouseForm(props: { name: Name; teams: TeamId[]; managers: string[]; isNew: boolean; onSave: (teams: TeamId[]) => void; onSettings: (() => void) | undefined; members: (teams: TeamId[]) => string }) {
  const { t, l, lang } = useText();
  const [name, setName] = useState(props.name);
  const [everyone, setEveryone] = useState(props.teams.length > 4);
  const [teams, setTeams] = useState(props.teams);
  const [managers, setManagers] = useState(props.managers);
  const [tried, setTried] = useState(false);
  const chosen = everyone ? TEAM_IDS : teams;
  const errors = useMemo(() => ({ name: !name.en.trim() && !name.ar.trim(), teams: !chosen.length, managers: !managers.length }), [name, chosen.length, managers.length]);
  return (
    <form className="pane house-form" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!errors.name && !errors.teams && !errors.managers) props.onSave(chosen); }}>
      <div className="arms-now"><Crest teams={chosen} size={104} rim="transparent" /><div className="grow"><h2>{said(name, lang) || t("New house", "دار جديدة")}</h2><NameInputs label={t("House name", "اسم الدار")} value={name} onChange={setName} invalid={tried && errors.name} /><p className={tried && errors.name ? "field-error" : "hint"} role={tried && errors.name ? "alert" : undefined}>{tried && errors.name ? t("Name the house in English or Arabic.", "اكتب اسم الدار بالإنجليزية أو العربية.") : t("One language is enough. It then shows in both.", "تكفي لغة واحدة، وعندها يظهر الاسم في اللغتين.")}</p></div></div>
      <fieldset><legend>{t("Teams", "الفرق")}</legend>
        <Switch on={everyone} onChange={setEveryone} label={t("Open to every team, including new ones", "مفتوحة لكل الفرق، بما فيها الجديدة")} />
        {!everyone && <div className="ticks">{TEAM_IDS.map((id) => <label key={id} className="check"><input type="checkbox" checked={teams.includes(id)} onChange={() => setTeams(TEAM_IDS.filter((one) => (one === id ? !teams.includes(one) : teams.includes(one))))} /><Crest teams={[id]} size={20} rim="transparent" />{l(TEAMS[id].name)}</label>)}</div>}
        <p className={tried && errors.teams ? "field-error" : "hint"}>{tried && errors.teams ? t("Choose at least one team.", "اختر فريقًا واحدًا على الأقل.") : chosen.length ? props.members(chosen) : t("A team may belong to several houses.", "يمكن للفريق أن ينتمي إلى عدة دور.")}</p></fieldset>
      <fieldset><legend>{t("Managers", "المديرون")}</legend>
        <ul className="managers">{managers.map((id) => <li key={id}><Who id={id} /><button type="button" className="icon" aria-label={t(`Remove ${person(id).name.en}`, `أزل ${person(id).name.ar}`)} onClick={() => setManagers(managers.filter((one) => one !== id))}><Trash2 size={16} /></button></li>)}</ul>
        <select className="input input-short" aria-label={t("Add a manager", "أضف مديرًا")} value="" onChange={(e) => setManagers([...managers, e.target.value])}><option value="">{t("Add a manager", "أضف مديرًا")}</option>{PEOPLE.filter((one) => !managers.includes(one.id)).map((one) => <option key={one.id} value={one.id}>{l(one.name)}</option>)}</select>
        {tried && errors.managers && <p className="field-error" role="alert">{t("Choose at least one manager.", "اختر مديرًا واحدًا على الأقل.")}</p>}</fieldset>
      <footer className="pane-foot"><Button kind="solid" type="submit">{props.isNew ? t("Create the house", "أنشئ الدار") : t("Save the house", "احفظ الدار")}</Button>{props.onSettings && <Button onClick={props.onSettings}>{t("Open its rules", "افتح قواعدها")}</Button>}</footer>
    </form>
  );
}
