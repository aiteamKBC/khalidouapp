import { createFileRoute } from "@tanstack/react-router";
import { PeopleQueue, type QueueSearch } from "@/features/profile/components/PeopleQueue";

const STATUSES = ["open", "done", "all"] as const;
const KINDS = ["profile_correction", "jd_changes", "jd_edit"] as const;

// Spec 022: People > "Waiting from employees" (HR and general admin).
export const Route = createFileRoute("/_app/people_/queue")({
  validateSearch: (search: Record<string, unknown>): QueueSearch => ({
    status: STATUSES.includes(search.status as QueueSearch["status"] & string)
      ? (search.status as QueueSearch["status"])
      : undefined,
    kind: KINDS.includes(search.kind as QueueSearch["kind"] & string)
      ? (search.kind as QueueSearch["kind"])
      : undefined,
  }),
  component: QueueRoute,
});

function QueueRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PeopleQueue
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
