import { createFileRoute } from "@tanstack/react-router";
import { InstrumentPage } from "@/features/hci/components/ContentPages";
export const Route = createFileRoute("/_workspace/hci/content/instruments/$instrumentId")({
  component: Page,
});
function Page() {
  const { instrumentId } = Route.useParams();
  return <InstrumentPage instrumentId={instrumentId} />;
}
