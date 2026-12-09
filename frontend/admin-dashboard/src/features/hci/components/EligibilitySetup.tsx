import { useState } from "react";
import { DepartmentPicker } from "./DepartmentPicker";
import { Field, Notice, Panel } from "./HostParts";
import { HciAsyncView } from "./parts";
import { asStableLoad } from "../queries/data";
import { useDeliveryActions, useEligibility } from "../queries/delivery";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useCatalogOptions } from "../queries/governance";
import type { TrackDefinition } from "../model/governance";
import type { DepartmentEligibility } from "../model/delivery";

export function EligibilitySetup() {
  const [department, setDepartment] = useState({ id: "", name: "" });
  const query = useEligibility(department.id);
  const catalog = useCatalogOptions("hci.departments.view");
  return (
    <Panel title="Department assessment tracks">
      <p>
        Enable additional technical exams only for explicitly approved AI departments. Job titles
        never select a track automatically.
      </p>
      <DepartmentPicker
        value={department.id}
        name={department.name}
        activeOnly
        onChange={(id, name) => setDepartment({ id, name })}
      />
      {department.id && (
        <HciAsyncView result={asStableLoad(query)} subject="department eligibility">
          {(value) => (
            <HciAsyncView result={asStableLoad(catalog)} subject="specialization catalog">
              {(options) => (
                <PolicyForm
                  key={department.id}
                  original={value}
                  tracks={options.configuration.specializations}
                />
              )}
            </HciAsyncView>
          )}
        </HciAsyncView>
      )}
    </Panel>
  );
}
function PolicyForm({
  original,
  tracks,
}: {
  original: DepartmentEligibility;
  tracks: TrackDefinition[];
}) {
  const specializationOptions = tracks.map((row) => ({ value: row.id, label: row.label }));
  const [base, setBase] = useState(original);
  const [selected, setSelected] = useState(original.specializations);
  const [reference, setReference] = useState(original.approval_reference);
  const [stacksText, setStacksText] = useState(
    Object.fromEntries(
      Object.entries(original.stacks).map(([key, values]) => [key, values.join(", ")]),
    ),
  );
  const stacks = Object.fromEntries(
    Object.entries(stacksText).map(([key, value]) => [
      key,
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ]),
  );
  const actions = useDeliveryActions();
  const operation = useOperation();
  useUnsavedChanges(
    JSON.stringify(base.specializations) !== JSON.stringify(selected) ||
      base.approval_reference !== reference ||
      JSON.stringify(base.stacks) !== JSON.stringify(stacks),
  );
  return (
    <form
      className="hci-form"
      onSubmit={(e) => {
        e.preventDefault();
        void operation.run(
          () =>
            actions.saveEligibility({
              ...base,
              specializations: selected,
              stacks: Object.fromEntries(
                selected.filter((key) => stacks[key]?.length).map((key) => [key, stacks[key]]),
              ),
              technical_enabled: selected.length > 0,
              approval_reference: reference,
            }),
          (value) => setBase(value),
        );
      }}
    >
      <fieldset>
        <legend>Approved specializations</legend>
        {specializationOptions.map((option) => (
          <label className="hci-check" key={option.value}>
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              disabled={operation.busy}
              onChange={(e) =>
                setSelected((old) =>
                  e.target.checked
                    ? [...old, option.value]
                    : old.filter((value) => value !== option.value),
                )
              }
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      <Field label="Eligibility approval reference">
        <input
          className="hci-input"
          required
          maxLength={1000}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>
      {selected.map((key) => (
        <Field
          key={key}
          label={`Approved ${specializationOptions.find((option) => option.value === key)?.label} stacks (comma separated)`}
        >
          <input
            className="hci-input"
            value={stacksText[key] ?? ""}
            onChange={(e) => setStacksText((old) => ({ ...old, [key]: e.target.value }))}
          />
        </Field>
      ))}
      <Notice state={operation.state} />
      <button className="hci-button" disabled={operation.busy}>
        Save department eligibility
      </button>
    </form>
  );
}
