import { useText } from "../kit/i18n";
import type { AuctionDetail } from "../model/types";

/** The reader on their own cloth. An auction names them only by id, so `.kind-slip` in employee.css dyes the cloth
 *  in the screen's own colour, never a team's, and leaves out the face. */
export function useMe(lot: Pick<AuctionDetail, "me">) {
  const { t } = useText();
  return { id: lot.me, name: t("You", "أنت"), arms: null, avatar_url: null };
}
