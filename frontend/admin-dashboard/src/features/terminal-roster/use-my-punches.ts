import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { cairoDate } from "./model/punches";
import { readMyPunches } from "./my-punch-api";

export function useMyPunches(token: string, employeeId: string, enabled = true) {
  const [today, setToday] = useState(cairoDate);
  const [period, setPeriod] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  useEffect(() => {
    const update = () => setToday(cairoDate());
    const interval = setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", update);
    };
  }, []);
  const selected = period ?? today;
  const current = today.startsWith(selected);
  const query = useQuery({
    enabled,
    queryKey: [
      "employee-portal",
      jwtSubjectScopeKey(token, employeeId),
      "fingerprints",
      employeeId,
      selected,
      page,
    ],
    queryFn: ({ signal }) => readMyPunches(token, selected, page, signal),
    gcTime: 0,
    staleTime: 30_000,
    retry: false,
    refetchInterval: current && page === 1 ? 60_000 : false,
    refetchIntervalInBackground: false,
  });
  return {
    query,
    selected,
    today,
    page,
    setPage,
    go: (value: string) => {
      setPage(1);
      setPeriod(value === today ? null : value);
    },
  };
}
