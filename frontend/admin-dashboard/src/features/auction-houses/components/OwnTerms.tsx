import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Lock, TriangleAlert } from "../kit/icons";
import { Field } from "../kit/kit";
import type { Name, SettingsAt } from "../model/types";

/** One calm line beside whatever is closed for that reason. */
export function OwnTerms({ id }: { id?: string }) {
  const { t } = useText();
  return (
    <p id={id} className="own-terms">
      <Lock size={16} />
      <span>
        {t(
          "You have a part in this work, so another manager or an admin changes its deadline, metrics, acceptance steps and rules.",
          "لك نصيب في هذا العمل، لذلك يغيّر موعد تسليمه ومقاييسه وخطوات قبوله وقواعده مدير آخر أو أحد المسؤولين.",
        )}
      </span>
    </p>
  );
}

/** Asked once the deadline, the metrics or the rules of work somebody holds are being changed. */
export function WhyTerms({
  value,
  error,
  onChange,
}: {
  value: string;
  error?: Name;
  onChange: (why: string) => void;
}) {
  const { t, l } = useText();
  return (
    <Field
      label={t("Why does this change? (required)", "لماذا يتغير هذا؟ (إلزامي)")}
      error={error && l(error)}
      hint={t(
        "Someone has this work. The reason is kept in the task's history.",
        "هذا العمل لدى أحد الموظفين. يُحفظ السبب في سجل المهمة.",
      )}
    >
      {(id, note) => (
        <textarea
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(error)}
          aria-required
          maxLength={1000}
          className="input"
          rows={2}
          dir="auto"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** Accounts the rules about own bids and own work cannot recognise. Shown above the rules until each is linked. */
export function Unlinked({ at, isAdmin }: { at: SettingsAt; isAdmin: boolean }) {
  const { t } = useText();
  if (!at.unlinked.length) return null;
  const blocks = at.level !== "company" && at.unlinked.some((one) => one.role === "manager");
  return (
    <section className="unlinked" role="note" aria-labelledby="unlinked-title">
      <TriangleAlert size={22} />
      <div>
        <h2 id="unlinked-title">
          {t(
            "These manager accounts are not linked to an employee record",
            "حسابات الإدارة هذه غير مرتبطة بسجل موظف",
          )}
        </h2>
        <ul>
          {at.unlinked.map((one) => (
            <li key={one.id}>
              <strong dir="auto">{one.name}</strong>{" "}
              <span>
                {one.role === "manager"
                  ? t("House manager", "مدير دار")
                  : t("Company admin", "مسؤول الشركة")}
              </span>
            </li>
          ))}
        </ul>
        <p>
          {t(
            "The app cannot tell whether they are bidding on, or working on, a task they also manage.",
            "لا يستطيع النظام معرفة إن كانوا يقدمون عروضًا أو يعملون على مهام يديرونها.",
          )}
          {!isAdmin &&
            ` ${t("Ask an admin to link each account to its employee under Accounts in these settings.", "اطلب من أحد المسؤولين ربط كل حساب بصاحبه من تبويب الحسابات في هذه الإعدادات.")}`}
          {blocks &&
            ` ${t("Until then, managers cannot be allowed to bid in this house.", "وحتى ذلك الحين لا يمكن السماح للمديرين بتقديم العروض في هذه الدار.")}`}
        </p>
        {isAdmin && (
          <Link
            to="/auction-houses/settings"
            search={{ view: "accounts" }}
            className="btn btn-plain unlinked-go"
          >
            {t("Link the accounts", "اربط الحسابات")}
          </Link>
        )}
      </div>
    </section>
  );
}
