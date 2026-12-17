"""Spec 013 — Excel/CSV and Word (KBC layout) import producing a draft plus problems.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5.

Every import creates a new test (author = caller) with one draft version and
returns the problems it found. Nothing is published. There is no AI extraction.
Problem messages name the row or item ID and what is wrong; they never quote
cell contents, question text or answer keys, and nothing here logs them.

The Word reader follows the KBC source layout used by
``scripts/operations/compile_hci_sources.py`` (same question, option, key-table
and dimension rules). The app cannot import scripts, so the parsing rules are
ported here and a parity test runs both on the same synthetic document.
"""

import csv
import io
import re
from dataclasses import dataclass, field
from uuid import UUID
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.hci_private import seal
from app.domain.assessments import bank_rules
from app.domain.assessments import instructions as clean
from app.models.hci_delivery import HciScoringDefinition
from app.schemas.hci_content import ContentItem, Passage, SourceMetadata, VersionDraft
from app.services import assessment_bank as bank
from app.services import assessment_log
from app.services.assessment_access import AssessmentAccess
from app.services.hci_foundation import commit

MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_PART_BYTES = 20 * 1024 * 1024
MAX_ROWS = 400
MAX_COLUMNS = 60
MAX_CELL = 20000
MAX_PROBLEMS = 200

# Spec 020: up to eight options, columns choice_a..choice_h (old a-d files still import).
CHOICE_COLUMNS = bank_rules.CHOICE_LETTERS.lower()
# Spec 021: one optional label per scale point, label_1 = the lowest point.
POINT_COLUMNS = 10
COLUMNS = [
    "section",
    "item_id",
    "kind",
    "prompt",
    "prompt_ar",
    *(f"choice_{letter}" for letter in CHOICE_COLUMNS),
    *(f"choice_{letter}_ar" for letter in CHOICE_COLUMNS),
    "answer",
    "rationale",
    "numeric_format",
    "scale_min",
    "scale_max",
    "label_min",
    "label_max",
    "label_min_ar",
    "label_max_ar",
    *(f"label_{point}" for point in range(1, POINT_COLUMNS + 1)),
    *(f"label_{point}_ar" for point in range(1, POINT_COLUMNS + 1)),
    "allow_na",
    "passage_id",
    "passage",
    "passage_ar",
    "table",
    "table_ar",
]
REQUIRED_COLUMNS = {"kind", "prompt"}
KINDS = {
    "single_choice": "single_choice",
    "choice": "single_choice",
    "mcq": "single_choice",
    "numeric": "numeric_entry",
    "numeric_entry": "numeric_entry",
    "scale": "scale",
    "free_text": "free_text",
    "text": "free_text",
}
GUIDE = [
    ("Column", "What to write"),
    ("section", "Optional group shown to the employee and used for section scores."),
    ("item_id", "Optional unique question ID. Blank rows get Q01, Q02 ..."),
    ("kind", "single_choice, numeric, scale or free_text."),
    ("prompt / prompt_ar", "The question in English and, optionally, Arabic."),
    (
        "choice_a..choice_h",
        "Options for single_choice (2 to 8, A-H). _ar columns for Arabic. Leave an option "
        "blank for a letter-only option; the question's picture must show it.",
    ),
    ("answer", "Answer key: a letter A-H, or the number for numeric questions."),
    ("rationale", "Why the key is right. Seen only by people allowed to see keys."),
    ("numeric_format", "exact (default) or two_decimal."),
    ("scale_min / scale_max", "1 and 10 for scale questions (default)."),
    ("label_min / label_max", "Worded anchors for the scale ends; _ar for Arabic."),
    (
        "label_1..label_10",
        "Optional: a label for every scale point, label_1 = the lowest. Fill all of them "
        "or none; _ar for Arabic. label_1 and label_10 replace label_min and label_max.",
    ),
    ("allow_na", "yes to allow a not-applicable answer on a scale question."),
    ("passage_id / passage", "Shared passage ID and its text (write the text once)."),
    ("table / table_ar", "A table: one line per row, cells split with |. First line = headers."),
]

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
SHEET_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
STOP_HEADINGS = ("Administrator guide", "Scoring, interpretation and validation overview")


@dataclass
class Parsed:
    items: list[dict] = field(default_factory=list)
    keys: dict[str, dict] = field(default_factory=dict)
    passages: list[dict] = field(default_factory=list)
    instructions: str = ""
    instructions_ar: str = ""
    title_ar: str = ""
    problems: list[dict] = field(default_factory=list)
    rules: dict | None = None
    code: str = ""
    title: str = ""


def _problem(parsed: Parsed, message: str, *, row: int | None = None, item_id: str | None = None):
    if len(parsed.problems) >= MAX_PROBLEMS:
        return
    entry: dict = {"message": message}
    if row is not None:
        entry["row"] = row
    if item_id:
        entry["item_id"] = item_id[:120]
    parsed.problems.append(entry)


# ---- safe archive reading -----------------------------------------------


def _archive(content: bytes) -> ZipFile:
    try:
        archive = ZipFile(io.BytesIO(content))
    except (BadZipFile, ValueError):
        raise ApiError("ASSESSMENT_IMPORT_UNREADABLE", "The file could not be read.", 422) from None
    if len(archive.infolist()) > 2000:
        raise ApiError("ASSESSMENT_IMPORT_UNREADABLE", "The file has too many parts.", 422)
    return archive


def _xml(archive: ZipFile, name: str, *, required: bool = True):
    try:
        info = archive.getinfo(name)
    except KeyError:
        if required:
            raise ApiError(
                "ASSESSMENT_IMPORT_UNREADABLE", "The file is not in the expected format.", 422
            ) from None
        return None
    if info.file_size > MAX_PART_BYTES:
        raise ApiError("ASSESSMENT_IMPORT_TOO_LARGE", "The file content is too large.", 413)
    data = archive.read(name)
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        # No document type or entity declarations: refuses entity expansion attacks.
        raise ApiError(
            "ASSESSMENT_IMPORT_UNREADABLE", "The file is not in the expected format.", 422
        )
    try:
        return ET.fromstring(data)
    except ET.ParseError:
        raise ApiError("ASSESSMENT_IMPORT_UNREADABLE", "The file could not be read.", 422) from None


# ---- spreadsheet reading -------------------------------------------------


def _column_index(reference: str) -> int:
    letters = "".join(char for char in reference if char.isalpha())
    index = 0
    for char in letters.upper():
        index = index * 26 + (ord(char) - 64)
    return index - 1


def _xlsx_rows(content: bytes) -> list[list[str]]:
    archive = _archive(content)
    shared = []
    strings = _xml(archive, "xl/sharedStrings.xml", required=False)
    if strings is not None:
        for entry in strings.iter(SHEET_NS + "si"):
            shared.append("".join(node.text or "" for node in entry.iter(SHEET_NS + "t")))
    sheet_name = "xl/worksheets/sheet1.xml"
    workbook = _xml(archive, "xl/workbook.xml", required=False)
    rels = _xml(archive, "xl/_rels/workbook.xml.rels", required=False)
    if workbook is not None and rels is not None:
        first = next(workbook.iter(SHEET_NS + "sheet"), None)
        relation = first.get(REL_NS + "id") if first is not None else None
        for rel in rels:
            if rel.get("Id") == relation and rel.get("Target"):
                target = rel.get("Target").lstrip("/")
                sheet_name = target if target.startswith("xl/") else "xl/" + target
    sheet = _xml(archive, sheet_name)
    rows: list[list[str]] = []
    for row in sheet.iter(SHEET_NS + "row"):
        if len(rows) > MAX_ROWS + 1:
            raise ApiError(
                "ASSESSMENT_IMPORT_TOO_MANY_ROWS", f"Import at most {MAX_ROWS} questions.", 422
            )
        values: dict[int, str] = {}
        for cell in row.iter(SHEET_NS + "c"):
            index = _column_index(cell.get("r", "")) if cell.get("r") else len(values)
            if index >= MAX_COLUMNS or index < 0:
                continue
            kind = cell.get("t", "n")
            value_node = cell.find(SHEET_NS + "v")
            if kind == "s" and value_node is not None:
                try:
                    value = shared[int(value_node.text or "0")]
                except (ValueError, IndexError):
                    value = ""
            elif kind == "inlineStr":
                value = "".join(node.text or "" for node in cell.iter(SHEET_NS + "t"))
            else:
                value = value_node.text if value_node is not None and value_node.text else ""
                if kind == "n" and value.endswith(".0"):
                    value = value[:-2]
            values[index] = value
        width = max(values) + 1 if values else 0
        rows.append([values.get(i, "") for i in range(width)])
    return rows


def _csv_rows(content: bytes) -> list[list[str]]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ApiError(
            "ASSESSMENT_IMPORT_UNREADABLE", "Save the CSV file as UTF-8 and try again.", 422
        ) from None
    reader = csv.reader(io.StringIO(text))
    rows = []
    try:
        for row in reader:
            if len(rows) > MAX_ROWS + 1:
                raise ApiError(
                    "ASSESSMENT_IMPORT_TOO_MANY_ROWS", f"Import at most {MAX_ROWS} questions.", 422
                )
            rows.append(row[:MAX_COLUMNS])
    except csv.Error:
        raise ApiError(
            "ASSESSMENT_IMPORT_UNREADABLE", "The CSV file could not be read.", 422
        ) from None
    return rows


def _table(value: str):
    lines = [line for line in value.replace("\r\n", "\n").split("\n") if line.strip()]
    if not lines:
        return None
    cells = [[cell.strip() for cell in line.split("|")] for line in lines]
    return {"headers": cells[0], "rows": cells[1:]}


def _truthy(value: str) -> bool:
    return value.strip().lower() in {"yes", "y", "true", "1", "نعم"}


def _point_labels(cell: dict, low: int, high: int) -> tuple[dict, str | None]:
    """label_1..label_N (and _ar) as ``points``: ({} when none is filled, None)
    or ({}, what is wrong). Never drops a filled label silently: labels past
    the scale's last point, Arabic point labels without English ones, or a
    scale longer than the columns are row problems."""
    count = high - low + 1
    found = {}
    for suffix, key in (("", "points"), ("_ar", "points_ar")):
        values = [cell.get(f"label_{point}{suffix}", "") for point in range(1, POINT_COLUMNS + 1)]
        if not any(values):
            continue
        if count < 2:
            return {}, None  # the bounds themselves are reported by the item check
        if count > POINT_COLUMNS:
            return {}, "Point labels cover at most ten scale points."
        extra = [n for n in range(count + 1, POINT_COLUMNS + 1) if values[n - 1]]
        if extra:
            return {}, (
                f"label_{extra[0]}{suffix} is filled but the scale has only {count} points "
                f"({low} to {high}); clear it or widen the scale."
            )
        points = values[:count]
        # label_min / label_max still fill the ends when label_1 / label_N are blank.
        points[0] = points[0] or cell.get(f"label_min{suffix}", "")
        points[-1] = points[-1] or cell.get(f"label_max{suffix}", "")
        found[key] = points
    if "points_ar" in found and "points" not in found:
        return {}, ("Arabic point labels (label_1_ar...) need the English ones (label_1...) too.")
    return found, None


def parse_rows(rows: list[list[str]]) -> Parsed:
    parsed = Parsed()
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if not rows:
        raise ApiError("ASSESSMENT_IMPORT_EMPTY", "The file has no rows.", 422)
    header = [cell.strip().lower() for cell in rows[0]]
    unknown = [name for name in header if name and name not in COLUMNS]
    if unknown:
        _problem(parsed, "Some column names are not in the template and were ignored.", row=1)
    missing = REQUIRED_COLUMNS - set(header)
    if missing:
        raise ApiError(
            "ASSESSMENT_IMPORT_COLUMNS",
            "The first row must hold the template column names.",
            422,
            details={"missing": sorted(missing)},
        )
    if len(rows) - 1 > MAX_ROWS:
        raise ApiError(
            "ASSESSMENT_IMPORT_TOO_MANY_ROWS", f"Import at most {MAX_ROWS} questions.", 422
        )
    passages: dict[str, dict] = {}
    seen: set[str] = set()
    for offset, values in enumerate(rows[1:], start=2):
        cell = {
            name: (values[i].strip() if i < len(values) else "")
            for i, name in enumerate(header)
            if name in COLUMNS
        }
        if any(len(value) > MAX_CELL for value in cell.values()):
            _problem(parsed, "A cell is longer than allowed; the row was skipped.", row=offset)
            continue
        item_id = cell.get("item_id") or f"Q{len(parsed.items) + 1:02}"
        kind = KINDS.get(cell.get("kind", "").lower())
        if kind is None:
            _problem(
                parsed, "Unknown question kind; the row was skipped.", row=offset, item_id=item_id
            )
            continue
        if item_id in seen:
            _problem(
                parsed, "Duplicate question ID; the row was skipped.", row=offset, item_id=item_id
            )
            continue
        item: dict = {
            "original_id": item_id,
            "kind": kind,
            "prompt": cell.get("prompt", ""),
            "prompt_ar": cell.get("prompt_ar", ""),
            "section": cell.get("section", ""),
        }
        if kind == "single_choice":
            # Options run from A to the last filled column; blank ones before it are
            # letter-only options (their text is in the question's picture).
            filled = [
                index
                for index, letter in enumerate(CHOICE_COLUMNS)
                if cell.get(f"choice_{letter}") or cell.get(f"choice_{letter}_ar")
            ]
            item["choices"] = [
                {
                    "id": letter.upper(),
                    "text": cell.get(f"choice_{letter}", ""),
                    "text_ar": cell.get(f"choice_{letter}_ar", ""),
                }
                for letter in CHOICE_COLUMNS[: filled[-1] + 1 if filled else 0]
            ]
        if kind == "numeric_entry" and cell.get("numeric_format"):
            item["numeric_format"] = cell["numeric_format"]
        if kind == "scale":
            try:
                item["scale_min"] = int(cell.get("scale_min") or 1)
                item["scale_max"] = int(cell.get("scale_max") or 10)
            except ValueError:
                _problem(parsed, "Scale bounds must be whole numbers.", row=offset, item_id=item_id)
                continue
            labels = {
                "min": cell.get("label_min", ""),
                "max": cell.get("label_max", ""),
                "min_ar": cell.get("label_min_ar", ""),
                "max_ar": cell.get("label_max_ar", ""),
            }
            points, wrong = _point_labels(cell, item["scale_min"], item["scale_max"])
            if wrong is not None:
                _problem(parsed, wrong, row=offset, item_id=item_id)
                continue
            labels.update(points)
            if any(labels.values()):
                item["scale_labels"] = labels
            item["allow_na"] = _truthy(cell.get("allow_na", ""))
        if cell.get("passage_id"):
            passage_id = cell["passage_id"]
            item["passage_id"] = passage_id
            if cell.get("passage"):
                text = {
                    "id": passage_id,
                    "text": cell["passage"],
                    "text_ar": cell.get("passage_ar", ""),
                }
                known = passages.get(passage_id)
                if known is None:
                    passages[passage_id] = text
                elif known != text:
                    _problem(
                        parsed,
                        "This passage ID was given different text; the first text was kept.",
                        row=offset,
                        item_id=item_id,
                    )
        for name in ("table", "table_ar"):
            if cell.get(name):
                item[name] = _table(cell[name])
        try:
            parsed.items.append(ContentItem.model_validate(item).model_dump(mode="json"))
        except ValidationError as error:
            for entry in bank.validation_problems(error)[:3]:
                _problem(parsed, entry["message"], row=offset, item_id=item_id)
            continue
        seen.add(item_id)
        if cell.get("answer"):
            parsed.keys[item_id] = {
                "answer": cell["answer"].upper() if kind == "single_choice" else cell["answer"],
                "rationale": cell.get("rationale", ""),
                "row": offset,
            }
    for item in parsed.items:
        if item.get("passage_id") and item["passage_id"] not in passages:
            _problem(
                parsed,
                "The passage text is missing for this passage ID.",
                item_id=item["original_id"],
            )
            item["passage_id"] = None
    parsed.passages = list(passages.values())
    return parsed


def read_spreadsheet(filename: str, content: bytes) -> Parsed:
    name = filename.lower()
    if name.endswith(".csv"):
        rows = _csv_rows(content)
    elif name.endswith(".xlsx") or content[:2] == b"PK":
        rows = _xlsx_rows(content)
    else:
        rows = _csv_rows(content)
    return parse_rows(rows)


# ---- Word (KBC layout) ---------------------------------------------------


def _text(element) -> str:
    return "".join(node.text or "" for node in element.findall(".//w:t", NS))


def _document(content: bytes):
    archive = _archive(content)
    document = _xml(archive, "word/document.xml")
    media = [name for name in archive.namelist() if name.startswith("word/media/")]
    return document, media


def _tables(document) -> list[list[list[str]]]:
    return [
        [[_text(c) for c in row.findall("w:tc", NS)] for row in table.findall("w:tr", NS)]
        for table in document.findall(".//w:tbl", NS)
    ]


def _choices(line: str) -> dict:
    """Options "A. ...; B. ..." on one line: 2 to 8 of them, lettered A.. in order."""
    # Any capital letter splits, so a ninth option (I.) is refused, not merged into H.
    values = re.split(r"(?:^|[;؛]\s*)([A-Z])\.\s*", line)
    letters = values[1::2]
    result = dict(zip(letters, [value.rstrip(";؛ ") for value in values[2::2]]))
    if not (
        bank_rules.MIN_CHOICES <= len(letters) <= bank_rules.MAX_CHOICES
        and letters == list(bank_rules.CHOICE_LETTERS[: len(letters)])
    ):
        raise ValueError("Preserve every source option in order; do not infer missing choices.")
    return result


def _code_title(filename: str) -> tuple[str, str]:
    stem = filename.replace("\\", "/").split("/")[-1].rsplit(".", 1)[0]
    if " - " in stem:
        code, title = stem.split(" - ", 1)
        if re.fullmatch(r"[A-Z][A-Z0-9_-]*", code.strip()):
            return code.strip(), re.sub(r"\s+EN-AR$", "", title.strip())
    return "", stem.strip()


def _members(code: str, expression: str) -> set[str]:
    members = set(re.findall(re.escape(code) + r"\d{2}", expression))
    for first, last in re.findall(
        re.escape(code) + r"(\d{2})\s*[–-]\s*(?:" + re.escape(code) + r")?(\d{2})", expression
    ):
        members.update(f"{code}{n:02}" for n in range(int(first), int(last) + 1))
    return members


def _anchors(tables: list[list[list[str]]]) -> dict | None:
    """Worded ends of the scale from a "Score | English anchor | Arabic" table."""
    for table in tables:
        if not table or not table[0] or table[0][0].strip().lower() != "score":
            continue
        rows = [row for row in table[1:] if len(row) >= 2 and row[0].strip().isdigit()]
        if len(rows) < 2:
            continue
        rows.sort(key=lambda row: int(row[0].strip()))
        low, high = rows[0], rows[-1]

        def arabic(row: list[str]) -> str:
            return row[2].strip() if len(row) >= 3 and clean.is_arabic(row[2]) else ""

        anchors = {
            "min": low[1].strip()[:240],
            "max": high[1].strip()[:240],
            "min_ar": arabic(low)[:240],
            "max_ar": arabic(high)[:240],
        }
        # Spec 021: a table giving a worded label for each point 1..10 labels every
        # point; anything less keeps the two ends only.
        if [int(row[0].strip()) for row in rows] == list(range(1, 11)) and all(
            row[1].strip() for row in rows
        ):
            anchors["points"] = [row[1].strip()[:240] for row in rows]
            if all(arabic(row) for row in rows):
                anchors["points_ar"] = [arabic(row)[:240] for row in rows]
        return anchors
    return None


_INLINE_EN = (
    re.compile(r"\b1\s*\(([^)]+)\)\s*to\s*10\s*\(([^)]+)\)", re.IGNORECASE),
    re.compile(r"\b1\s*=\s*([^;,.]+)[;,]\s*10\s*=\s*([^;,.]+)", re.IGNORECASE),
)
_INLINE_AR = (
    re.compile(r"1\s*\(([^)]+)\)\s*إلى\s*10\s*\(([^)]+)\)"),
    re.compile(r"(?<!\d)1\s+([^،,؛;]+)[،,؛;]\s*10\s+([^،,؛;]+)"),
)


def _inline_anchors(paragraphs: list[str]) -> dict | None:
    """Worded scale ends written in the instructions, e.g. "1 (not at all) to 10 (fully)"."""

    def first(patterns, texts):
        for text in texts:
            for pattern in patterns:
                if found := pattern.search(text):
                    return found.group(1).strip(), found.group(2).strip()
        return None

    english = first(_INLINE_EN, [p for p in paragraphs if not clean.is_arabic(p)])
    if english is None:
        return None
    arabic = first(_INLINE_AR, [p for p in paragraphs if clean.is_arabic(p)]) or ("", "")

    def sentence(text: str) -> str:
        return (text[:1].upper() + text[1:])[:240]

    return {
        "min": sentence(english[0]),
        "max": sentence(english[1]),
        "min_ar": arabic[0][:240],
        "max_ar": arabic[1][:240],
    }


def _allows_na(paragraphs: list[str]) -> bool:
    text = " ".join(paragraphs)
    return "N/A" in text or "not applicable" in text.lower() or "عدم الانطباق" in text


def _table_headings(document) -> dict[str, tuple[str, str]]:
    """First item ID of each top-level table -> the English and Arabic heading above it."""
    body = document.find("w:body", NS)
    headings: dict[str, tuple[str, str]] = {}
    recent: list[str] = []
    for child in list(body) if body is not None else []:
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            text = _text(child).strip()
            if text:
                recent = (recent + [text])[-2:]
        elif tag == "tbl":
            rows = child.findall("w:tr", NS)
            if len(rows) >= 2:
                first = [_text(cell).strip() for cell in rows[1].findall("w:tc", NS)]
                if first:
                    english = next((t for t in recent if not clean.is_arabic(t)), "")
                    arabic = next((t for t in recent if clean.is_arabic(t)), "")
                    headings[first[0]] = (english, arabic)
            recent = []
    return headings


def _arabic_title(paragraphs: list[str], title: str) -> str:
    """The Arabic title printed under the English one, if the paper has it."""
    for position, paragraph in enumerate(paragraphs[:6]):
        following = paragraphs[position + 1] if position + 1 < len(paragraphs) else ""
        if (
            not clean.is_arabic(paragraph)
            and clean.is_arabic(following)
            and len(following) <= 120
            and (paragraph.strip() == title.strip() or position <= 2)
        ):
            return following.strip()[:240]
    return ""


def _write_instructions(parsed: Parsed, participant: list[str]) -> None:
    """Short clean instructions per language; the paper's front matter is dropped."""
    if not parsed.items:
        return
    first = parsed.items[0]
    if first["kind"] == "scale":
        stem = stem_ar = ""
        for position, paragraph in enumerate(participant):
            if clean.is_arabic(paragraph) or not (found := clean.question_stem(paragraph, "?")):
                continue
            stem = found
            for following in participant[position + 1 : position + 4]:
                if clean.is_arabic(following):
                    stem_ar = clean.question_stem(following, "؟") or following.strip()
                    break
            break
        labels = first.get("scale_labels") or {}
        english, arabic = clean.rating_instructions(
            title=parsed.title,
            title_ar=parsed.title_ar,
            stem=stem,
            stem_ar=stem_ar,
            scale_min=first.get("scale_min") or 1,
            scale_max=first.get("scale_max") or 10,
            anchors=labels,
            allow_na=any(item.get("allow_na") for item in parsed.items),
            item_count=len(parsed.items),
        )
    else:
        letters = [c["id"] for item in parsed.items for c in item.get("choices", [])]
        english, arabic = clean.choice_instructions(
            title=parsed.title,
            title_ar=parsed.title_ar,
            item_count=len(parsed.items),
            last_letter=max(letters, default="D"),
        )
    parsed.instructions = english[:20000]
    parsed.instructions_ar = arabic[:20000]


def parse_word(filename: str, content: bytes, keys_content: bytes | None = None) -> Parsed:
    parsed = Parsed()
    parsed.code, parsed.title = _code_title(filename)
    document, media = _document(content)
    paragraphs = [_text(p) for p in document.findall(".//w:body/w:p", NS)]
    tables = _tables(document)
    code = parsed.code
    if not code:
        found = next(
            (m.group(1) for p in paragraphs if (m := re.match(r"([A-Z]{2,8})\d{2}\s", p))), ""
        )
        found = found or next(
            (
                m.group(1)
                for t in tables
                for row in t[1:]
                if row and (m := re.fullmatch(r"([A-Z]{2,8})\d{2}", row[0].strip()))
            ),
            "",
        )
        code = parsed.code = found
    if not code:
        raise ApiError(
            "ASSESSMENT_IMPORT_LAYOUT",
            "No numbered questions in the KBC layout were found (for example ABC01).",
            422,
        )
    pattern = re.compile(re.escape(code) + r"\d{2}")
    dimensions = []
    intro_text = paragraphs[:40]
    anchors = _anchors(tables) or _inline_anchors(intro_text)
    headings = _table_headings(document)
    for table in tables:
        if table and table[0] and table[0][0] == "ID":
            # "1-10 / N/A" in the header, or N/A in the instructions: a
            # not-applicable answer is allowed.
            allow_na = any("N/A" in cell for cell in table[0][3:]) or _allows_na(intro_text)
            heading = headings.get(table[1][0].strip(), ("", "")) if len(table) > 1 else ("", "")
            for number, cells in enumerate(table[1:], start=2):
                if len(cells) < 3 or not pattern.fullmatch(cells[0]):
                    _problem(parsed, "A question table row was not recognised.", row=number)
                    continue
                item = {
                    "original_id": cells[0],
                    "prompt": cells[1],
                    "prompt_ar": cells[2],
                    "kind": "scale",
                    "scale_min": 1,
                    "scale_max": 10,
                    "allow_na": allow_na,
                }
                if anchors:
                    item["scale_labels"] = anchors
                if heading[0]:
                    item["section"] = heading[0][:240]
                if heading[1]:
                    item["section_ar"] = heading[1][:240]
                parsed.items.append(item)
        if table and table[0] and table[0][0] == "Dimension":
            for cells in table[1:]:
                if len(cells) >= 3:
                    dimensions.append(
                        {
                            "name": cells[0],
                            "name_ar": cells[1] if clean.is_arabic(cells[1]) else "",
                            "range": cells[2],
                        }
                    )
    stop = next(
        (i for i, p in enumerate(paragraphs) if p.startswith(STOP_HEADINGS)), len(paragraphs)
    )
    participant = paragraphs[:stop]
    if not parsed.items:
        starts = [i for i, p in enumerate(participant) if re.match(re.escape(code) + r"\d{2}\s", p)]
        for position, start in enumerate(starts):
            finish = starts[position + 1] if position + 1 < len(starts) else len(participant)
            key = pattern.match(participant[start]).group()
            block = participant[start:finish]
            options = [i for i, line in enumerate(block) if re.match(r"A\.\s", line)]
            if not options:
                _problem(parsed, "This question has no recognised options.", item_id=key)
                continue
            try:
                english = _choices(block[options[0]])
                arabic = _choices(block[options[1]]) if len(options) >= 2 else {}
            except ValueError:
                _problem(
                    parsed,
                    "This question needs 2 to 8 options lettered A to H in order.",
                    item_id=key,
                )
                continue
            if arabic and set(arabic) != set(english):
                _problem(
                    parsed,
                    "The Arabic options do not match the English options.",
                    item_id=key,
                )
                continue
            parsed.items.append(
                {
                    "original_id": key,
                    "prompt": participant[start][len(key) :].lstrip(),
                    "prompt_ar": "\n".join(block[1 : options[0]]),
                    "kind": "single_choice",
                    "choices": [
                        {"id": letter, "text": english[letter], "text_ar": arabic.get(letter, "")}
                        for letter in english
                    ],
                }
            )
        if parsed.items:
            _problem(
                parsed,
                "Check passages, figures and instructions against the source before publishing.",
            )
    parsed.title_ar = _arabic_title(participant, parsed.title)
    _write_instructions(parsed, participant)
    if media:
        _problem(parsed, "The document has images; attach them to the questions in the editor.")
    # Sections from the dimension table (rating papers).
    by_id = {item["original_id"]: item for item in parsed.items}
    for dimension in dimensions:
        for member in _members(code, dimension["range"]):
            if member in by_id:
                by_id[member]["section"] = dimension["name"][:240]
                if dimension["name_ar"]:
                    by_id[member]["section_ar"] = dimension["name_ar"][:240]
    reversal = next((line for line in paragraphs if line.startswith("Reverse scoring:")), "")
    if dimensions and parsed.items and parsed.items[0]["kind"] == "scale":
        reverse = set(re.findall(re.escape(code) + r"\d{2}", reversal.split("Dimension score")[0]))
        rules = []
        for dimension in dimensions:
            members = sorted(_members(code, dimension["range"]) & set(by_id))
            if members:
                rules.append(
                    {
                        "name": dimension["name"][:240],
                        "item_ids": members,
                        "reverse_ids": sorted(set(members) & reverse),
                        "method": "mean",
                    }
                )
        covered = {identity for rule in rules for identity in rule["item_ids"]}
        if rules and covered == set(by_id):
            parsed.rules = {"dimensions": rules, "keys": {}}
        else:
            _problem(parsed, "The dimension table does not cover every question.")
        if not reversal:
            _problem(parsed, "No reverse-scoring line was found; check the scoring rules.")
    # Keys: a table headed ID | Key in the keys document (or the same document).
    for source in [keys_content] if keys_content else [content]:
        key_document, _ = _document(source)
        for table in _tables(key_document):
            if table and table[0][:2] == ["ID", "Key"]:
                for cells in table[1:]:
                    if len(cells) >= 2 and cells[0].strip():
                        parsed.keys[cells[0].strip()] = {
                            "answer": cells[1].strip(),
                            "rationale": "\n".join(cells[2:]),
                        }
    if not parsed.items:
        raise ApiError(
            "ASSESSMENT_IMPORT_LAYOUT",
            "No questions in the KBC layout were found in this document.",
            422,
        )
    valid = []
    for item in parsed.items:
        try:
            valid.append(ContentItem.model_validate(item).model_dump(mode="json"))
        except ValidationError as error:
            for entry in bank.validation_problems(error)[:3]:
                _problem(parsed, entry["message"], item_id=item["original_id"])
    parsed.items = valid
    return parsed


# ---- draft creation ------------------------------------------------------


def save_import(
    db: Session,
    access: AssessmentAccess,
    parsed: Parsed,
    *,
    code: str,
    title: str,
    track: str,
    kind: str,
    source_name: str,
) -> dict:
    """Create the test and its draft from parsed rows. Commits once."""
    access.require_leader_or_hr()
    ids = set()
    items = []
    for item in parsed.items:
        if item["original_id"] in ids:
            _problem(
                parsed,
                "Duplicate question ID; the later one was skipped.",
                item_id=item["original_id"],
            )
            continue
        ids.add(item["original_id"])
        items.append(item)
    try:
        source = SourceMetadata(
            document_name=source_name[:500],
            instructions=parsed.instructions,
            instructions_ar=parsed.instructions_ar,
            title_ar=parsed.title_ar,
            passages=[Passage.model_validate(p) for p in parsed.passages],
        ).model_dump(mode="json")
        draft = VersionDraft.model_validate(
            {"label": "Imported draft", "source": source, "items": items}
        )
    except ValidationError as error:
        raise ApiError(
            "ASSESSMENT_IMPORT_INVALID",
            "The imported content is not valid.",
            422,
            details={"problems": bank.validation_problems(error)},
        ) from None
    instrument = bank.new_instrument(db, access, code=code, title=title, track=track, kind=kind)
    arabic = bool(items) and all(item.get("prompt_ar") for item in items)
    instrument.languages = ["en", "ar"] if arabic else ["en"]
    # Written questions next to choices -> mixed; written only -> human.
    instrument.marker_mode = bank_rules.suggested_marker_mode(items, track) or "auto"
    version = bank.new_draft(
        db,
        access,
        instrument,
        label="Imported draft",
        source=draft.source.model_dump(mode="json"),
        items=[item.model_dump(mode="json") for item in draft.items],
    )
    by_id = {item["original_id"]: item for item in version.items}
    keys = []
    for item_id, entry in parsed.keys.items():
        reason = bank_rules.key_problem(by_id.get(item_id), entry["answer"])
        if reason:
            _problem(parsed, reason, row=entry.get("row"), item_id=item_id)
            continue
        keys.append(
            {"item_id": item_id, "answer": entry["answer"], "rationale": entry["rationale"]}
        )
    if keys:
        bank.write_key_package(
            db,
            access,
            version,
            {"scoring_methodology": bank.DEFAULT_METHOD, "rubric": "", "answer_keys": keys},
        )
    version.assessor_ready = bool(version.items) and bank.keys_complete(
        version.items, {k["item_id"]: k["answer"] for k in keys}
    )
    if parsed.rules is not None:
        # Reviewed rating rules (with reversals) are kept; publish reuses them.
        db.add(
            HciScoringDefinition(
                company_id=instrument.company_id,
                version_id=version.id,
                encrypted_rules=seal(parsed.rules, instrument.company_id, version.id, "scoring"),
                source_reference=source_name[:1000] or "import",
                source_fingerprint="pending-publish",
                revision=1,
            )
        )
    db.flush()
    readiness = bank._problems(db, instrument, version)
    bank._audit(
        db,
        access,
        "imported",
        instrument.id,
        items=len(version.items),
        keys=len(keys),
        problems=len(parsed.problems) + len(readiness),
    )
    commit(db)
    return {
        "instrument_id": str(instrument.id),
        "version_id": str(version.id),
        "code": instrument.code,
        "item_count": len(version.items),
        "key_count": len(keys),
        "problems": (parsed.problems + readiness)[:MAX_PROBLEMS],
    }


def import_spreadsheet(
    db: Session,
    access: AssessmentAccess,
    *,
    filename: str,
    content: bytes,
    code: str,
    title: str,
    track: str,
    kind: str,
) -> dict:
    access.require_leader_or_hr()
    try:
        parsed = read_spreadsheet(filename, content)
        result = save_import(
            db, access, parsed, code=code, title=title, track=track, kind=kind, source_name=filename
        )
    except ApiError as failure:
        _log_import_failure(db, access, filename, failure)
        raise
    _log_import_problems(db, access, filename, result)
    return result


def _file_type(filename: str) -> str:
    return (filename.rsplit(".", 1)[-1] if "." in filename else "")[:10].lower()


def _log_import_failure(
    db: Session, access: AssessmentAccess, filename: str, failure: ApiError
) -> None:
    """Spec 021: a refused import on Assessments > Logs (code and counts only)."""
    db.rollback()
    problems = failure.details.get("problems") if isinstance(failure.details, dict) else None
    assessment_log.error(
        db,
        "import_failed",
        company_id=access.admin.company_id,
        summary=f"Import refused ({failure.code})",
        admin_user_id=access.admin.id,
        details={
            "error_code": failure.code,
            "status": failure.status_code,
            "file_type": _file_type(filename),
            "problems": len(problems) if isinstance(problems, list) else 0,
        },
        group_key=f"import_failed:{failure.code}:import",
    )
    db.commit()


def _log_import_problems(
    db: Session, access: AssessmentAccess, filename: str, result: dict
) -> None:
    """An import that saved a draft but skipped or flagged rows."""
    count = len(result.get("problems") or [])
    if not count:
        return
    assessment_log.error(
        db,
        "import_failed",
        company_id=access.admin.company_id,
        summary=f"Import saved a draft with {count} problem(s)",
        instrument_id=UUID(result["instrument_id"]),
        admin_user_id=access.admin.id,
        details={"partial": True, "problems": count, "file_type": _file_type(filename)},
        group_key="import_failed:PROBLEMS:import",
    )
    db.commit()


def import_word(
    db: Session,
    access: AssessmentAccess,
    *,
    filename: str,
    content: bytes,
    keys_content: bytes | None,
    code: str | None,
    title: str | None,
    track: str,
    kind: str,
) -> dict:
    access.require_leader_or_hr()
    try:
        parsed = parse_word(filename, content, keys_content)
        final_code = code or parsed.code
        if not re.fullmatch(r"[A-Z][A-Z0-9_-]{0,39}", final_code or ""):
            raise ApiError("ASSESSMENT_IMPORT_CODE", "Give the test a code (capital letters).", 422)
        result = save_import(
            db,
            access,
            parsed,
            code=final_code,
            title=(title or parsed.title or final_code)[:240],
            track=track,
            kind=kind,
            source_name=filename,
        )
    except ApiError as failure:
        _log_import_failure(db, access, filename, failure)
        raise
    _log_import_problems(db, access, filename, result)
    return result


# ---- templates -----------------------------------------------------------


def template_csv() -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer).writerow(COLUMNS)
    return ("﻿" + buffer.getvalue()).encode("utf-8")


def _sheet_xml(rows: list[list[str]]) -> str:
    def column(index: int) -> str:
        name = ""
        index += 1
        while index:
            index, remainder = divmod(index - 1, 26)
            name = chr(65 + remainder) + name
        return name

    body = []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, value in enumerate(row):
            text = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            cells.append(
                f'<c r="{column(c)}{r}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>'
            )
        body.append(f'<row r="{r}">{"".join(cells)}</row>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(body)}</sheetData></worksheet>"
    )


def template_xlsx() -> bytes:
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            "</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        archive.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Questions" sheetId="1" r:id="rId1"/>'
            '<sheet name="Guide" sheetId="2" r:id="rId2"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
            "</Relationships>",
        )
        archive.writestr("xl/worksheets/sheet1.xml", _sheet_xml([COLUMNS]))
        archive.writestr("xl/worksheets/sheet2.xml", _sheet_xml([list(row) for row in GUIDE]))
    return buffer.getvalue()


__all__ = [
    "COLUMNS",
    "MAX_FILE_BYTES",
    "Parsed",
    "import_spreadsheet",
    "import_word",
    "parse_rows",
    "parse_word",
    "read_spreadsheet",
    "save_import",
    "template_csv",
    "template_xlsx",
]
