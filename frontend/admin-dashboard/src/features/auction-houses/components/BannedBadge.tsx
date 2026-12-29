import { useText } from "../kit/i18n";
import { ShieldAlert } from "../kit/icons";
import { Badge } from "../kit/kit";

/** Beside a name: they cannot bid until an admin lifts the ban. They may still be given work. */
export const BannedBadge = () => {
  const { t } = useText();
  return (
    <Badge tone="warn" icon={<ShieldAlert size={13} />}>
      {t("Banned", "محظور")}
    </Badge>
  );
};
