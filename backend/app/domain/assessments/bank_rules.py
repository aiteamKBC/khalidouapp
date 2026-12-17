"""Test-bank rules for spec 013: storage class, publish readiness, default scoring.

Pure functions. Problems never quote question text or answer keys; they name
the item ID and what is missing, so they are safe to show and to log counts of.
"""

from app.domain.hci import scale_points
from app.domain.hci.scoring import numeric_value

DRAFT_STATES = frozenset({"draft", "in_review", "approved"})
OBJECTIVE_KINDS = frozenset({"single_choice", "numeric_entry"})
# auto: scored from sealed keys. human: a person marks every scored question.
# mixed: choices and numbers from the keys, a person marks written answers.
MARKER_MODES = ("auto", "mixed", "human", "ai")
WRITTEN_MARKING = ("ai", "mixed", "human")
MAX_WEIGHT = 20
MAX_GUIDE_LENGTH = 4000
DEFAULT_SECTION = "Total"
# Spec 020: a single-choice question has 2 to 8 options lettered A, B, ... in order.
CHOICE_LETTERS = "ABCDEFGH"
MIN_CHOICES = 2
MAX_CHOICES = len(CHOICE_LETTERS)
KEY_NOT_AN_OPTION = "The key must be one of the question's option letters (A to H)."
# Kinds whose sections are shown to the person answering by default (spec 020).
SECTIONS_SHOWN_KINDS = frozenset({"exam", "reasoning", "conduct"})
# Spec 021: kinds that may submit an exam after the person leaves the page N times.
EXIT_LIMIT_KINDS = frozenset({"exam", "reasoning", "conduct"})
# Owner decision (spec 021): new tests start as "count only, never submit";
# HR sets a limit per test deliberately (tracked computers can steal focus).
DEFAULT_EXAM_EXIT_LIMIT: int | None = None

# Which existing HCI module/privacy class a new test is stored under.
_STORAGE = {
    "exam": ("M1", "identified"),
    "reasoning": ("M1", "identified"),
    "conduct": ("M1", "identified"),
    "questionnaire": ("M1", "identified"),
    "checkin": ("M2", "restricted"),
    "wellbeing": ("M2", "restricted"),
    "staff_survey": ("M4", "anonymous"),
}
_TEAM_ROLE = {
    "conduct": "conduct",
    "reasoning": "reasoning",
    "questionnaire": "questionnaire",
    "exam": "specialist",
}


def storage_for(kind: str) -> tuple[str, str]:
    return _STORAGE[kind]


def team_paper_role(kind: str) -> str:
    return _TEAM_ROLE.get(kind, "other")


def default_show_sections(kind: str) -> bool:
    """Whether a new test of this kind shows its section names to the person."""
    return kind in SECTIONS_SHOWN_KINDS


def default_exam_exit_limit(kind: str) -> int | None:
    """Exits allowed before a forced submit for a new test of this kind (spec 021).

    None ("count only") for every kind by default; HR chooses a limit per test.
    """
    return DEFAULT_EXAM_EXIT_LIMIT if kind in EXIT_LIMIT_KINDS else None


def option_uncovered(item: dict, choice: dict) -> bool:
    """True when an option has no text, no picture of its own and the question
    has no picture that could show it (spec 020)."""
    return (
        not (choice.get("text") or "").strip()
        and not choice.get("stimulus_asset_id")
        and not item.get("stimulus_asset_id")
    )


def choice_problems(item: dict, number: int) -> list[str]:
    """Why a single-choice question's options cannot be published (spec 020)."""
    choices = item.get("choices", [])
    problems = []
    if not MIN_CHOICES <= len(choices) <= MAX_CHOICES:
        problems.append(f"Question {number}: a question has 2 to 8 options (A to H).")
    elif [choice.get("id") for choice in choices] != list(CHOICE_LETTERS[: len(choices)]):
        problems.append(f"Question {number}: options must be lettered A, B, C ... in order.")
    if any(option_uncovered(item, choice) for choice in choices):
        problems.append(f"Question {number}: options without text need a picture that shows them.")
    return problems


def is_draft(status: str | None) -> bool:
    return status in DRAFT_STATES


def section_of(item: dict) -> str:
    return (item.get("section") or item.get("dimension") or DEFAULT_SECTION).strip()[:240]


def key_problem(item: dict | None, answer) -> str | None:
    """Why one answer key cannot be used, or None when it is valid."""
    if item is None:
        return "This key refers to a question that is not in the test."
    if item["kind"] == "single_choice":
        if answer not in {choice["id"] for choice in item.get("choices", [])}:
            return KEY_NOT_AN_OPTION
    elif item["kind"] == "numeric_entry":
        try:
            numeric_value(answer)
        except ValueError:
            return "The key must be a number or a fraction."
    else:
        return "Only single-choice and numeric questions take an answer key."
    return None


def _problem(item_id, message):
    return {"item_id": item_id, "message": message} if item_id else {"message": message}


def publish_problems(
    *,
    items: list[dict],
    passages: list[dict],
    keys: dict,
    languages: list[str],
    track: str,
    time_limit_minutes: int | None,
    marker_mode: str,
    available_assets: set[str],
    guides: dict[str, str] | None = None,
) -> list[dict]:
    """Everything that blocks publication. An empty list means ready."""
    problems = []
    if not items:
        problems.append(_problem(None, "Add at least one question."))
    if track == "exam" and not time_limit_minutes:
        problems.append(_problem(None, "An exam needs a time limit."))
    passage_ids = {passage["id"] for passage in passages}
    passage_ar = {passage["id"] for passage in passages if passage.get("text_ar")}
    for number, item in enumerate(items, start=1):
        identity = item["original_id"]
        kind = item["kind"]
        if not item.get("is_active", True):
            problems.append(_problem(identity, "Remove or restore the inactive question."))
        if kind == "single_choice":
            for message in choice_problems(item, number):
                problems.append(_problem(identity, message))
        if kind in OBJECTIVE_KINDS:
            if identity not in keys:
                problems.append(_problem(identity, "This question has no answer key."))
            else:
                reason = key_problem(item, keys[identity])
                if reason:
                    problems.append(_problem(identity, reason))
        if kind == "scale" and (item.get("scale_min"), item.get("scale_max")) != (1, 10):
            problems.append(_problem(identity, "Scale questions use the 1 to 10 scale."))
        if kind == "scale" and scale_points.points_incomplete(item.get("scale_labels")):
            problems.append(_problem(identity, scale_points.POINTS_INCOMPLETE.format(n=number)))
        if kind == "free_text" and marker_mode not in WRITTEN_MARKING and track == "exam":
            problems.append(
                _problem(
                    identity,
                    "A written question needs marking: choose AI, mixed or human marking.",
                )
            )
        if item.get("passage_id") and item["passage_id"] not in passage_ids:
            problems.append(_problem(identity, "The shared passage is missing."))
        references = [item.get("stimulus_asset_id"), item.get("audio_asset_id")] + [
            choice.get("stimulus_asset_id") for choice in item.get("choices", [])
        ]
        if any(ref and str(ref) not in available_assets for ref in references):
            problems.append(_problem(identity, "An image is missing from this test."))
        if item.get("media_required") and not item.get("stimulus_asset_id"):
            problems.append(_problem(identity, "Attach the required image."))
        if "ar" in languages:
            missing = (
                not item.get("prompt_ar")
                or any(
                    # A letter-only option (no English text) needs no Arabic text either.
                    (choice.get("text") or "").strip() and not choice.get("text_ar")
                    for choice in item.get("choices", [])
                )
                or (item.get("table") and not item.get("table_ar"))
                or (item.get("passage_id") and item["passage_id"] not in passage_ar)
            )
            labels = item.get("scale_labels") or {}
            if (labels.get("min") and not labels.get("min_ar")) or (
                labels.get("max") and not labels.get("max_ar")
            ):
                missing = True
            if scale_points.arabic_points_missing(labels):
                missing = True
            if missing:
                problems.append(_problem(identity, "The Arabic text is incomplete."))
    if marker_mode == "ai" and track == "exam":
        problems.extend(ai_marking_problems(items, guides or {}))
    for item_id in keys:
        if item_id not in {item["original_id"] for item in items}:
            problems.append(_problem(item_id, "A key refers to a question that was removed."))
    return problems


AI_GUIDE_MISSING = "AI marking needs a marking guide for this written question."
AI_RANGE_MISSING = "AI marking needs a mark range for this written question."


def ai_marking_problems(
    items: list[dict], guides: dict[str, str], ranges: dict[str, tuple] | None = None
) -> list[dict]:
    """Written questions that cannot be marked by AI: no guide, or no mark range.

    ``ranges`` (item id -> (min, max)) is checked once the scoring rules exist.
    """
    problems = []
    for item in items:
        if item["kind"] != "free_text":
            continue
        identity = item["original_id"]
        if not (guides.get(identity) or "").strip():
            problems.append(_problem(identity, AI_GUIDE_MISSING))
        elif ranges is not None:
            low, high = ranges.get(identity, (None, None))
            if low is None or high is None or float(high) <= float(low):
                problems.append(_problem(identity, AI_RANGE_MISSING))
    return problems


def suggested_marker_mode(items: list[dict], track: str) -> str | None:
    """The marking an exam needs for its questions, or None to leave it as set.

    Written questions with choice/number questions -> mixed; written only -> human.
    """
    kinds = {item.get("kind") for item in items}
    if track != "exam" or "free_text" not in kinds:
        return None
    return "mixed" if kinds & OBJECTIVE_KINDS else "human"


def item_setting_problem(item: dict | None, weight: int, guide: str) -> str | None:
    """Why a per-question weight or marking guide cannot be used, else None."""
    if item is None:
        return "There is no such question in this version."
    if item["kind"] == "scale":
        return "Rating questions are not scored, so they take no weight or guide."
    if not 1 <= weight <= MAX_WEIGHT:
        return f"A weight is a whole number from 1 to {MAX_WEIGHT}."
    if guide and item["kind"] != "free_text":
        return "Only written questions take a marking guide."
    if len(guide) > MAX_GUIDE_LENGTH:
        return f"A marking guide is at most {MAX_GUIDE_LENGTH} characters."
    return None


def default_rules(items: list[dict], keys: dict) -> dict:
    """Scoring by section: objective for keyed items, mean for scales, human for text."""
    method_of = {
        "single_choice": "objective",
        "numeric_entry": "objective",
        "scale": "mean",
        "free_text": "human",
    }
    groups: dict[tuple[str, str], list[str]] = {}
    for item in items:
        method = method_of[item["kind"]]
        groups.setdefault((section_of(item), method), []).append(item["original_id"])
    methods_per_section: dict[str, int] = {}
    for section, _ in groups:
        methods_per_section[section] = methods_per_section.get(section, 0) + 1
    labels = {"objective": "", "mean": " (rating)", "human": " (marked)"}
    dimensions = []
    for (section, method), ids in groups.items():
        name = section if methods_per_section[section] == 1 else section + labels[method]
        dimension = {"name": name[:240], "item_ids": ids, "reverse_ids": [], "method": method}
        if method == "human":
            dimension.update(
                rubric_reference="Marker rubric in the test's assessor notes",
                mark_min=0,
                mark_max=10,
                mark_step=1,
            )
        dimensions.append(dimension)
    objective = {item["original_id"] for item in items if item["kind"] in OBJECTIVE_KINDS}
    return {
        "dimensions": dimensions,
        "keys": {key: str(value) for key, value in keys.items() if key in objective},
    }
