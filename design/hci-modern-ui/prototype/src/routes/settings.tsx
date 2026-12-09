import { createFileRoute } from "@tanstack/react-router";
import { DatabaseZap, Moon, RotateCcw, Sun } from "lucide-react";
import { toast } from "sonner";

import { useHc } from "@/components/hc/store";
import { Field, PageHeader } from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { pageHead } from "@/lib/hc/head";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/settings")({
  head: () => pageHead("Settings", "Appearance and sample-data controls for the design preview."),
  component: SettingsPage,
});

const LIMITS = [
  "All people, photos, questions, scores and dates are fictional sample records.",
  "A photo you choose stays in this browser tab's memory. It is not uploaded, stored or exported.",
  "Changes you make are preview changes held in this browser tab and are cleared on reload.",
  "Nothing is sent, stored on a server, or assigned to a real person.",
  "Question content is illustrative and awaits a reviewed source; thresholds are examples, not approved rules.",
  "Tracker values are fixed illustrations. No device is connected or recording.",
];

function SettingsPage() {
  const { theme, setTheme, dispatch, state } = useHc();
  const previewRecords = state.assignments.filter((a) => a.previewCreated).length;
  const exampleRecords = state.assignments.length - previewRecords;
  const addedPeople = state.employees.filter((e) => e.previewCreated).length;
  const drafts = state.assessments.filter((a) => a.versions.length > 1).length;

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Controls for this design preview." />

      <section aria-labelledby="appearance" className="surface p-[min(1.25rem,5vw)] sm:p-6">
        <h2 id="appearance" className="text-[1.3125rem] font-bold">
          Appearance
        </h2>
        <div
          role="radiogroup"
          aria-labelledby="appearance"
          className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3"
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

      <section aria-labelledby="sample" className="surface p-[min(1.25rem,5vw)] sm:p-6">
        <h2 id="sample" className="text-[1.3125rem] font-bold">
          Sample data
        </h2>
        <p className="mt-1 max-w-[65ch] text-muted-foreground">
          The preview starts with the sample roster and the assessment library, and no assignments.
          Assignments exist only when you create them, or when you load the optional examples below.
        </p>
        <dl
          className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-6 gap-y-3"
          data-testid="sample-counts"
        >
          <Field label="Assignments you created" value={previewRecords} />
          <Field
            label="Example assignments"
            value={state.examplesLoaded ? exampleRecords : "Not loaded"}
          />
          <Field label="Employees you added" value={addedPeople} />
          <Field label="Local drafts" value={drafts} />
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-auto min-h-11 max-w-full whitespace-normal py-2"
            disabled={state.examplesLoaded}
            onClick={() => {
              dispatch({ type: "loadExamples" });
              toast.success("Example results loaded", {
                description:
                  "Fictional example assignments and results were added for the sample roster only.",
              });
            }}
          >
            <DatabaseZap aria-hidden="true" />
            {state.examplesLoaded ? "Example results loaded" : "Load example results"}
          </Button>
          <Button
            variant="outline"
            className="h-auto min-h-11 max-w-full whitespace-normal py-2"
            onClick={() => {
              dispatch({ type: "reset" });
              toast.success("Preview reset", {
                description:
                  "Back to the sample roster with no assignments. Added employees, photos and drafts were removed.",
              });
            }}
          >
            <RotateCcw aria-hidden="true" />
            Reset to clean preview
          </Button>
        </div>
        <p className="mt-3 max-w-[65ch] text-sm text-muted-foreground">
          Example results are optional demonstration records. They are never loaded on startup and
          never given to an employee you add. Reset only clears this preview; no real or historical
          record is touched.
        </p>
      </section>

      <section aria-labelledby="about" className="surface p-[min(1.25rem,5vw)] sm:p-6">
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
