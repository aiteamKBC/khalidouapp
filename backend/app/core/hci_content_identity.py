import hashlib
import json


def content_fingerprint(source: dict, items: list[dict]) -> str:
    return hashlib.sha256(
        json.dumps(
            {"source": source, "items": items},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
