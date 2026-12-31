import { useText } from "../kit/i18n";
import type { LotPart } from "../model/types";

/** The parts of a split task to read: what each one is, and when it is due. */
export function PartsList({ parts }: { parts: LotPart[] }) {
  const { t, date } = useText();
  return (
    <ol className="parts-list">
      {parts.map((part) => (
        <li key={part.id}>
          <span className="num">{part.n}</span>
          <div>
            <strong>
              <bdi>{part.title}</bdi>
            </strong>
            {part.deadline && (
              <small>
                {t("Due ", "التسليم ")}
                {date(part.deadline)}
              </small>
            )}
            {part.description && (
              <p className="task-text" dir="auto">
                {part.description}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
