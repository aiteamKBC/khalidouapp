"""Compile authorized DOCX into PRIVATE review packages; never publish or infer keys.

Usage: python scripts/operations/compile_hci_sources.py SNAPSHOT --output PRIVATE_DIR
No network or database writes. Original bytes are never changed. Ambiguous source
layouts are inventoried for review instead of manufacturing assessment items.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from math import ceil
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
ORIGINAL_CODES = frozenset(
    {
        "PCO",
        "RIA",
        "BFT",
        "ASP",
        "VER",
        "NVR",
        "LOG",
        "ENG",
        "TEC",
        "MWB",
        "PSY",
        "RCL",
        "CPC",
        "JS",
        "PEOU",
        "PU",
        "TI",
        "OJ",
        "SS",
        "HRE",
    }
)


def text(element):
    return "".join(node.text or "" for node in element.findall(".//w:t", NS))


def source_scoring(path, root, code, paragraphs, items, dimensions):
    if dimensions:
        reversal = next(
            (line for line in paragraphs if line.startswith("Reverse scoring:")), ""
        )
        if not reversal:
            raise ValueError(
                "An original rating source has no recognized reversal rule."
            )
        reverse = set(
            re.findall(re.escape(code) + r"\d{2}", reversal.split("Dimension score")[0])
        )
        rules = []
        for dimension in dimensions:
            expression = dimension["source_item_range"]
            members = set(re.findall(re.escape(code) + r"\d{2}", expression))
            for first, last in re.findall(
                re.escape(code)
                + r"(\d{2})\s*[–-]\s*(?:"
                + re.escape(code)
                + r")?(\d{2})",
                expression,
            ):
                members.update(
                    f"{code}{n:02}" for n in range(int(first), int(last) + 1)
                )
            source_minimum = dimension["minimum_valid_source"].split("/")
            if (
                len(source_minimum) != 2
                or int(source_minimum[1]) != len(members)
                or int(source_minimum[0]) != ceil(0.75 * len(members))
            ):
                raise ValueError(
                    "The source dimension count/threshold needs manual reconciliation."
                )
            rules.append(
                {
                    "name": dimension["name"],
                    "item_ids": sorted(members),
                    "reverse_ids": sorted(members & reverse),
                    "method": "mean",
                }
            )
        methodology = "\n".join(paragraphs)
        keys = []
    else:
        assessor_root = root.parent.parent / "restricted-assessor" / "originals"
        assessor_path = next(assessor_root.rglob(code + " - *.docx"))
        with ZipFile(assessor_path) as archive:
            document = ET.fromstring(archive.read("word/document.xml"))
        keys = []
        for table in document.findall(".//w:tbl", NS):
            rows = [
                [text(c) for c in row.findall("w:tc", NS)]
                for row in table.findall("w:tr", NS)
            ]
            if rows and rows[0][:2] == ["ID", "Key"]:
                keys.extend(
                    {
                        "item_id": row[0],
                        "answer": row[1],
                        "rationale": "\n".join(row[2:]),
                    }
                    for row in rows[1:]
                )
        if {key["item_id"] for key in keys} != {
            item["original_id"] for item in items if item["kind"] == "single_choice"
        }:
            raise ValueError(
                "Original objective items and restricted keys do not reconcile."
            )
        methodology = "\n".join(text(p) for p in document.findall(".//w:p", NS))
        rules = [
            {
                "name": path.stem.split(" - ", 1)[1] + " — accuracy",
                "item_ids": [item["original_id"] for item in items],
                "method": "objective",
                "reverse_ids": [],
            }
        ]
        if code == "ENG":
            # The source reports five domains. Productive tasks are unnumbered:
            # these application aliases are explicitly not original question IDs.
            expected = {f"ENG{number:02}" for number in range(1, 16)}
            if {key["item_id"] for key in keys} != expected or not {
                "source-task:ENG:writing",
                "source-task:ENG:speaking",
            } <= {item["original_id"] for item in items}:
                raise ValueError(
                    "The English source domains/tasks require manual reconciliation."
                )
            if not all(
                fragment in methodology
                for fragment in (
                    "each 10 × correct/5",
                    "five-criterion rubric (0–2 per criterion, total 0–10)",
                )
            ):
                raise ValueError(
                    "The English source scoring text changed; reconcile its actual domain/rubric rules before compilation."
                )
            rules = [
                {
                    "name": name,
                    "item_ids": [
                        f"ENG{number:02}" for number in range(start, start + 5)
                    ],
                    "method": "objective",
                    "reverse_ids": [],
                }
                for name, start in (
                    ("Language use", 1),
                    ("Reading", 6),
                    ("Listening", 11),
                )
            ]
            rules.extend(
                {
                    "name": name,
                    "item_ids": [key],
                    "method": "human",
                    "rubric_reference": assessor_path.name
                    + " — five-criterion "
                    + name.lower()
                    + " rubric",
                    "mark_min": 0,
                    "mark_max": 10,
                    "mark_step": 1,
                }
                for name, key in (
                    ("Writing", "source-task:ENG:writing"),
                    ("Speaking", "source-task:ENG:speaking"),
                )
            )
    return {
        "scoring": {
            "source_reference": path.name,
            "dimensions": rules,
            "keys": {key["item_id"]: key["answer"] for key in keys},
        },
        "assessor": {
            "scoring_methodology": methodology,
            "rubric": methodology if not dimensions else "",
            "answer_keys": keys,
        },
    }


def compile_document(path: Path, root: Path):
    code = path.name.split(" - ")[0]
    raw = path.read_bytes()
    with ZipFile(path) as archive:
        document = ET.fromstring(archive.read("word/document.xml"))
        media = [name for name in archive.namelist() if name.startswith("word/media/")]
    paragraphs = [text(p) for p in document.findall(".//w:body/w:p", NS)]
    tables = [
        [
            [text(c) for c in row.findall("w:tc", NS)]
            for row in table.findall("w:tr", NS)
        ]
        for table in document.findall(".//w:tbl", NS)
    ]
    module = "M" + path.relative_to(root).parts[0][:2].lstrip("0")
    classification = {
        "M1": "identified",
        "M2": "restricted",
        "M3": "restricted",
        "M4": "anonymous",
        "M5": "anonymous",
    }[module]
    pattern = re.compile(re.escape(code) + r"\d{2}")
    items = []
    dimensions = []
    issues = []
    for table in tables:
        if table and table[0][0] == "ID":
            for cells in table[1:]:
                if len(cells) < 3 or not pattern.fullmatch(cells[0]):
                    issues.append(
                        "A source question table contains an unrecognized row."
                    )
                    continue
                items.append(
                    {
                        "original_id": cells[0],
                        "prompt": cells[1],
                        "prompt_ar": cells[2],
                        "kind": "scale",
                        "scale_min": 1,
                        "scale_max": 10,
                    }
                )
        if table and table[0][0] == "Dimension":
            for cells in table[1:]:
                # Preserve the source range verbatim; private review resolves membership/reversals.
                dimensions.append(
                    {
                        "name": cells[0],
                        "name_ar": cells[1],
                        "source_item_range": cells[2],
                        "minimum_valid_source": cells[3],
                    }
                )
    if not items:
        stop = next(
            (
                i
                for i, p in enumerate(paragraphs)
                if p.startswith(
                    (
                        "Administrator guide",
                        "Scoring, interpretation and validation overview",
                    )
                )
            ),
            len(paragraphs),
        )
        participant = paragraphs[:stop]
        indices = [
            i
            for i, p in enumerate(participant)
            if re.match(re.escape(code) + r"\d{2}\s", p)
        ]
        consumed = set()
        for position, start in enumerate(indices):
            finish = (
                indices[position + 1]
                if position + 1 < len(indices)
                else len(participant)
            )
            key = pattern.match(participant[start]).group()
            block = participant[start:finish]
            choice_indices = [
                i for i, line in enumerate(block) if re.match(r"A\.\s", line)
            ]
            if not choice_indices:
                raise ValueError(
                    "An original objective item has no recognized options."
                )

            def choices(line):
                values = re.split(r"(?:^|[;؛]\s*)([A-D])\.\s*", line)
                result = dict(
                    zip(values[1::2], [v.rstrip(";؛ ") for v in values[2::2]])
                )
                if set(result) != {"A", "B", "C", "D"}:
                    raise ValueError(
                        "Preserve all four source options; do not infer missing choices."
                    )
                return result

            english = choices(block[choice_indices[0]])
            arabic = (
                choices(block[choice_indices[1]]) if len(choice_indices) == 2 else {}
            )
            before_options = block[1 : choice_indices[0]]
            items.append(
                {
                    "original_id": key,
                    "prompt": participant[start][len(key) :].lstrip(),
                    "prompt_ar": "\n".join(before_options),
                    "kind": "single_choice",
                    "choices": [
                        {
                            "id": letter,
                            "text": english[letter],
                            "text_ar": arabic.get(letter, ""),
                        }
                        for letter in "ABCD"
                    ],
                }
            )
            if code == "NVR" and ":" in items[-1]["prompt"]:
                items[-1]["stimulus_text"] = (
                    items[-1]["prompt"].split(":", 1)[1].lstrip()
                )
            # Leave interspersed passages/instructions outside item text. They remain
            # verbatim in the shared participant instructions, never in assessor keys.
            for offset, line in enumerate(block):
                if offset <= max(choice_indices) or line.startswith("Answer / "):
                    consumed.add(start + offset)
        context = [line for i, line in enumerate(participant) if i not in consumed]
        issues.append(
            "Source passages, listening administration, role forms and assessor keys need human review before publication."
        )
    source_tasks = []
    english_intro = None
    if code == "ENG":
        # Keep English stimuli inside the consented attempt, and the listening
        # script in restricted storage. Fail on changed/ambiguous source layout.
        passages = [line for line in participant if line.startswith("Passage R:")]
        writing = [line for line in participant if line.startswith("Writing task (")]
        speaking = [line for line in participant if line.startswith("Speaking task (")]
        if (
            len(passages) != 1
            or len(writing) != 1
            or len(speaking) != 1
            or "Language use" not in participant
        ):
            raise ValueError(
                "The English stimulus/task layout requires manual reconciliation."
            )
        english_intro = participant[: participant.index("Language use")]
        for item in items:
            number = int(item["original_id"][3:])
            if 6 <= number <= 10:
                item.update(stimulus_text=passages[0], stimulus_language="en")
            if 11 <= number <= 15:
                item.update(
                    audio_required=True,
                    stimulus_language="en",
                    source_note="Original listening section. Approved source audio is required for self-administered digital delivery; the assessor script remains restricted.",
                )
        for name, prompt, format_ in (
            ("writing", writing[0], "text"),
            ("speaking", speaking[0], "speaking_audio"),
        ):
            key = "source-task:ENG:" + name
            anchor = name.title() + " task (unnumbered in the original document)"
            items.append(
                {
                    "original_id": key,
                    "prompt": prompt,
                    "kind": "free_text",
                    "response_format": format_,
                    "stimulus_language": "en",
                    "source_note": "Unnumbered source task. This is an internal application key, not an original numbered question ID. Source anchor: "
                    + anchor,
                }
            )
            source_tasks.append({"application_id": key, "source_anchor": anchor})
        issues.append(
            "The 15 numbered English items and two unnumbered productive tasks remain distinct. Review the five domains/rubrics and provide approved digital listening audio; no assessor script is distributed to participants."
        )
    all_ids = [item["original_id"] for item in items]
    ids = [identity for identity in all_ids if pattern.fullmatch(identity)]
    if media:
        issues.append(
            "Original media exists and must be mapped before review publication."
        )
    if len(all_ids) != len(set(all_ids)):
        raise ValueError("Duplicate original item IDs in source.")
    stop = next(
        (
            i
            for i, p in enumerate(paragraphs)
            if p.startswith(
                (
                    "Administrator guide",
                    "Scoring, interpretation and validation overview",
                )
            )
        ),
        len(paragraphs),
    )
    public_intro = []
    for paragraph in paragraphs[:stop]:
        if pattern.match(paragraph):
            break
        public_intro.append(paragraph)
    if not tables:
        public_intro = context
    if english_intro is not None:
        public_intro = english_intro
    reference_start = next(
        (i for i, p in enumerate(paragraphs) if p == "References"), None
    )
    references = (
        paragraphs[reference_start + 2 :] if reference_start is not None else []
    )
    package = {
        "instrument": {
            "code": code,
            "title": path.stem.split(" - ", 1)[1],
            "module": module,
            "classification": classification,
        },
        "draft": {
            "label": "Original source — requires review",
            "source": {
                "document_name": path.name,
                "document_path": path.relative_to(root).as_posix(),
                "source_version": "HCIS Master Model v2.0 original snapshot",
                "sha256": sha256(raw).hexdigest(),
                "scientific_references": references,
                "instructions": "\n".join(public_intro),
                "validation_note": "Research-informed draft; not psychometrically validated. Source fidelity, translation, rights and scoring require review.",
            },
            "items": items,
        },
        "private_review": {
            "dimensions": dimensions,
            "original_ids": ids,
            "source_task_aliases": source_tasks,
            "issues": issues,
            "status": "not_approved",
            "original_media_count": len(media),
        },
    }
    package["restricted_package"] = source_scoring(
        path, root, code, paragraphs, items, dimensions
    )
    return package


def compile_snapshot(snapshot: Path, output: Path):
    root = snapshot / "private-source" / "originals"
    if not root.is_dir():
        raise ValueError("An authorized original snapshot is required.")
    workspace = Path(__file__).resolve().parents[2]
    destination = output.resolve()
    if destination == workspace or workspace in destination.parents:
        raise ValueError("Keep source/assessor packages outside the Git workspace.")
    destination.mkdir(parents=True, exist_ok=True)
    restricted = destination / "restricted-assessor"
    restricted.mkdir(mode=0o700)
    inventory = []
    for path in sorted(root.rglob("*.docx")):
        if path.name.split(" - ")[0] not in ORIGINAL_CODES:
            continue
        package = compile_document(path, root)
        private_package = package.pop("restricted_package")
        name = package["instrument"]["code"] + ".json"
        target = destination / name
        if target.exists():
            raise ValueError(
                "Use a new immutable output directory; existing packages are not overwritten."
            )
        target.write_text(
            json.dumps(package, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (restricted / name).write_text(
            json.dumps(private_package, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        inventory.append(
            {
                "code": package["instrument"]["code"],
                "item_count": len(package["private_review"]["original_ids"]),
                "draft_item_count": len(package["draft"]["items"]),
                "issues": package["private_review"]["issues"],
                "sha256": sha256(target.read_bytes()).hexdigest(),
            }
        )
    result = {
        "source_instruments": len(inventory),
        "original_item_count": sum(i["item_count"] for i in inventory),
        "draft_item_count": sum(i["draft_item_count"] for i in inventory),
        "live_imported": False,
        "instruments": inventory,
    }
    (destination / "inventory.json").write_text(
        json.dumps(result, indent=2), encoding="utf-8"
    )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = compile_snapshot(args.snapshot, args.output)
    print(
        json.dumps(
            {
                key: result[key]
                for key in (
                    "source_instruments",
                    "original_item_count",
                    "draft_item_count",
                    "live_imported",
                )
            }
        )
    )


if __name__ == "__main__":
    main()
