import type { Column } from "../model/types";
import { useText } from "./i18n";
import { ArrowRight } from "./icons";
import { Button } from "./kit";
import "./column.css";

/** Under the last card of a column that holds more than the board draws. `more` is how many are not drawn. */
export function SeeMore({
  more,
  column,
  onOpen,
}: {
  more: number;
  column: Column;
  onOpen: () => void;
}) {
  const { t, l } = useText();
  if (more <= 0) return null;
  return (
    <Button
      className="see-more"
      onClick={onOpen}
      data-more={column.id}
      aria-label={t(
        `See more (${more} more) in ${l(column.name)}`,
        `عرض المزيد (${more} أخرى) في ${l(column.name)}`,
      )}
    >
      {t("See more", "عرض المزيد")}
      <span className="num">{t(`(${more} more)`, `(${more} أخرى)`)}</span>
      <ArrowRight size={15} className="flip" />
    </Button>
  );
}
