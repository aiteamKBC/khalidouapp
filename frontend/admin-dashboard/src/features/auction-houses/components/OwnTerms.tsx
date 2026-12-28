import { useText } from "../kit/i18n";
import { Lock } from "../kit/icons";

/** One calm line beside whatever is closed for that reason. */
export function OwnTerms({ id }: { id?: string }) {
  const { t } = useText();
  return <p id={id} className="own-terms"><Lock size={16} /><span>{t("You have a part in this work, so another manager or an admin changes its deadline, metrics, acceptance steps and rules.", "لك نصيب في هذا العمل، لذلك يغيّر موعد تسليمه ومقاييسه وخطوات قبوله وقواعده مدير آخر أو أحد المسؤولين.")}</span></p>;
}
