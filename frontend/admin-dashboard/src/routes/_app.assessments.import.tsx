import { createFileRoute } from "@tanstack/react-router";
import { ImportPage } from "@/features/assessments/components/admin/ImportPage";

// Spec 013 L5/H6 import; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/import")({ component: ImportPage });
