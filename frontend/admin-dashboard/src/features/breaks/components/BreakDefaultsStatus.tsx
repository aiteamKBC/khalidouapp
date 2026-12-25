import { Button } from "@/components/admin/button";

export function BreakDefaultsStatus({ isError, retry }: { isError: boolean; retry: () => void }) {
  if (!isError) return <p role="status">Loading company breaks…</p>;
  return (
    <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
      Could not load company breaks.
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}
