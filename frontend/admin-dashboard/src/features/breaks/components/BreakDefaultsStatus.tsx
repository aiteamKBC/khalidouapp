import { useAdminText } from "@/i18n/admin-text";
import { Button } from "@/components/admin/button";

export function BreakDefaultsStatus({ isError, retry }: { isError: boolean; retry: () => void }) {
  const tx = useAdminText();
  if (!isError) return <p role="status">{tx("Loading company breaks…")}</p>;
  return (
    <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
      {tx("Could not load company breaks.")}
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        {tx("Retry")}
      </Button>
    </div>
  );
}
