import { currentMonth } from "../model/plan";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { HistoryTable, MonthPicker } from "../kit/WorkHistory";
import { useTaskHistory } from "../queries/tasks";

export function TaskJournal({
  employee,
  house,
  period,
  ar = false,
}: {
  employee?: string;
  house?: string;
  period?: string;
  ar?: boolean;
}) {
  const [month, change] = useState(currentMonth);
  const [offset, page] = useState(0);
  const [team, choose] = useState("");
  const query = useTaskHistory({
    employee_id: employee,
    house_id: house,
    period: period ?? month,
    offset,
    team: team || undefined,
  });
  const data = query.data;
  if (query.isError)
    return (
      <button type="button" onClick={() => void query.refetch()}>
        {ar ? "إعادة تحميل سجل المهام" : "Retry loading task history"}
      </button>
    );
  if (!data) return <p role="status">{ar ? "جاري تحميل المهام…" : "Loading task history…"}</p>;
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4">
      {!period && (
        <MonthPicker
          value={month}
          ar={ar}
          onChange={(v) => {
            page(0);
            choose("");
            change(v);
          }}
        />
      )}
      {(team || data.teams.length > 0) && (
        <label>
          {ar ? "فريق المهمة " : "Assignment team "}
          <select
            className="input rounded-md border bg-background p-2"
            value={team}
            onChange={(e) => {
              page(0);
              choose(e.target.value);
            }}
          >
            <option value="">
              {ar ? "كل الفرق والمساحات المشتركة" : "All teams and shared houses"}
            </option>
            {team && !data.teams.includes(team) && <option value={team}>{team}</option>}
            {data.teams.map((name) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <HistoryTable
        data={data}
        offset={offset}
        page={page}
        ar={ar}
        link={(id, title) => (
          <Link to="/auction-houses/task/$taskId" params={{ taskId: id }}>
            {title}
          </Link>
        )}
      />
    </div>
  );
}
