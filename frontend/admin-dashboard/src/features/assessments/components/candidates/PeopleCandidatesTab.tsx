import { useCandidatesTab } from "../../queries/candidates";
import { AddCandidateButton } from "./AddCandidateDialog";
import { CandidatesBoard } from "./CandidatesList";

/** People > Candidates. Candidates never appear in the default People list. */
export function PeopleCandidatesTab() {
  const visible = useCandidatesTab();
  if (!visible) return null;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div>
          <h2 className="text-sm font-semibold">Candidates</h2>
          <p className="text-xs text-muted-foreground">
            Job candidates tested during their interview. They are not staff: no tracker, no portal,
            and they sign in only at an exam device.
          </p>
        </div>
        <AddCandidateButton />
      </div>
      <CandidatesBoard />
    </div>
  );
}
