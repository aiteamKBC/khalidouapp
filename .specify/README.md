# Optional Spec Kit scaffolding

These machine-neutral PowerShell helpers, templates and workflows were supplied
by Specify CLI **1.4.8**. Integration is **`none`**; no Codex/Lovable slash commands
or automatic agent integration are installed. Helpers use Python and Git. The
application has no runtime dependency on this directory.

Read [AGENTS.md](../AGENTS.md), [the handoff](../docs/teammate-handoff.md) and
[the spec index](../specs/README.md). The original HCI constitution was unratified;
[the planning reference](memory/constitution.md) does not override owner/repo
instructions. HCI administration remains deferred.

## Planning a feature

From the repository root, inspect the proposed path first:

```powershell
& ./.specify/scripts/powershell/create-new-feature.ps1 -Json -DryRun -ShortName your-feature 'Describe the feature'
```

Remove `-DryRun` to create the specification. The helper writes planning files
and a local feature pointer; it **does not create/switch a Git branch**. Create
the feature branch separately from current `origin/main`.

An explicit feature directory also works in a fresh checkout:

```powershell
$env:SPECIFY_FEATURE_DIRECTORY = (Resolve-Path './specs/001-admin-workspace-selector').Path
& ./.specify/scripts/powershell/check-prerequisites.ps1 -Json -RequireSpec -RequireTasks -IncludeTasks
```

This existing directory is a read-only verification example, not an instruction
to restart the retired workspace chooser. For new work, use its generated path
with `setup-plan.ps1` to create the plan if absent. `setup-tasks.ps1 -Json`
returns the resolved `TASKS_TEMPLATE_CONTENT`; it does not write `tasks.md`.
Use that template to create/complete the feature's task document deliberately,
preserving existing work. Replace placeholders with actual requirements and
independent acceptance cases.

`feature.json`, local integration packages/configuration and execution consent
are machine-local and stay out of commits. Reusable template placeholders are
intentional; completed feature documents must contain concrete decisions.

Workflow review gates apply when that optional workflow is explicitly invoked.
They add no permission/stop-before-editing policy to already authorized work.
Do not replace these helpers with downloaded executable content during routine work.

## Checks

Review helpers use only synthetic fixtures and temporary Git repositories:

```powershell
python -m unittest discover -s skills/kit-review/scripts -p 'test_*.py'
```

For scaffold changes, also run the prerequisite/dry-run commands above. Tooling CI
repeats these checks on Windows and Linux PowerShell. They do not execute the app,
validate scientific content or authorize deployment. Existing app CI and the
exact-source publication gate remain intact.
