import { useText } from "../kit/i18n";
import type { HouseBadge } from "../model/types";

/** Who takes part, in words. The crest of a house with five or more teams is the company horse, so its
 *  teams are counted here rather than called "every team". */
export function useTeamsLine(house: HouseBadge): string {
  const { t, count } = useText();
  if (house.everyone) return t("Every team", "كل الفرق");
  if (house.teams.length > 4)
    return count(house.teams.length, ["team", "teams"], ["فريق واحد", "فريقان", "فرق", "فريقًا"]);
  return house.teams.map((team) => team.name).join(t(", ", "، "));
}
