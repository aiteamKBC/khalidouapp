import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Link2, Unlink } from "../../kit/icons";
import { useText } from "../../kit/i18n";
import { Badge, Button, Empty, Face } from "../../kit/kit";
import type { Account, AccountList, Colleague, Directory } from "../../model/types";
import { EmployeeSearch, PersonText, TeamMark } from "./PeoplePicker";

type Props = {
  accounts: AccountList;
  directory: Directory;
  saving: boolean;
  failure: string | null;
  /** `employeeId` null unlinks. Answers whether it was saved. */
  onLink: (account: Account, employee: { id: string; name: string } | null) => Promise<boolean>;
  onReset: () => void;
};

/** Which employee each dashboard account belongs to. Accounts nobody can be told from come first. */
export function AccountsView({
  accounts: { unlinked, linked },
  directory,
  saving,
  failure,
  onLink,
  onReset,
}: Props) {
  const { t, l, count } = useText();
  const [busy, setBusy] = useState<string | null>(null);
  const heads = {
    open: useRef<HTMLHeadingElement>(null),
    linked: useRef<HTMLHeadingElement>(null),
  };
  const show = (id: string | null) => {
    onReset();
    setBusy(id);
  };
  /** The row moves to the other list, so focus goes to that list's heading. */
  const save = async (one: Account, who: { id: string; name: string } | null) => {
    if (saving || !(await onLink(one, who))) return;
    setBusy(null);
    setTimeout(() => heads[who ? "linked" : "open"].current?.focus());
  };
  const row = (one: Account, who: Account["employee"]) => {
    const working = busy === one.id;
    const houses = one.is_admin
      ? t("every house", "كل الدور")
      : one.houses.map(l).join(t(", ", "، "));
    return (
      <li key={one.id} className="account">
        <Face who={who ?? { name: one.name, arms: null, avatar_url: null }} size={42} />
        <div className="account-text">
          <h3 dir="auto">{one.name}</h3>
          <bdi className="account-mail">{one.email}</bdi>
          <div className="account-facts">
            <Badge>
              {one.is_admin
                ? t("Company admin", "مسؤول الشركة")
                : one.houses.length
                  ? t("House manager", "مدير دار")
                  : t("Dashboard account", "حساب لوحة تحكم")}
            </Badge>
            <span>
              {one.is_admin
                ? t("Every house", "كل الدور")
                : houses || t("No house yet", "بلا دار حتى الآن")}
            </span>
          </div>
          {who && (
            <p className="account-owner">
              <Link2 size={15} />
              {t(`Linked to ${who.name}`, `مرتبط بـ ${who.name}`)}
            </p>
          )}
        </div>
        {one.can_change && !working && (
          <Button
            className="account-do"
            kind={who ? "quiet" : "plain"}
            icon={who ? <Unlink size={16} /> : <Link2 size={16} />}
            aria-label={
              who
                ? t(`Unlink ${one.name}`, `إلغاء ربط ${one.name}`)
                : t(`Link ${one.name} to an employee`, `اربط ${one.name} بموظف`)
            }
            onClick={() => show(one.id)}
          >
            {who ? t("Unlink", "إلغاء الربط") : t("Link to an employee", "اربط بموظف")}
          </Button>
        )}
        {!one.can_change && (
          <span className="hint account-do">
            {t("You cannot change this one", "لا يمكنك تغيير هذا الحساب")}
          </span>
        )}
        {working &&
          (who ? (
            <InPlace
              onCancel={() => show(null)}
              label={t(`Unlink ${one.name}`, `إلغاء ربط ${one.name}`)}
            >
              <p>
                <strong>
                  {t(
                    `Unlink this account from ${who.name}?`,
                    `هل تريد إلغاء ربط هذا الحساب بـ ${who.name}؟`,
                  )}
                </strong>
              </p>
              <p>
                {houses
                  ? t(
                      `Until it is linked again, ${who.name} cannot bid or take on work in the houses this account can manage: ${houses}.`,
                      `إلى أن يُربط من جديد، لن يتمكن ${who.name} من تقديم العروض أو استلام العمل في الدور التي يديرها الحساب: ${houses}.`,
                    )
                  : t("It manages no house today.", "لا يدير أي دار اليوم.")}{" "}
                {t(
                  "If the account and the employee have the same email, they are linked again at the next sign-in to the dashboard.",
                  "إذا كان للحساب والموظف البريد نفسه، فسيُربطان من جديد عند الدخول التالي إلى لوحة التحكم.",
                )}
              </p>
              {failure && (
                <p className="field-error" role="alert">
                  {failure}
                </p>
              )}
              <div className="row">
                <Button kind="danger" aria-busy={saving} onClick={() => void save(one, null)}>
                  {t("Unlink the account", "ألغِ ربط الحساب")}
                </Button>
                <Button kind="quiet" onClick={() => show(null)}>
                  {t("Keep it linked", "أبقِه مرتبطًا")}
                </Button>
              </div>
            </InPlace>
          ) : (
            <LinkForm
              one={one}
              directory={directory}
              linked={linked}
              saving={saving}
              failure={failure}
              onCancel={() => show(null)}
              onLink={(person) => void save(one, person)}
            />
          ))}
      </li>
    );
  };
  return (
    <>
      <section className="raised accounts">
        <header>
          <h2 ref={heads.open} tabIndex={-1}>
            {t("Not linked to an employee", "غير مرتبطة بموظف")}
          </h2>
          <p>
            {unlinked.length > 0 &&
              t(
                "Khaliduo cannot tell whose accounts these are. Link each one to the person who uses it.",
                "لا يعرف Khaliduo أصحاب هذه الحسابات. اربط كل حساب بالشخص الذي يستخدمه.",
              )}
          </p>
        </header>
        {unlinked.length ? (
          <ul>{unlinked.map((one) => row(one, null))}</ul>
        ) : (
          <Empty art="keys" title={t("Every account is linked", "كل الحسابات مرتبطة")}>
            {t(
              "A new dashboard account that matches no employee will appear here.",
              "سيظهر هنا أي حساب جديد لا يطابق موظفًا.",
            )}
          </Empty>
        )}
      </section>
      <section className="raised accounts">
        <header>
          <h2 ref={heads.linked} tabIndex={-1}>
            {t("Linked accounts", "الحسابات المرتبطة")}
          </h2>
          <p>
            {count(
              linked.length,
              ["account", "accounts"],
              ["حساب واحد", "حسابان", "حسابات", "حسابًا"],
            )}
          </p>
        </header>
        {linked.length > 0 && <ul>{linked.map((one) => row(one, one.employee))}</ul>}
      </section>
    </>
  );
}

/** Opens inside the row, takes the focus, and gives it back to the row's button on Escape or cancel. */
function InPlace({
  label,
  onCancel,
  children,
}: {
  label: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current?.closest("li");
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "nearest" });
    return () => {
      setTimeout(() => {
        if (document.activeElement === document.body)
          row?.querySelector<HTMLElement>(".account-do")?.focus();
      });
    };
  }, []);
  return (
    <div
      ref={ref}
      className="account-panel"
      role="group"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) onCancel();
      }}
    >
      {children}
    </div>
  );
}

function LinkForm({
  one,
  directory,
  linked,
  saving,
  failure,
  onCancel,
  onLink,
}: {
  one: Account;
  directory: Directory;
  linked: Account[];
  saving: boolean;
  failure: string | null;
  onCancel: () => void;
  onLink: (person: { id: string; name: string }) => void;
}) {
  const { t } = useText();
  const taken = (id: string) =>
    linked.some((it) => it.employee?.id === id) ? t("Has an account", "لديه حساب") : undefined;
  const same = one.employee && !taken(one.employee.id) ? one.employee : null;
  const [chosen, setChosen] = useState<{ id: string; name: string } | null>(same);
  const full = (id: string): Colleague | undefined =>
    directory.employees.find((it) => it.id === id);
  const options = [
    ...new Map(
      [same, chosen].flatMap((it) => {
        const who = it && full(it.id);
        return who ? [[who.id, who] as const] : [];
      }),
    ).values(),
  ];
  return (
    <InPlace
      onCancel={onCancel}
      label={t(`Link ${one.name} to an employee`, `اربط ${one.name} بموظف`)}
    >
      {options.length > 0 ? (
        <ul className="link-options">
          {options.map((who) => {
            const team = directory.teams.find((it) => it.id === who.team_id);
            return (
              <li key={who.id}>
                <button
                  type="button"
                  className="leader"
                  aria-pressed={chosen?.id === who.id}
                  onClick={() => setChosen(who)}
                >
                  <Face who={who} size={42} />
                  <PersonText who={who} />
                  <span className="leader-add" aria-hidden="true">
                    {chosen?.id === who.id && <Check size={16} />}
                  </span>
                  <span className="leader-teams">
                    {who.id === same?.id && <b>{t("Same email", "البريد نفسه")}</b>}
                    {team && <TeamMark team={team} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">
          {t(
            "No employee has this email address. Search for the person who uses the account.",
            "لا يوجد موظف بهذا البريد. ابحث عن الشخص الذي يستخدم الحساب.",
          )}
        </p>
      )}
      <EmployeeSearch
        label={
          same
            ? t("Find another employee", "ابحث عن موظف آخر")
            : t("Find an employee", "ابحث عن موظف")
        }
        directory={directory}
        taken={taken}
        onPick={setChosen}
      />
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      <div className="row">
        {chosen && (
          <Button kind="solid" aria-busy={saving} onClick={() => onLink(chosen)}>
            {t(`Link to ${chosen.name}`, `اربط بـ ${chosen.name}`)}
          </Button>
        )}
        <Button kind="quiet" onClick={onCancel}>
          {t("Cancel", "إلغاء")}
        </Button>
      </div>
    </InPlace>
  );
}
