import { createFileRoute } from "@tanstack/react-router";
import { Moon, RotateCcw, Sun } from "lucide-react";
import { toast } from "sonner";

import { useHc } from "@/components/hc/store";
import { PageHeader } from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { pageHead } from "@/lib/hc/head";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/settings")({
  head: () => pageHead("Settings", "Appearance and sample-data controls for the design preview."),
  component: SettingsPage,
});

const LIMITS = [
  "All people, photos, questions, scores and dates are fictional sample records.",
  "Changes you make are preview changes held in this browser tab and are cleared on reload.",
  "Nothing is sent, stored on a server, or assigned to a real person.",
  "Question content is illustrative and awaits a reviewed source; thresholds are examples, not approved rules.",
  "Tracker values are fixed illustrations. No device is connected or recording.",
];

function SettingsPage() {
  const { theme, setTheme, dispatch, state } = useHc();
  const previewRecords = state.assignments.filter((a) => a.previewCreated).length;
  const drafts = state.assessments.filter((a) => a.versions.length > 1).length;

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Controls for this design preview." />

      <section aria-labelledby="appearance" className="surface p-5 sm:p-6">
        <h2 id="appearance" className="text-[1.3125rem] font-bold">
          Appearance
        </h2>
        <div
          role="radiogroup"
          aria-labelledby="appearance"
          className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3"
        >
          {(
            [
              { value: "light", label: "Light", icon: Sun },
              { value: "dark", label: "Dark", icon: Moon },
            ] as const
          ).map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={theme === o.value}
              onClick={() => setTheme(o.value)}
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 font-semibold transition-colors duration-150",
                theme === o.value
                  ? "border-primary bg-secondary text-secondary-foreground"
                  : "border-input hover:bg-muted/60",
              )}
            >
              <o.icon aria-hidden="true" className="size-5" />
              {o.label}
              {theme === o.value ? (
                <span className="ml-auto text-sm font-normal">Selected</span>
              ) : null}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="sample" className="surface p-5 sm:p-6">
        <h2 id="sample" className="text-[1.3125rem] font-bold">
          Sample data
        </h2>
        <p className="mt-1 text-muted-foreground tnum">
          {previewRecords === 0 && drafts === 0
            ? "No preview changes have been made in this tab."
            : `This tab holds ${previewRecords} preview assignment${previewRecords === 1 ? "" : "s"} and ${drafts} local draft${drafts === 1 ? "" : "s"}.`}
        </p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            dispatch({ type: "reset" });
            toast.success("Sample data reset", {
              description: "Preview assignments and local drafts were removed.",
            });
          }}
        >
          <RotateCcw aria-hidden="true" />
          Reset sample data
        </Button>
      </section>

      <section aria-labelledby="about" className="surface p-5 sm:p-6">
        <h2 id="about" className="text-[1.3125rem] font-bold">
          About this preview
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 marker:text-muted-foreground">
          {LIMITS.map((l) => (
            <li key={l} className="max-w-[65ch]">
              {l}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
