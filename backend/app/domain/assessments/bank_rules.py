"""Test-bank rules for spec 013: storage class, publish readiness, default scoring.

Pure functions. Problems never quote question text or answer keys; they name
the item ID and what is missing, so they are safe to show and to log counts of.
"""

from app.domain.hci.scoring import numeric_value

DRAFT_STATES = frozenset({"draft", "in_review", "approved"})
OBJECTIVE_KINDS = frozenset({"single_choice", "numeric_entry"})
DEFAULT_SECTION = "Total"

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
            return "The key must be one of the question's option letters."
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
) -> list[dict]:
    """Everything that blocks publication. An empty list means ready."""
    problems = []
    if not items:
        problems.append(_problem(None, "Add at least one question."))
    if track == "exam" and not time_limit_minutes:
        problems.append(_problem(None, "An exam needs a time limit."))
    passage_ids = {passage["id"] for passage in passages}
    passage_ar = {passage["id"] for passage in passages if passage.get("text_ar")}
    for item in items:
        identity = item["original_id"]
        kind = item["kind"]
        if not item.get("is_active", True):
            problems.append(_problem(identity, "Remove or restore the inactive question."))
        if kind in OBJECTIVE_KINDS:
            if identity not in keys:
                problems.append(_problem(identity, "This question has no answer key."))
            else:
                reason = key_problem(item, keys[identity])
                if reason:
                    problems.append(_problem(identity, reason))
        if kind == "scale" and (item.get("scale_min"), item.get("scale_max")) != (1, 10):
            problems.append(_problem(identity, "Scale questions use the 1 to 10 scale."))
        if kind == "free_text" and marker_mode != "human" and track == "exam":
            problems.append(
                _problem(identity, "A free-text question needs a human marker for this exam.")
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
                or any(not choice.get("text_ar") for choice in item.get("choices", []))
                or (item.get("table") and not item.get("table_ar"))
                or (item.get("passage_id") and item["passage_id"] not in passage_ar)
            )
            labels = item.get("scale_labels") or {}
            if (labels.get("min") and not labels.get("min_ar")) or (
                labels.get("max") and not labels.get("max_ar")
            ):
                missing = True
            if missing:
                problems.append(_problem(identity, "The Arabic text is incomplete."))
    for item_id in keys:
        if item_id not in {item["original_id"] for item in items}:
            problems.append(_problem(item_id, "A key refers to a question that was removed."))
    return problems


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
