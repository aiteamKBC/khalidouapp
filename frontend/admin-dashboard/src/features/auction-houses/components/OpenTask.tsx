import { Link, Navigate } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { Skeleton } from "../kit/kit";
import { useTask } from "../queries/tasks";
import { FailedWith } from "./AuctionLayout";

/** A notification knows the task but not its house. This looks it up and goes to the board with the task open. */
export function OpenTask({ taskId }: { taskId: string }) {
  const { t } = useText();
  const task = useTask(taskId);
  if (task.data) return <Navigate to="/auction-houses/$houseId" params={{ houseId: task.data.house_id }} search={{ task: taskId }} replace />;
  return (
    <div className="page" aria-busy={task.isPending}>
      <h1 className="sr">{t("Task", "المهمة")}</h1>
      <div className="page-alone">
        {task.isPending ? <p className="hint mid" role="status"><Skeleton style={{ width: 220, marginBottom: 12 }} />{t("Opening the task", "جارٍ فتح المهمة")}</p>
          : <><FailedWith error={task.error} onRetry={() => void task.refetch()} />
              <p className="mid"><Link to="/auction-houses" className="btn btn-quiet">{t("See your houses", "عرض دورك")}</Link></p></>}
      </div>
    </div>
  );
}
