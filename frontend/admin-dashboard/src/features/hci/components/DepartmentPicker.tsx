import { useId, useState } from "react";
import { asLoad, paging, useDepartment, useDepartments } from "../queries/data";
import { HciAsyncView, HciPager } from "./parts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function DepartmentPicker({
  value,
  name,
  onChange,
  activeOnly = false,
  disabled = false,
  allowUnassigned = false,
  emptyLabel = "Not selected",
}: {
  value: string;
  name?: string | null;
  onChange: (id: string, name: string) => void;
  activeOnly?: boolean;
  disabled?: boolean;
  allowUnassigned?: boolean;
  emptyLabel?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const selected = useDepartment(value, Boolean(value && value !== "unassigned" && !name));
  const query = useDepartments(
    { page, page_size: 25, search, active: activeOnly ? true : undefined },
    open,
  );
  const chosen =
    name ||
    selected.data?.name ||
    (value === "unassigned" ? "Without a department" : value ? "Selected department" : emptyLabel);
  function choose(next: string, label: string) {
    onChange(next, label);
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div
        className="hci-field hci-picker"
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Enter" && event.target instanceof HTMLInputElement)
            event.preventDefault();
        }}
      >
        <span id={`${id}-label`}>Department</span>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="hci-button"
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-value`}
            aria-expanded={open}
            aria-controls={`${id}-options`}
          >
            <bdi id={`${id}-value`}>{chosen}</bdi>
          </button>
        </PopoverTrigger>
        {open ? (
          <PopoverContent
            id={`${id}-options`}
            className="hci kh-design hci-picker-overlay hci-picker-options"
            align="start"
            role="dialog"
            aria-label="Choose a department"
          >
            <label className="hci-field">
              Search departments
              <input
                autoFocus
                className="hci-input"
                type="search"
                value={search}
                maxLength={120}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <button type="button" className="hci-button" onClick={() => choose("", "")}>
              {emptyLabel}
            </button>
            {allowUnassigned ? (
              <button
                type="button"
                className="hci-button"
                onClick={() => choose("unassigned", "Without a department")}
              >
                Without a department
              </button>
            ) : null}
            <HciAsyncView result={asLoad(query)} subject="departments">
              {(result) => (
                <ul className="hci-picker-list">
                  {result.data.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="hci-button"
                        aria-pressed={row.id === value}
                        onClick={() => choose(row.id, row.name)}
                      >
                        <bdi>{row.name}</bdi>
                        {!row.is_active ? " (archived)" : ""}
                      </button>
                    </li>
                  ))}
                  {result.data.length === 0 ? <li>No matching departments.</li> : null}
                </ul>
              )}
            </HciAsyncView>
            <HciPager
              label="Department choices"
              disabled={query.isPending || query.isError}
              paging={paging(query.data?.meta, page, setPage)}
            />
            <button type="button" className="hci-button" onClick={() => setOpen(false)}>
              Close choices
            </button>
          </PopoverContent>
        ) : null}
      </div>
    </Popover>
  );
}
