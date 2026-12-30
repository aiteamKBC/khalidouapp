// "What happened": shown after a save that left something out or published a draft.
import { Button } from "@/components/admin/button";
import type { Outcome } from "../../../model/schedules";
import { QuestionnaireDialog } from "./dialog";
import { useAssignStrings } from "./strings";
import { TestLists } from "./TestLists";

export function OutcomeDialog({
  outcome,
  schedule = false,
  close,
}: {
  outcome: Outcome;
  schedule?: boolean;
  close: () => void;
}) {
  const { t } = useAssignStrings();
  const count = outcome.assigned.length;
  const left = outcome.skipped.length + outcome.refused.length;
  const [nothing, some, everything] = schedule
    ? [t.addedNothingText, t.addedSome, t.addedAll]
    : [t.outcomeNothingText, t.outcomeSome, t.outcomeAll];
  const text = count === 0 ? nothing : (left > 0 ? some : everything)(t.tests(count));
  return (
    <QuestionnaireDialog
      wide
      title={count > 0 ? t.outcomeTitle : schedule ? t.addedNothing : t.outcomeNothing}
      description={text}
      close={close}
      footer={<Button onClick={close}>{t.close}</Button>}
    >
      <TestLists t={t} lists={outcome} schedule={schedule} />
    </QuestionnaireDialog>
  );
}
