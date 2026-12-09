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
    identity = (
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
    # Keep published pre-audio question fingerprints byte-for-byte stable.
    # Optional metadata must not make an old exam appear to be an alternate form.
    return (
        identity + ("audio", str(item["audio_asset_id"]))
        if item.get("audio_asset_id")
        else identity
    )


def preparation_problems(source: dict, items: list[dict], available_assets: set[str]) -> list[str]:
    problems = []
    if not items:
        problems.append("Add the original questions before review.")
    if source.get("bank_type", "original") != "expanded_technical" and any(
        not item.get("is_active", True) for item in items
    ):
        problems.append(
            "An original scientific form cannot silently omit retired items. Preserve a complete reviewed source form."
        )
    if not all(
        source.get(key)
        for key in ("document_name", "source_version", "sha256", "scientific_references")
    ):
        problems.append("Record the original document, version, hash and scientific references.")
    for item in items:
        asset = item.get("stimulus_asset_id")
        audio = item.get("audio_asset_id")
        if item.get("audio_required") and not audio:
            problems.append("Required source audio must be attached before review.")
        if item.get("media_required") and not asset:
            problems.append("Required source figures must be attached before review.")
        references = (
            ([asset] if asset else [])
            + ([audio] if audio else [])
            + [
                choice["stimulus_asset_id"]
                for choice in item.get("choices", [])
                if choice.get("stimulus_asset_id")
            ]
        )
        if any(reference not in available_assets for reference in references):
            problems.append("An item references a figure outside this instrument.")
    return list(dict.fromkeys(problems))


def source_item_audience_eligible(item: dict, level: str | None, department_id: str | None) -> bool:
    levels = item.get("seniority_levels", ["junior", "mid", "senior", "lead"])
    return bool(
        item.get("is_active", True)
        and (set(levels) == {"junior", "mid", "senior", "lead"} or level in levels)
        and (not item.get("department_ids") or department_id in item["department_ids"])
    )


def technical_item_eligible(
    item: dict, specialization: str, stack: str, level: str, department_id: str | None = None
) -> bool:
    return bool(
        source_item_audience_eligible(item, level, department_id)
        and item.get("specialization") == specialization
        and item.get("stack") == stack
    )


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
