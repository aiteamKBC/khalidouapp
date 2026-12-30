"""Read-only Excel export of submitted open-track questionnaire answers.

Run by hand from ``backend/`` with the service's own Python and environment.
The workbook holds named, confidential answers: keep it outside the repository.
The console shows counts only, never an answer, a score or a setting.

Exit codes: 0 = complete, 1 = nothing written (bad arguments or a failure),
2 = written, but some attempts could not be read (see the "Errors" sheet).
"""

from __future__ import annotations

import argparse
import os
import sys
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo

CAIRO = ZoneInfo("Africa/Cairo")
EXCLUDED_KINDS = ("staff_survey", "exam")
BATCH = 100
CONFIDENTIAL = (
    "Confidential: named employee answers. HR and general administrators only."
)
PERSON_COLUMNS = ["Employee name", "Employee code", "Primary team", "Job title"]
ATTEMPT_COLUMNS = PERSON_COLUMNS + [
    "Test code",
    "Test title",
    "Attempt number",
    "Submitted at (Africa/Cairo)",
    "Language taken",
]
ANSWER_COLUMNS = ATTEMPT_COLUMNS + [
    "Question ID",
    "Section",
    "Question text (English)",
    "Raw answer",
    "Reverse-scored",
    "Scored value",
]
SCORE_COLUMNS = ATTEMPT_COLUMNS + [
    "Dimension",
    "Score",
    "Valid answers",
    "N/A or blank answers",
]
COVERAGE_COLUMNS = [
    "Test code",
    "Test title",
    "Assigned (all time)",
    "Started (all time)",
    "Submitted (all time)",
    "Submitted in date range",
]


class ExportError(Exception):
    """A problem whose message is safe to print."""


class Parser(argparse.ArgumentParser):
    def error(self, message):  # exit code 2 is reserved for unreadable attempts
        self.print_usage(sys.stderr)
        self.exit(1, f"{self.prog}: error: {message}\n")


def parse_args(argv):
    parser = Parser(description="Export submitted open-track questionnaire answers.")
    parser.add_argument("--since", required=True, type=date.fromisoformat, metavar="YYYY-MM-DD")
    parser.add_argument("--until", type=date.fromisoformat, metavar="YYYY-MM-DD", help="inclusive")
    parser.add_argument("--codes", default="", help="comma-separated test codes")
    parser.add_argument("--out", required=True, type=Path, help="must be outside the repository")
    args = parser.parse_args(argv)
    if args.until and args.until < args.since:
        parser.error("--until is before --since")
    args.codes = sorted({code.strip().upper() for code in args.codes.split(",") if code.strip()})
    return args


def check_output(path: Path) -> Path:
    import app

    # The script may be run from a copy outside the repository, so the root is
    # taken from the imported application as well as from this file.
    roots = {Path(app.__file__).resolve().parents[2]}
    here = Path(__file__).resolve()
    if here.parent.name == "scripts" and here.parents[1].name == "backend":
        roots.add(here.parents[2])
    target = path.expanduser().resolve()
    if any(target.is_relative_to(root) for root in roots):
        raise ExportError("--out must be outside the repository.")
    if target.suffix.lower() != ".xlsx":
        raise ExportError("--out must end in .xlsx.")
    if not target.parent.is_dir():
        raise ExportError("The --out folder does not exist.")
    if target.exists():
        raise ExportError("The --out file already exists; choose a new name.")
    return target


def make_read_only(db):
    from sqlalchemy import text

    if db.get_bind().dialect.name == "sqlite":  # local tests only
        db.execute(text("PRAGMA query_only = ON"))
        return
    db.execute(text("SET TRANSACTION READ ONLY"))
    if db.scalar(text("SHOW transaction_read_only")) != "on":
        raise ExportError("The database transaction is not read-only.")


def end_read_only(db):
    from sqlalchemy import text

    db.expunge_all()
    db.rollback()
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("PRAGMA query_only = OFF"))
        db.rollback()


def load(db, args):
    """Every read, in one read-only transaction. Nothing is decrypted here."""
    from sqlalchemy import func, select
    from sqlalchemy.orm import undefer

    from app.models import Employee, Team
    from app.models.hci_content import HciContentVersion, HciInstrument
    from app.models.hci_delivery import HciAssignment, HciCampaign
    from app.services.assessment_exams import non_staff_ids
    from app.services.employee_profiles import resolved_team_expression

    lower = datetime.combine(args.since, time.min, CAIRO).astimezone(UTC)
    upper = (
        datetime.combine(args.until + timedelta(days=1), time.min, CAIRO).astimezone(UTC)
        if args.until
        else None
    )
    in_range = HciAssignment.submitted_at >= lower
    if upper is not None:
        in_range &= HciAssignment.submitted_at < upper
    submitted = HciAssignment.status == "submitted"

    def scoped(query):
        query = (
            query.select_from(HciAssignment)
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
            .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
            .join(Employee, Employee.id == HciAssignment.employee_id)
            .where(
                HciAssignment.track == "open",
                HciInstrument.assessment_kind.not_in(EXCLUDED_KINDS),
                HciAssignment.company_id == HciCampaign.company_id,
                HciAssignment.company_id == HciInstrument.company_id,
                HciAssignment.company_id == Employee.company_id,
                Employee.id.not_in(non_staff_ids(Employee.company_id)),
            )
        )
        return query.where(HciInstrument.code.in_(args.codes)) if args.codes else query

    # A campaign (not a test) still classified "anonymous" was never converted to
    # a named one. HR screens hide those answers, so they are counted, not read.
    named = HciCampaign.classification != "anonymous"
    kept = Employee.status != "deleted"

    companies = set(db.scalars(scoped(select(HciAssignment.company_id)).distinct()))
    if len(companies) > 1:
        raise ExportError("The selected tests belong to more than one company.")

    coverage = db.execute(
        scoped(
            select(
                HciInstrument.code,
                HciInstrument.title,
                func.count(HciAssignment.id),
                func.count(HciAssignment.started_at),
                func.count(HciAssignment.id).filter(submitted),
                func.count(HciAssignment.id).filter(submitted, in_range),
            )
        )
        .where(named, kept)
        .group_by(HciInstrument.id, HciInstrument.code, HciInstrument.title)
        .order_by(HciInstrument.code)
    ).all()
    missing = set(args.codes) - {row[0] for row in coverage}
    if missing:
        raise ExportError(
            f"No open-track questionnaire assignments for: {', '.join(sorted(missing))}"
        )

    skipped = {
        "deleted": db.scalar(
            scoped(select(func.count())).where(submitted, in_range, named, ~kept)
        ),
        "anonymous": db.scalar(scoped(select(func.count())).where(submitted, in_range, ~named)),
    }
    team = select(Team.name).where(Team.id == resolved_team_expression()).scalar_subquery()
    heads = db.execute(
        scoped(
            select(
                HciAssignment.id,
                Employee.id.label("employee_id"),
                Employee.name,
                Employee.employee_code,
                team.label("team"),
                Employee.job_title,
                HciInstrument.id.label("instrument_id"),
                HciInstrument.code,
                HciInstrument.title,
            )
        )
        .where(submitted, in_range, named, kept)
        .order_by(
            func.lower(Employee.name),
            Employee.id,
            HciInstrument.code,
            HciAssignment.submitted_at,
            HciAssignment.id,
        )
    ).all()
    attempts = {}
    for start in range(0, len(heads), BATCH):
        ids = [head.id for head in heads[start : start + BATCH]]
        for row in db.scalars(
            select(HciAssignment)
            .options(
                undefer(HciAssignment.encrypted_form),
                undefer(HciAssignment.encrypted_answers),
                undefer(HciAssignment.encrypted_result),
            )
            .where(HciAssignment.id.in_(ids))
        ):
            attempts[row.id] = row
    return coverage, skipped, [(head, attempts[head.id]) for head in heads]


def raw_answer(value):
    from app.domain.hci.scoring import NOT_APPLICABLE

    return "N/A" if value == NOT_APPLICABLE else value


def scored_answer(item, answers, rules):
    """(reverse-scored, scored value) of one question, from the app's own scorer."""
    from app.domain.hci.scoring import NOT_APPLICABLE, score_dimensions

    key = item["original_id"]
    dimensions = [row for row in rules.get("dimensions", []) if key in row["item_ids"]]
    reverse = any(key in row.get("reverse_ids", []) for row in dimensions)
    if answers.get(key) in (None, NOT_APPLICABLE):
        return reverse, None
    values = []
    for row in dimensions:
        single = {**row, "item_ids": [key]}
        score = score_dimensions([item], answers, {**rules, "dimensions": [single]})
        value = score["dimensions"][row["name"]]["score"]
        if value is not None and value not in values:
            values.append(value)
    if len(values) > 1:  # reversed in one dimension and not in another
        return reverse, " / ".join(f"{value:g}" for value in values)
    return reverse, values[0] if values else None


def read_attempt(attempt):
    """Decrypt one attempt with the application's functions."""
    from app.core.hci_private import unseal
    from app.services import assessment_results as results

    if not attempt.encrypted_answers or not attempt.encrypted_result:
        raise LookupError
    packet = results.packet_of(attempt)
    # Open-track answers are sealed as a plain {question id: answer} object, as
    # in hci_attempts.own_detail; results.answers_of is for the exam envelope.
    answers = unseal(attempt.encrypted_answers, attempt.company_id, attempt.id, "answers")
    dimensions = results.result_of(attempt)["dimensions"]
    questions = []
    for item in packet["items"]:
        reverse, scored = scored_answer(item, answers, packet["rules"])
        questions.append(
            [
                item["original_id"],
                item.get("section") or item.get("dimension") or "",
                item.get("prompt", ""),
                raw_answer(answers.get(item["original_id"])),
                "yes" if reverse else "no",
                scored,
            ]
        )
    # _open_sections is what the HR People tab shows (same order, first 30).
    scores = [
        [
            section["name"],
            section["score"],
            value["answered_count"],
            value["item_count"] - value["answered_count"],
        ]
        for section, value in zip(results._open_sections(attempt), dimensions.values())
    ]
    return questions, scores, max(0, len(dimensions) - len(scores))


def build(args, coverage, skipped, rows):
    from app.services.assessment_exams import utc

    answers, scores, errors, people, columns = [], [], [], {}, {}
    hidden_dimensions = 0
    latest = {}
    for head, attempt in rows:  # oldest first within one person and test
        latest[(head.employee_id, head.instrument_id)] = head.id
    for head, attempt in rows:
        person = [head.name, head.employee_code, head.team, head.job_title]
        wide = people.setdefault(head.employee_id, (person, {}))[1]
        try:
            questions, sections, hidden = read_attempt(attempt)
        except Exception as error:  # noqa: BLE001 - recorded by type, never by content
            errors.append([str(head.id), type(error).__name__])
            continue
        hidden_dimensions += hidden
        prefix = person + [
            head.code,
            head.title,
            attempt.attempt_number,
            utc(attempt.submitted_at).astimezone(CAIRO).replace(tzinfo=None, microsecond=0),
            attempt.language,
        ]
        answers.extend(prefix + question for question in questions)
        scores.extend(prefix + section for section in sections)
        if latest[(head.employee_id, head.instrument_id)] == head.id:
            for name, score, *_ in sections:
                column = (head.code, name)
                columns.setdefault(column, len(columns))
                wide[column] = score
    ordered = sorted(columns, key=lambda column: (column[0], columns[column]))
    wide_rows = [
        person + [values.get(column) for column in ordered] for person, values in people.values()
    ]
    counts = Counter(
        attempts=len(rows), answers=len(answers), scores=len(scores), people=len(people),
        errors=len(errors),
    )
    codes = [row[0] for row in coverage]
    notes = [
        ["Notice", CONFIDENTIAL],
        ["Submitted from", args.since.isoformat()],
        ["Submitted until", args.until.isoformat() if args.until else "no end date"],
        ["Date boundaries", "Whole days, Africa/Cairo"],
        ["Tests included", ", ".join(codes) or "none"],
        ["Generated at (Africa/Cairo)", datetime.now(CAIRO).strftime("%Y-%m-%d %H:%M:%S")],
        ["Submitted attempts found", counts["attempts"]],
        ["Rows on Answers", counts["answers"]],
        ["Rows on Scores", counts["scores"]],
        ["Rows on Wide", counts["people"]],
        ["Rows on Coverage", len(coverage)],
        ["Attempts that could not be read (Errors sheet)", counts["errors"]],
        ["Attempts left out: deleted employees", skipped["deleted"]],
        ["Attempts left out: campaign never converted from anonymous", skipped["anonymous"]],
        ["Dimensions left out: beyond the 30 the People tab shows", hidden_dimensions],
        [
            "Attempt number",
            "As stored. Each new campaign starts at 1, so tell repeats apart by submitted time.",
        ],
        ["Wide", "Latest submitted attempt per test in the date range. Blank = no score."],
        ["Coverage", "Counts assignments (one per person per campaign), not distinct people."],
    ]
    sheets = [
        ("Answers", ANSWER_COLUMNS, answers),
        ("Scores", SCORE_COLUMNS, scores),
        ("Wide", PERSON_COLUMNS + [f"{code}: {name}" for code, name in ordered], wide_rows),
        ("Coverage", COVERAGE_COLUMNS, [list(row) for row in coverage]),
        ("Notes", ["Item", "Value"], notes),
    ]
    if errors:
        sheets.append(("Errors", ["Assignment ID", "Error type"], errors))
    return sheets, counts


def workbook_bytes(sheets) -> bytes:
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    from openpyxl.styles import Alignment, Font
    from openpyxl.utils import get_column_letter

    plain, bold = Font(name="Arial", size=10), Font(name="Arial", size=10, bold=True)
    wrap = Alignment(wrap_text=True, vertical="top")
    book = Workbook(write_only=True)

    def cell(sheet, value, font, header=False):
        if isinstance(value, str):
            value = ILLEGAL_CHARACTERS_RE.sub("", value)
        output = WriteOnlyCell(sheet, value=value)
        if isinstance(value, str):
            output.data_type = "s"  # text starting with "=" never becomes a formula
        if isinstance(value, datetime):
            output.number_format = "yyyy-mm-dd hh:mm:ss"
        output.font = font
        if header:
            output.alignment = wrap
        return output

    for title, header, rows in sheets:
        sheet = book.create_sheet(title)
        sheet.freeze_panes = "A2"
        for index, name in enumerate(header, 1):
            wide = name in ("Question text (English)", "Value")
            sheet.column_dimensions[get_column_letter(index)].width = (
                80 if wide else max(14, min(40, len(name) + 4))
            )
        sheet.append([cell(sheet, name, bold, header=True) for name in header])
        for row in rows:
            sheet.append([cell(sheet, value, plain) for value in row])
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def write_private(target: Path, content: bytes):
    """Create the file readable by its owner only; never replace an existing one."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(target, flags, 0o600), "wb") as handle:
        handle.write(content)


def run(args) -> int:
    target = check_output(args.out)
    from app.database.session import get_sessionmaker

    db = get_sessionmaker()()
    try:
        try:
            make_read_only(db)
            loaded = load(db, args)
        finally:
            end_read_only(db)
    finally:
        db.close()
    sheets, counts = build(args, *loaded)
    write_private(target, workbook_bytes(sheets))
    print(
        f"Attempts: {counts['attempts']}, people: {counts['people']}, "
        f"answer rows: {counts['answers']}, score rows: {counts['scores']}, "
        f"unreadable attempts: {counts['errors']}"
    )
    return 2 if counts["errors"] else 0


def main(argv=None) -> int:
    args = parse_args(argv)
    try:
        return run(args)
    except ExportError as error:
        print(f"Export stopped: {error}", file=sys.stderr)
    except Exception as error:  # noqa: BLE001 - a message may quote settings or data
        print(f"Export failed: {type(error).__name__}. No file was completed.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
