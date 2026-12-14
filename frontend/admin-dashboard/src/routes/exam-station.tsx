import { createFileRoute, redirect } from "@tanstack/react-router";

// The exam page moved to /exam (spec 015). Old bookmarks keep working.
export const Route = createFileRoute("/exam-station")({
  beforeLoad: () => {
    throw redirect({ to: "/exam", replace: true });
  },
});
