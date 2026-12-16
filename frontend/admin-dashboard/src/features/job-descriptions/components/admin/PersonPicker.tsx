// Spec 022: a searchable picker (attach an Unassigned record, choose who an
// imported record belongs to). Groups of options, each with an optional
// second line (team, job title, status) so people with the same name can be
// told apart. Filtering is local and bounded to the first 60 matches.
import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/admin/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

export type PickerOption = { value: string; label: string; hint?: string | null };
export type PickerGroup = { label?: string; options: PickerOption[] };

const LIMIT = 60;

export function PersonPicker({
  id,
  value,
  groups,
  onChange,
  placeholder,
  searchLabel,
  empty,
  invalid,
  describedBy,
  labelledBy,
  dir,
  lang,
  className,
}: {
  id: string;
  value: string | null;
  groups: PickerGroup[];
  onChange: (value: string) => void;
  /** Trigger text when nothing is chosen. */
  placeholder: string;
  searchLabel: string;
  empty: string;
  invalid?: boolean;
  describedBy?: string;
  labelledBy?: string;
  dir: "ltr" | "rtl";
  lang: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const selected = useMemo(
    () => groups.flatMap((group) => group.options).find((option) => option.value === value),
    [groups, value],
  );
  const needle = text.trim().toLocaleLowerCase();
  const shown = useMemo(() => {
    let left = LIMIT;
    return groups
      .map((group) => {
        const options = group.options.filter(
          (option) =>
            !needle ||
            option.label.toLocaleLowerCase().includes(needle) ||
            (option.hint ?? "").toLocaleLowerCase().includes(needle),
        );
        const taken = options.slice(0, Math.max(0, left));
        left -= taken.length;
        return { ...group, options: taken };
      })
      .filter((group) => group.options.length > 0);
  }, [groups, needle]);
  const label = selected?.label ?? placeholder;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setText("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-labelledby={labelledBy ? `${labelledBy} ${id}` : undefined}
          className={className ? `jd-combo ${className}` : "jd-combo"}
          data-empty={!selected || undefined}
        >
          <span className="jd-trunc" dir="auto">
            {label}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start" dir={dir} lang={lang}>
        <Command shouldFilter={false}>
          <CommandInput
            value={text}
            onValueChange={setText}
            placeholder={searchLabel}
            aria-label={searchLabel}
          />
          <CommandList className="max-h-72">
            <CommandEmpty>{empty}</CommandEmpty>
            {shown.map((group, index) => (
              <CommandGroup key={group.label ?? index} heading={group.label}>
                {group.options.map((option) => (
                  <CommandItem
                    key={`${group.label ?? index}-${option.value}`}
                    value={`${group.label ?? index}-${option.value}`}
                    onSelect={() => {
                      onChange(option.value);
                      setOpen(false);
                      setText("");
                    }}
                  >
                    <Check
                      className="h-4 w-4 shrink-0"
                      style={{ opacity: option.value === value ? 1 : 0 }}
                      aria-hidden="true"
                    />
                    <span className="jd-pick">
                      <span className="jd-pick-name" dir="auto">
                        {option.label}
                      </span>
                      {option.hint ? (
                        <span className="jd-pick-hint" dir="auto">
                          {option.hint}
                        </span>
                      ) : null}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
