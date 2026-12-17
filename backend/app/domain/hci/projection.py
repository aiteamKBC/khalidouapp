"""What an employee may see of a question: never keys, rationale or review notes.

One projection serves the open-track player, the exam station and the bank
preview, so "preview exactly as the employee sees it" stays true. Pure rules.
"""

from app.domain.hci import scale_points

# Fields copied as they are. Anything not listed (answer keys, rationale,
# reviewer references, audience restrictions, source notes) is never sent.
EMPLOYEE_ITEM_FIELDS = frozenset(
    {
        "original_id",
        "prompt",
        "kind",
        "numeric_format",
        "dimension",
        "scale_min",
        "scale_max",
        "stimulus_asset_id",
        "media_required",
        "audio_asset_id",
        "audio_required",
        "stimulus_text",
        "stimulus_language",
        "response_format",
    }
)
# Spec 013 display fields, sent only when the item uses them so older forms
# keep their exact shape.
OPTIONAL_DISPLAY_FIELDS = ("section", "passage_id", "allow_na")


def _table(item: dict, language: str):
    if language == "ar" and item.get("table_ar"):
        return item["table_ar"]
    return item.get("table")


def _labels(item: dict, language: str):
    labels = item.get("scale_labels")
    if not labels:
        return None
    if language == "ar":
        shown = {
            "min": labels.get("min_ar") or labels.get("min", ""),
            "max": labels.get("max_ar") or labels.get("max", ""),
        }
    else:
        shown = {"min": labels.get("min", ""), "max": labels.get("max", "")}
    # Spec 021: every point labelled; sent only when used so older forms keep their shape.
    points = scale_points.shown_points(labels, language == "ar")
    if points is not None:
        shown["points"] = points
    return shown


# The legacy "dimension" label is a section name too (older HCI papers show it).
HIDDEN_SECTION = {"section": "", "section_ar": "", "section_en": "", "dimension": ""}


def hide_sections(public: dict) -> dict:
    """Spec 020: the test hides section names, so the person sees "Question N".

    Only the packet sent to the person changes; scoring keeps the real sections.
    """
    public.update(HIDDEN_SECTION)
    return public


def employee_item(item: dict, language: str, *, show_sections: bool = True) -> dict:
    """The item in the attempt language, without anything assessor-only."""
    public = {key: value for key, value in item.items() if key in EMPLOYEE_ITEM_FIELDS}
    if language == "ar":
        public["prompt"] = item.get("prompt_ar", "")
    public["choices"] = []
    for choice in item.get("choices", []):
        shown = {key: value for key, value in choice.items() if key != "text_ar"}
        if language == "ar":
            shown["text"] = choice.get("text_ar") or choice.get("text", "")
        public["choices"].append(shown)
    if language == "ar" and item.get("section_ar"):
        public["section"] = item["section_ar"]
        # Results are keyed by the English section name; this maps them back.
        public["section_en"] = item.get("section", "")
    for key in OPTIONAL_DISPLAY_FIELDS:
        if key == "section" and "section" in public:
            continue
        if item.get(key):
            public[key] = item[key]
    table = _table(item, language)
    if table:
        public["table"] = {
            "headers": list(table["headers"]),
            "rows": [list(r) for r in table["rows"]],
        }
    labels = _labels(item, language)
    if labels is not None:
        public["scale_labels"] = labels
    if not show_sections:
        hide_sections(public)
    return public


def employee_passages(passages: list[dict], language: str) -> list[dict]:
    return [
        {
            "id": passage["id"],
            "text": (passage.get("text_ar") or passage["text"])
            if language == "ar"
            else passage["text"],
        }
        for passage in passages or []
    ]


def _item_has_arabic(item: dict, code: str) -> bool:
    if not item.get("prompt_ar"):
        return False
    # A letter-only option (spec 020: no text, shown in the picture) needs no Arabic.
    if not all(
        choice.get("text_ar") or not (choice.get("text") or "").strip() or code == "NVR"
        for choice in item.get("choices", [])
    ):
        return False
    if item.get("table") and not item.get("table_ar"):
        return False
    labels = item.get("scale_labels") or {}
    if (labels.get("min") and not labels.get("min_ar")) or (
        labels.get("max") and not labels.get("max_ar")
    ):
        return False
    if scale_points.arabic_points_missing(labels):
        return False
    return True


def available_languages(code: str, items: list[dict], passages: list[dict] = ()) -> list[str]:
    """Arabic only when every question, option, table, anchor and passage has it."""
    used = {item.get("passage_id") for item in items if item.get("passage_id")}
    arabic = (
        code != "ENG"
        and all(_item_has_arabic(item, code) for item in items)
        and all(p.get("text_ar") for p in passages or [] if p.get("id") in used)
    )
    return ["en", "ar"] if arabic else ["en"]
