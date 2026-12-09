import hashlib
import json


def question_set_fingerprint(items: list[dict]) -> str:
    from app.domain.hci.content import item_identity

    return hashlib.sha256(
        json.dumps(sorted(item_identity(item) for item in items), ensure_ascii=False).encode(
            "utf-8"
        )
    ).hexdigest()


def content_fingerprint(source: dict, items: list[dict]) -> str:
    return hashlib.sha256(
        json.dumps(
            {"source": source, "items": items},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
