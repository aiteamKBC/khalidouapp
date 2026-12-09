import { useState } from "react";
import { useOwnDevelopment } from "../queries/participant";
import { errorMessage } from "../queries/data";
import { assessmentDate } from "../model/presentation";

export function OwnDevelopment({
  token,
  onAssessment,
}: {
  token: string;
  onAssessment: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useOwnDevelopment(token, page);
  if (query.isPending) return <p role="status">Loading your agreed development plan…</p>;
  if (query.isError)
    return (
      <div role="alert">
        <p>{errorMessage(query.error)}</p>
        <button onClick={() => void query.refetch()}>Retry development plan</button>
      </div>
    );
  return (
    <>
      <p>
        These activities have been explicitly agreed and shared with you. They are practical
        development recommendations, not an automated judgement about your employment or health.
      </p>
      {!query.data?.length && <p>No agreed development activities have been shared yet.</p>}
      {query.data?.map((action) => (
        <article className="assessment-card" key={action.id}>
          <h3>{action.title}</h3>
          <p>{action.learning_need}</p>
          <p>{action.agreed_action}</p>
          <p>Responsible owner: {action.responsible_owner || "Discuss with your manager"}</p>
          <p>
            Due {assessmentDate(action.due_at)} · {action.state.replaceAll("_", " ")}
          </p>
          <label>
            Agreed progress: {action.progress_percent ?? 0}%
            <progress max={100} value={action.progress_percent ?? 0} />
          </label>
          {action.follow_up_assignment_id && (
            <button onClick={() => onAssessment(action.follow_up_assignment_id!)}>
              Open agreed follow-up assessment
            </button>
          )}
        </article>
      ))}
      <div className="assessment-actions">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          Previous development page
        </button>
        <span>Page {page}</span>
        <button disabled={(query.data?.length ?? 0) < 25} onClick={() => setPage(page + 1)}>
          Next development page
        </button>
      </div>
    </>
  );
}
