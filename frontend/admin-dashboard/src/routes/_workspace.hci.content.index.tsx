import { createFileRoute } from "@tanstack/react-router";
import { ContentLibraryPage } from "@/features/hci/components/ContentPages";
export const Route = createFileRoute("/_workspace/hci/content/")({ component: ContentLibraryPage });
