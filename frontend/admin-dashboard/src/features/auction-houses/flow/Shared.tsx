import type { ReactNode } from "react";
export function Status({ error, loading }: { error: unknown; loading?: boolean }) {
  if (error)
    return (
      <p className="wf-error" role="alert">
        {error instanceof Error ? error.message : "Could not load this view. Refresh to retry."}
      </p>
    );
  return loading ? <p role="status">Loading…</p> : null;
}
export function PageControls({
  offset,
  set,
  more,
}: {
  offset: number;
  set: (x: number) => void;
  more?: boolean;
}) {
  return offset > 0 || more ? (
    <div className="wf-actions">
      <button type="button" disabled={!offset} onClick={() => set(Math.max(0, offset - 30))}>
        Previous
      </button>
      <button type="button" disabled={!more} onClick={() => set(offset + 30)}>
        Next
      </button>
    </div>
  ) : null;
}
export function RecordCard({
  title,
  state,
  children,
}: {
  title: string;
  state: string;
  children: ReactNode;
}) {
  return (
    <article>
      <div className="wf-title">
        <strong>{title}</strong>
        <span>{state.replaceAll("_", " ")}</span>
      </div>
      {children}
    </article>
  );
}
