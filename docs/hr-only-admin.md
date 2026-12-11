# HR-only administration

The owner postponed the HCI administration workspace on 2026-12-11. Build this
change from `b3a558e` (the latest main at the time), preserving the later tracking,
storage, screenshot-history, employee handoff and shared HR profile fixes.

## Current behavior

- Admin entry and sign-in open the HR dashboard directly. Accounts without
  dashboard permission default to their own profile; explicit HR deep links
  still require their original permissions.
- `/workspace` and every registered `/hci` route redirect to the HR entry before
  any HCI component mounts or requests data. Login return parameters cannot
  reopen a retired HCI page.
- The HR sidebar and professional profile no longer link to HCI. The professional
  profile, its saved values, bounded team picker and edit protections remain.
- Desktop tracking code, attendance calculations and installer versions are
  unchanged. Employee portal routes and existing participant assessment delivery
  remain unchanged: this change only postpones the administrative workspace.

## Preservation and recovery

No database downgrade, data deletion, environment change or production deployment
is part of this change. All HCI schema migrations, backend services, media backup
support and source components remain available. Existing HCI API permissions and
retention obligations still apply; this is an admin UI withdrawal, not API shutdown.
The previous HCI admin interface can be recovered from the parent Git history.
The local `archive/hci-admin-20261211` branch also preserves that baseline.

The original development checkout and its uncommitted changes were preserved;
implementation was performed in a separate `fix/hr-only-admin` worktree.

## Verification scope

The active workspace browser scenarios now check HR entry, old bookmarks,
restricted accounts, session recovery and both admin/employee sign-in routes.
The HR professional-profile and employee participant browser scenarios stay active.

The old admin HCI browser scenarios are preserved in `e2e/deferred-hci/`, outside
the active Playwright projects. Their 13 named release contracts are reported as
`deferred`, with no successful variant count. They are not silently passed.
Backend HCI tests, participant consent/autosave, HR/tracker tests, source fingerprint
checks and the requirement for a complete all-suite report before deployment stay
mandatory. Re-enabling HCI administration requires restoring its UI scenarios and
contracts before publication.
