import { createFileRoute } from "@tanstack/react-router";
import { ContentVersionPage } from "@/features/hci/components/VersionPage";
export const Route = createFileRoute("/_workspace/hci/content/$versionId")({ component: Page });
function Page() {
  const { versionId } = Route.useParams();
  return <ContentVersionPage versionId={versionId} />;
}
