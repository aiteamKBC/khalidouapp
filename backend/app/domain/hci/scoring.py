"""Source-defined scoring only. No clinical labels, composite scores or norms."""

from decimal import Decimal, ROUND_HALF_UP
from math import ceil, gcd

# Answer value for "not applicable" on a scale item that allows it (spec 013).
NOT_APPLICABLE = "na"


def numeric_value(value) -> tuple[int, int]:
    if type(value) not in (str, int) or len(str(value)) > 120:
        raise ValueError("Enter a bounded exact number or fraction.")
    raw = str(value).strip().removesuffix("%").strip()
    if not raw or any(char not in "0123456789.+-/" for char in raw) or raw.count("/") > 1:
        raise ValueError("Enter a finite exact number or fraction.")
    try:
        parts = raw.split("/")
        a, b = Decimal(parts[0]).as_integer_ratio()
        c, d = Decimal(parts[1]).as_integer_ratio() if len(parts) == 2 else (1, 1)
        numerator, denominator = a * d, b * c
        if denominator == 0:
            raise ValueError()
        if denominator < 0:
            numerator, denominator = -numerator, -denominator
        common = gcd(numerator, denominator)
        return numerator // common, denominator // common
    except Exception:
        raise ValueError(
            "Enter a finite exact number or a fraction with a nonzero denominator."
        ) from None


def valid_numeric(value, format_: str = "exact") -> tuple[int, int]:
    result = numeric_value(value)
    if format_ == "two_decimal":
        text = str(value).strip().removesuffix("%").strip()
        if "/" in text or "." not in text or len(text.rsplit(".", 1)[1]) != 2:
            raise ValueError("This source item requires exactly two decimal places.")
    return result


def rounded(value: float) -> float:
    return float(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def score_dimensions(items: list[dict], answers: dict, rules: dict) -> dict:
    by_id = {item["original_id"]: item for item in items}
    output = {}
    for dimension in rules["dimensions"]:
        ids = dimension["item_ids"]
        reverse = set(dimension.get("reverse_ids", []))
        values = []
        for key in ids:
            raw = answers.get(key)
            if raw is None:
                continue
            item = by_id[key]
            if item["kind"] == "scale" and raw == NOT_APPLICABLE and item.get("allow_na"):
                # N/A is a deliberate answer that is excluded from the mean.
                continue
            if item["kind"] == "scale":
                # bool is deliberately not accepted as an integer answer.
                if type(raw) is not int or not 1 <= raw <= 10:
                    raise ValueError("Scale responses must be integers from 1 to 10.")
                values.append(11 - raw if key in reverse else raw)
            elif item["kind"] in {"single_choice", "numeric_entry"}:
                correct = (
                    raw == rules["keys"][key]
                    if item["kind"] == "single_choice"
                    else valid_numeric(raw, item.get("numeric_format", "exact"))
                    == numeric_value(rules["keys"][key])
                )
                values.append(10 if correct else 0)
            else:
                # Writing/speaking/work samples require an authorized human rubric score.
                if isinstance(raw, str) and raw.strip():
                    values.append(0)  # Counts a response; never generates a human mark.
                continue
        method = dimension["method"]
        required = len(ids) if method == "objective" else ceil(0.75 * len(ids))
        if method == "objective":
            # On a deliberately submitted, valid objective form, blank is wrong.
            # Preserve 10 * correct / assigned in the stored result. The source's
            # one-decimal rating-report convention does not change exam accuracy.
            score = sum(values) / len(ids)
            state = "complete"
        elif method == "human":
            score, state = (
                None,
                "awaiting_assessor" if len(values) >= required else "insufficient_answers",
            )
        elif len(values) >= required:
            score, state = rounded(sum(values) / len(values)), "complete"
        else:
            score, state = None, "insufficient_answers"
        output[dimension["name"]] = {
            "score": score,
            "valid_count": len(ids) if method == "objective" else len(values),
            "answered_count": len(values),
            "item_count": len(ids),
            "required_count": required,
            "state": state,
            "scale_min": dimension.get("mark_min", 1)
            if method == "human"
            else 0
            if method == "objective"
            else 1,
            "scale_max": dimension.get("mark_max", 10) if method == "human" else 10,
        }
    return {
        "dimensions": output,
        "status": "development_only",
        "scale": "0–10 objective; 1–10 rating",
    }


def validate_rules(items: list[dict], rules: dict) -> None:
    by_id = {item["original_id"]: item for item in items}
    if not by_id or not rules.get("dimensions"):
        raise ValueError("Source dimensions are required.")
    names = set()
    covered = set()
    for dimension in rules["dimensions"]:
        ids = dimension["item_ids"]
        if dimension["name"] in names or not ids or len(ids) != len(set(ids)):
            raise ValueError("Dimensions and their item IDs must be nonempty and unique.")
        names.add(dimension["name"])
        if not set(ids) <= set(by_id) or not set(dimension.get("reverse_ids", [])) <= set(ids):
            raise ValueError("Scoring refers to an item outside the assigned source.")
        method = dimension["method"]
        kind = {"mean": "scale", "objective": "single_choice", "human": "free_text"}[method]
        if any(
            by_id[key]["kind"]
            not in ({"single_choice", "numeric_entry"} if method == "objective" else {kind})
            for key in ids
        ):
            raise ValueError("The source item type does not match its scoring method.")
        if method == "mean" and any(
            by_id[key].get("scale_min") != 1 or by_id[key].get("scale_max") != 10 for key in ids
        ):
            raise ValueError("This source rule supports the original 1–10 scale only.")
        if method == "objective":
            for key in ids:
                answer = rules.get("keys", {}).get(key)
                if by_id[key]["kind"] == "single_choice":
                    if answer not in {c["id"] for c in by_id[key]["choices"]}:
                        raise ValueError("Every objective item requires its authorized source key.")
                else:
                    numeric_value(answer)
        if method == "human" and (
            not dimension.get("rubric_reference")
            or dimension.get("mark_min", 1) >= dimension.get("mark_max", 10)
            or dimension.get("mark_step", 1) <= 0
        ):
            raise ValueError(
                "Human marking requires an original rubric reference, increasing bounds and its scoring increment."
            )
        covered.update(ids)
    if covered != set(by_id):
        raise ValueError("Every source item needs an explicit scoring dimension.")


def validate_answers(items: list[dict], answers: dict) -> None:
    by_id = {item["original_id"]: item for item in items}
    if not set(answers) <= set(by_id):
        raise ValueError("An answer refers to an item outside this form.")
    for key, value in answers.items():
        if value is None:
            continue
        item = by_id[key]
        if item["kind"] == "scale" and value == NOT_APPLICABLE and item.get("allow_na"):
            continue
        if item["kind"] == "scale":
            if type(value) is not int or not item["scale_min"] <= value <= item["scale_max"]:
                raise ValueError("Choose an integer inside the source scale.")
        elif item["kind"] == "single_choice":
            if value not in [choice["id"] for choice in item["choices"]]:
                raise ValueError("Choose an option from this form, or leave it blank.")
        elif item["kind"] == "numeric_entry":
            valid_numeric(value, item.get("numeric_format", "exact"))
        elif not isinstance(value, str) or len(value) > 10000:
            raise ValueError("Text responses must be at most 10000 characters.")
