from io import BytesIO
from base64 import b64decode
from uuid import UUID
import wave

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import assigned, source
from app.core.hci_media import wav_metadata
from app.core.hci_private import seal, unseal
from app.models.hci_delivery import HciAssignment
from app.models.hci_response_asset import HciResponseAsset


def wav():
    output = BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(b"\0\0" * 8000)
    return output.getvalue()


@pytest.fixture(autouse=True)
def collection(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)


def test_pcm_validation_rejects_truncated_and_wrong_content():
    assert wav_metadata(wav())["duration_seconds"] == 1
    for value in (b"not audio", wav()[:-1], b"RIFF" + b"\0" * 50):
        with pytest.raises(ValueError):
            wav_metadata(value)


def test_legacy_question_identity_does_not_change_when_optional_audio_fields_are_added():
    from app.domain.hci.content import item_identity

    item = {
        "kind": "single_choice",
        "prompt": "Legacy question",
        "choices": [{"id": "A", "text": "Alpha"}, {"id": "B", "text": "Beta"}],
    }
    legacy = (
        "single_choice",
        "Legacy question",
        "",
        "",
        "",
        0,
        0,
        "exact",
        (("Alpha", "", ""), ("Beta", "", "")),
    )
    assert item_identity(item) == legacy
    assert (
        item_identity(
            {**item, "audio_asset_id": None, "audio_required": False, "audio_transcript": ""}
        )
        == legacy
    )
    assert item_identity({**item, "audio_asset_id": "source-audio"}) != legacy


def test_speaking_response_is_encrypted_scoped_idempotent_and_erased(hci_api):
    h = hci_api
    version = source(h, human=True)
    campaign, assignment, me = assigned(h, version=version)
    identity = UUID(assignment["id"])
    # Synthetic immutable assignment packet, without altering published source.
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .where(HciAssignment.id == identity)
            .options(undefer(HciAssignment.encrypted_form))
        )
        packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
        packet["items"][0]["response_format"] = "speaking_audio"
        row.encrypted_form = seal(packet, row.company_id, row.id, "form")
        db.commit()
    assert (
        me(
            "POST", f"/{identity}/attachments?item_id=Q1&filename=voice.wav", content=wav()
        ).status_code
        == 409
    )
    started = data(
        me(
            "POST",
            f"/{identity}/start",
            json={"expected_revision": assignment["revision"], "consent": True, "language": "en"},
        )
    )
    upload = data(
        me("POST", f"/{identity}/attachments?item_id=Q1&filename=voice.wav", content=wav()), 201
    )
    assert (
        data(
            me("POST", f"/{identity}/attachments?item_id=Q1&filename=voice.wav", content=wav()), 201
        )["id"]
        == upload["id"]
    )
    assert "sha256" not in upload
    assert (
        me(
            "POST", f"/{identity}/attachments?item_id=Q2&filename=voice.wav", content=wav()
        ).status_code
        == 422
    )
    own = me("GET", f"/{identity}/attachments/{upload['id']}")
    assert own.content == wav() and own.headers["cache-control"] == "no-store"
    assert h.request("GET", f"/results/{identity}/attachments/{upload['id']}").status_code == 404
    answers = {"Q1": "attachment:" + upload["id"], "Q2": "Response two", "Q3": "Response three"}
    submitted = data(
        me(
            "POST",
            f"/{identity}/submit",
            json={"expected_revision": started["revision"], "answers": answers},
        )
    )
    assert h.request("GET", f"/results/{identity}/attachments/{upload['id']}").content == wav()
    assert (
        h.request("GET", f"/results/{identity}/attachments/{upload['id']}", actor="hr").status_code
        == 403
    )
    assert (
        h.request(
            "GET", f"/results/{identity}/attachments/{upload['id']}", actor="foreign"
        ).status_code
        == 404
    )
    with h.factory() as db:
        stored = db.scalar(
            select(HciResponseAsset).options(undefer(HciResponseAsset.encrypted_payload))
        )
        assert stored.encrypted_payload.startswith("hci:assessor:v1:")
        assert (
            b64decode(
                unseal(stored.encrypted_payload, stored.company_id, stored.id, "response_asset")[
                    "data"
                ]
            )
            == wav()
        )
        with pytest.raises(RuntimeError):
            unseal(stored.encrypted_payload, h.other_company_id, stored.id, "response_asset")
    data(me("POST", f"/{identity}/withdraw", json={"expected_revision": submitted["revision"]}))
    assert me("GET", f"/{identity}/attachments/{upload['id']}").status_code == 404
    with h.factory() as db:
        assert db.scalar(select(HciResponseAsset.encrypted_payload)) is None
