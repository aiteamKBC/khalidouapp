def item_identity(item: dict) -> tuple:
    normalized = lambda value: " ".join((value or "").split())
    choices = tuple(
        sorted(
            (
                normalized(c.get("text")),
                normalized(c.get("text_ar")),
                str(c.get("stimulus_asset_id") or ""),
            )
            for c in item.get("choices", [])
        )
    )
    return (
        str(item.get("kind", "single_choice")),
        normalized(item.get("prompt")),
        normalized(item.get("prompt_ar")),
        normalized(item.get("stimulus_text")),
        str(item.get("stimulus_asset_id") or ""),
        item.get("scale_min") or 0,
        item.get("scale_max") or 0,
        str(item.get("numeric_format") or "exact"),
        choices,
    )


def preparation_problems(source: dict, items: list[dict], available_assets: set[str]) -> list[str]:
    problems = []
    if not items:
        problems.append("Add the original questions before review.")
    if not all(
        source.get(key)
        for key in ("document_name", "source_version", "sha256", "scientific_references")
    ):
        problems.append("Record the original document, version, hash and scientific references.")
    for item in items:
        asset = item.get("stimulus_asset_id")
        if item.get("media_required") and not asset:
            problems.append("Required source figures must be attached before review.")
        references = ([asset] if asset else []) + [
            choice["stimulus_asset_id"]
            for choice in item.get("choices", [])
            if choice.get("stimulus_asset_id")
        ]
        if any(reference not in available_assets for reference in references):
            problems.append("An item references a figure outside this instrument.")
    return list(dict.fromkeys(problems))


def assessor_matches(items: list[dict], answers: list[dict]) -> bool:
    from app.domain.hci.scoring import numeric_value

    by_id = {item["original_id"]: item for item in items}
    keys = {entry["item_id"]: entry["answer"] for entry in answers}
    if not set(keys) <= set(by_id):
        return False
    for original_id, item in by_id.items():
        if item["kind"] == "single_choice":
            if keys.get(original_id) not in {choice["id"] for choice in item["choices"]}:
                return False
        elif item["kind"] == "numeric_entry":
            try:
                numeric_value(keys.get(original_id))
            except ValueError:
                return False
    return True
