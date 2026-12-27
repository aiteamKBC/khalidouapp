import type { ReactNode } from "react";
import type { Notice } from "../kit/kit";
import type { SharedTaskCalls, TaskDetail } from "../model/types";

/** The inside of a task panel, the same for the person doing the work and for a manager. What each one
 *  may do comes from `task.can`. `actions` is the host's own buttons, shown under the facts. */
export function TaskBody(props: {
  task: TaskDetail;
  calls: SharedTaskCalls;
  onChange: (task: TaskDetail) => void;
  notify: (notice: Omit<Notice, "id">) => void;
  actions?: ReactNode;
}) {
  return <p className="lead" dir="auto">{props.task.description}</p>;
}
