"""Remove a company's old projects and tasks. From ``backend/``:

    python -m app.cli.remove_old_tasks --company "Exact name"

counts what would go and changes nothing. Add ``--confirm DELETE-OLD-TASKS`` to remove it, after a backup.
"""

import argparse
import sys
from collections.abc import Sequence

from sqlalchemy import Engine

from app.core.config import settings
from app.database.session import get_engine
from app.services import old_task_removal as removal
from app.services.auction_files import TASK_FILES, private_root

CONFIRM_WORD = "DELETE-OLD-TASKS"
DONE, FAILED, REFUSED = 0, 1, 2


def _table(title: str, counts: dict[str, int], *, more: dict[str, int] | None = None) -> None:
    print(f"\n{title}")
    named = {removal.LABELS[table]: count for table, count in counts.items()}
    for label, count in (named | (more or {})).items():
        print(f"  {count:>9,}  {label}")


def _refused(reasons: Sequence[str]) -> int:
    print("\nREFUSED. Nothing was changed.")
    for reason in reasons:
        print(f"\n{reason}")
    return REFUSED


def _preview(engine: Engine, company: str, houses_on: bool) -> int:
    plan = removal.preview(engine, company, houses_on=houses_on)
    print("Dry run: this only counts, and changes nothing.")
    if plan.nothing_left:
        print("\nNothing left to remove.")
        return DONE
    _table("Would be deleted:", plan.deleted)
    _table("Would stay, without the link to the old task or project:", plan.unlinked)
    _table("Never deleted. Any of these stops the removal:", {}, more={"old point entries": plan.point_entries})
    print(
        f"\nFiles of these attachments found on disk: {removal.files_on_disk(plan.files):,}"
        f" of {len(plan.files):,}\n  in {private_root(TASK_FILES)}"
    )
    if plan.refusals:
        return _refused(plan.refusals)
    print(
        "\nNothing forbids the removal. It cannot be undone, so make a backup first. To remove all of this:"
        f'\n  python -m app.cli.remove_old_tasks --company "{company}" --confirm {CONFIRM_WORD}'
    )
    return DONE


def _remove(engine: Engine, company: str, houses_on: bool) -> int:
    if removal.preview(engine, company, houses_on=houses_on).nothing_left:
        print("\nNothing left to remove.")
        return DONE
    print("Removing. This can take a few minutes; do not close the window.", flush=True)
    done = removal.remove(engine, company, houses_on=houses_on)
    _table("Deleted:", done.deleted)
    _table("Kept, without the link to the old task or project:", done.unlinked)
    print(
        "\nChecked before saving: this removal added, changed or deleted no other row in the database. That"
        "\nincludes attendance, corrections, time adjustments, pay, house tasks and points."
        "\nSaved.",
        flush=True,
    )
    files = removal.remove_files(engine, done.files)
    print(f"\nAttachment files deleted from disk: {files.removed:,}")
    if files.missing:
        print(f"  already gone: {files.missing:,}")
    if files.kept:
        print(f"  kept, because another task uses the same file: {files.kept:,}")
    if files.failed:
        print(
            f"\nFiles that could not be deleted: {len(files.failed):,}. The removal itself is complete, and"
            "\nnothing shows these files any more. Delete them by hand:"
        )
        for line in files.failed:
            print(f"  - {line}")
    return DONE


def main(arguments: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.remove_old_tasks",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        # Half a word must never be taken for a whole one here.
        allow_abbrev=False,
    )
    parser.add_argument("--company", help="the exact name of the company")
    parser.add_argument("--confirm", metavar="WORD", help=f"{CONFIRM_WORD} to really remove")
    chosen = parser.parse_args(arguments)

    engine = get_engine()
    print(f"Database: {engine.url.database} on {engine.url.host}")
    if engine.dialect.name != "postgresql":
        return _refused(["This command only works on PostgreSQL."])
    if chosen.confirm is not None and chosen.confirm != CONFIRM_WORD:
        return _refused([f"The word after --confirm must be exactly {CONFIRM_WORD}."])
    if not chosen.company:
        return _refused(['Name the company:  --company "Exact name"'])
    print(f"Company: {chosen.company}")
    run = _preview if chosen.confirm is None else _remove
    try:
        return run(engine, chosen.company, settings.auction_houses_enabled)
    except removal.OutcomeUnknown:
        print(
            "\nThe connection was lost while saving. Either everything was removed or nothing was. Run the"
            "\ncommand again without --confirm: it says which. No file was deleted from disk."
        )
        return FAILED
    except removal.RemovalStopped as stopped:
        return _refused([str(stopped)])


if __name__ == "__main__":
    # A name in Arabic must not stop the command on a terminal that cannot show it.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
