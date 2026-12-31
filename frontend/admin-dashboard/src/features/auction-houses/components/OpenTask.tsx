import { Link, Navigate } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Skeleton } from "../kit/kit";
import { isMissing } from "../model/messages";
import { useRequest } from "../queries/requests";
import { useTask } from "../queries/tasks";
import { PageFailed } from "./AuctionLayout";

/** A notification knows the task but not its house. This looks it up and goes to the board with the task open. */
export function OpenTask({ taskId }: { taskId: string }) {
  const { t } = useText();
  const task = useTask(taskId);
  // Time can be tracked on work that was only asked for, and those links lead here too.
  const gone = task.isError && isMissing(task.error);
  const request = useRequest(gone ? taskId : null);
  if (request.data)
    return <Navigate to="/auction-houses/requests" search={{ task: taskId }} replace />;
  if (task.data)
    return (
      <Navigate
        to="/auction-houses/$houseId"
        params={{ houseId: task.data.house_id }}
        search={{ task: taskId }}
        replace
      />
    );
  return (
    <div className="page" aria-busy={task.isPending}>
      <h1 className="sr">{t("Task", "المهمة")}</h1>
      <div className="page-alone">
        {task.isPending || (gone && request.isPending) ? (
          <p className="hint mid" role="status">
            <Skeleton style={{ width: 220, marginBottom: 12 }} />
            {t("Opening the task", "جارٍ فتح المهمة")}
          </p>
        ) : (
          <PageFailed error={task.error} onRetry={() => void task.refetch()} />
        )}
      </div>
    </div>
  );
}
