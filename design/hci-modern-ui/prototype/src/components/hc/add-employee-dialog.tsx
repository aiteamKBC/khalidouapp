import { useNavigate } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  NAME_MAX,
  nextEmployeeId,
  TITLE_MAX,
  validateNewEmployee,
  type NewEmployeeInput,
} from "@/lib/hc/people";

import { useHc } from "./store";
import { inputClass, Pill } from "./ui";

const EMPTY: NewEmployeeInput = { name: "", jobTitle: "", departmentId: "", joinedOn: "" };

/** One form for both workspaces. It adds one shared preview employee and nothing else. */
export function AddEmployeeDialog() {
  const { state, dispatch, addEmployeeOpen, closeAddEmployee, addEmployeeReturnFocus } = useHc();
  const navigate = useNavigate();
  const uid = useId();
  const [input, setInput] = useState<NewEmployeeInput>(EMPTY);
  const [showErrors, setShowErrors] = useState(false);

  useEffect(() => {
    if (!addEmployeeOpen) return;
    setInput({ ...EMPTY, joinedOn: state.today });
    setShowErrors(false);
  }, [addEmployeeOpen, state.today]);

  const errors = validateNewEmployee(state, input);
  const set = (key: keyof NewEmployeeInput, value: string) =>
    setInput((prev) => ({ ...prev, [key]: value }));

  function submit() {
    const first = (["name", "jobTitle", "departmentId", "joinedOn"] as const).find(
      (k) => errors[k],
    );
    if (first) {
      setShowErrors(true);
      document.getElementById(`${uid}-${first}`)?.focus();
      return;
    }
    const id = nextEmployeeId(state);
    dispatch({ type: "addEmployee", input });
    // Move on to the new profile, so focus is not sent back to the opening button.
    addEmployeeReturnFocus.current = null;
    closeAddEmployee();
    toast.success("Preview employee added", {
      description: `${input.name.trim()} has no assessments and no tracker data. Nothing was assigned or sent.`,
    });
    void navigate({ to: "/employees/$employeeId", params: { employeeId: id } });
  }

  const field = (key: keyof NewEmployeeInput) => ({
    id: `${uid}-${key}`,
    "aria-invalid": showErrors && !!errors[key],
    "aria-describedby": showErrors && errors[key] ? `${uid}-${key}-error` : undefined,
  });
  const errorText = (key: keyof NewEmployeeInput) =>
    showErrors && errors[key] ? (
      <p
        id={`${uid}-${key}-error`}
        className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-destructive"
      >
        <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
        {errors[key]}
      </p>
    ) : null;

  return (
    <Dialog open={addEmployeeOpen} onOpenChange={(o) => !o && closeAddEmployee()}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          const target = addEmployeeReturnFocus.current;
          if (target?.isConnected) {
            e.preventDefault();
            target.focus();
          }
        }}
        className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-lg grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto rounded-2xl p-0 shadow-raised [&>button]:right-3 [&>button]:top-3 [&>button]:flex [&>button]:size-[min(2.75rem,max(44px,14vw))] [&>button]:items-center [&>button]:justify-center [&>button]:rounded-xl"
      >
        <div className="border-b border-border px-[min(1.25rem,5vw)] pb-4 pt-[calc(1rem+min(2.75rem,max(44px,14vw)))] sm:px-6 sm:pr-16 sm:pt-4">
          <DialogTitle className="text-[1.3125rem] font-bold break-normal hyphens-none">
            Add employee
          </DialogTitle>
          <DialogDescription className="text-[0.9375rem]">
            Adds one preview employee shared by Human Capital and HR Manager. No account is created
            and nothing is assigned.
          </DialogDescription>
        </div>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="space-y-4 px-[min(1.25rem,5vw)] py-5 sm:px-6">
            <div>
              <label htmlFor={`${uid}-name`} className="mb-1 block text-sm font-semibold">
                Full name
              </label>
              <input
                {...field("name")}
                type="text"
                autoComplete="off"
                maxLength={NAME_MAX}
                value={input.name}
                onChange={(e) => set("name", e.target.value)}
                className={inputClass}
              />
              {errorText("name")}
            </div>
            <div>
              <label htmlFor={`${uid}-jobTitle`} className="mb-1 block text-sm font-semibold">
                Job title
              </label>
              <input
                {...field("jobTitle")}
                type="text"
                autoComplete="off"
                maxLength={TITLE_MAX}
                value={input.jobTitle}
                onChange={(e) => set("jobTitle", e.target.value)}
                className={inputClass}
              />
              {errorText("jobTitle")}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-4">
              <div>
                <label htmlFor={`${uid}-departmentId`} className="mb-1 block text-sm font-semibold">
                  Department
                </label>
                <Select value={input.departmentId} onValueChange={(v) => set("departmentId", v)}>
                  <SelectTrigger
                    {...field("departmentId")}
                    className="h-11 rounded-xl border-input bg-card px-3 text-base shadow-none aria-[invalid=true]:border-destructive"
                  >
                    <SelectValue placeholder="Choose a department" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl shadow-raised">
                    {state.departments.map((d) => (
                      <SelectItem
                        key={d.id}
                        value={d.id}
                        className="min-h-11 rounded-lg text-[0.9375rem]"
                      >
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errorText("departmentId")}
              </div>
              <div>
                <label htmlFor={`${uid}-joinedOn`} className="mb-1 block text-sm font-semibold">
                  Date of joining
                </label>
                <input
                  {...field("joinedOn")}
                  type="date"
                  value={input.joinedOn}
                  onChange={(e) => set("joinedOn", e.target.value)}
                  className={inputClass}
                />
                {errorText("joinedOn")}
              </div>
            </div>
            <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
              The new person starts as a pilot participant, with no assessments, no photo and no
              tracker data. Specialization, stack and level stay unrecorded; they are never guessed
              from the job title.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-[min(1.25rem,5vw)] py-4 sm:px-6">
            <Pill tone="neutral">Preview change</Pill>
            <div className="flex min-w-0 max-w-full flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={closeAddEmployee}>
                Cancel
              </Button>
              <Button type="submit" className="h-auto min-h-11 max-w-full whitespace-normal py-2">
                Add preview employee
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
