// Loading, failed and stale states in the admin's language. A failed read never
// looks like an empty list.
import type { UseQueryResult } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/admin/button";
import type { AssignStrings } from "../../../i18n/questionnaires-assign-en";
import { failureText } from "./strings";

export function LoadError({
  t,
  error,
  subject,
  retry,
  stale = false,
}: {
  t: AssignStrings;
  error: unknown;
  subject: string;
  retry: () => void;
  stale?: boolean;
}) {
  return (
    <div
      role="alert"
      className="my-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
    >
      <p className="font-medium">{stale ? t.loadStale(subject) : t.loadFailed(subject)}</p>
      <p className="mt-1 text-muted-foreground">{failureText(t, error, t.noAnswer)}</p>
      <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
        <RefreshCw className="h-4 w-4" /> {t.tryAgain}
      </Button>
    </div>
  );
}

export function LoadState<T>({
  t,
  query,
  subject,
  children,
}: {
  t: AssignStrings;
  query: UseQueryResult<T>;
  subject: string;
  children: (data: T) => ReactNode;
}) {
  const note = query.isError ? (
    <LoadError
      t={t}
      error={query.error}
      subject={subject}
      retry={() => void query.refetch()}
      stale={query.data !== undefined}
    />
  ) : null;
  if (query.data === undefined)
    return (
      note ?? (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          {t.loading}
        </p>
      )
    );
  return (
    <>
      {note}
      {children(query.data)}
    </>
  );
}
