import { Link } from "@tanstack/react-router";
import { Bar } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Settings2 } from "../kit/icons";
import { Empty } from "../kit/kit";
import type { SettingsSearch } from "../model/access";
import { LanguageButton } from "./AuctionLayout";

/** Placeholder. The settings screens replace this file and keep its props. */
export function SettingsPage(_props: { search: SettingsSearch; onSearch: (next: SettingsSearch) => void }) {
  const { t } = useText();
  const back = <><ChevronLeft size={18} /><span>{t("Houses", "الدور")}</span></>;
  return (
    <div className="page">
      <Bar icon={<Settings2 size={22} />} title={t("Settings", "الإعدادات")} back={<Link to="/auction-houses" className="btn btn-quiet back">{back}</Link>}><LanguageButton /></Bar>
      <Empty art="keys" title={t("Settings are not here yet", "الإعدادات ليست هنا بعد")}
        action={<Link to="/auction-houses" className="btn btn-solid">{t("See the houses", "عرض الدور")}</Link>}>
        {t("Until then every house follows the standard rules.", "حتى ذلك الحين تتبع كل دار القواعد الافتراضية.")}
      </Empty>
    </div>
  );
}
