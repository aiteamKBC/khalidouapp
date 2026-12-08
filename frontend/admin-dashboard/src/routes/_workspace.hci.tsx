import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { HciIntroduction } from "@/features/admin-workspaces/components/HciIntroduction";

export const Route = createFileRoute("/_workspace/hci")({
  component: () => (
    <HciIntroduction
      backLink={
        <Link to="/workspace" className="kh-back">
          <ArrowLeft size={15} aria-hidden="true" /> Back to workspaces
        </Link>
      }
    />
  ),
});
