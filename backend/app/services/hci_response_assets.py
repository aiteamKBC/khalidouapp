"""Encrypted, owner-scoped speaking and passive work samples, with response retention."""

from base64 import b64decode, b64encode
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.orm import undefer

from app.core.exceptions import ApiError
from app.core.hci_media import wav_metadata
from app.core.hci_private import seal, unseal
from app.models.hci_response_asset import HciResponseAsset
from app.services.hci_attempts import _open, _packet, own_assignment
from app.services.hci_delivery import now, utc
from app.services.hci_foundation import commit

MAX_BYTES = 8 * 1024 * 1024
MAX_ATTEMPT_BYTES = 24 * 1024 * 1024


def metadata(row):
    return {
        "id": str(row.id),
        "item_id": row.item_id,
        "original_name": row.original_name,
        "content_type": row.content_type,
        "byte_size": row.byte_size,
    }


def upload(db, employee, assignment_id, item_id, filename, content):
    row, campaign = own_assignment(db, employee, assignment_id, lock=True, private=True)
    _open(campaign, row)
    if row.status != "in_progress":
        raise ApiError("HCI_ATTEMPT_FROZEN", "Upload only during your active assessment.", 409)
    item = next((value for value in _packet(row)["items"] if value["original_id"] == item_id), None)
    if not item or item["kind"] != "free_text" or item.get("response_format", "text") == "text":
        raise ApiError(
            "HCI_ATTACHMENT_NOT_ALLOWED", "This source item does not accept attachments.", 422
        )
    if not content or len(content) > MAX_BYTES:
        raise ApiError("HCI_ATTACHMENT_SIZE", "Use an attachment between1 byte and8 MB.", 413)
    content_type = "audio/wav" if item["response_format"] == "speaking_audio" else "text/plain"
    try:
        if content_type == "audio/wav":
            wav_metadata(content)
        else:
            text = content.decode("utf-8")
            if len(content) > 256 * 1024 or any(
                ord(char) < 32 and char not in "\t\r\n" for char in text
            ):
                raise ValueError("Work samples must be passive UTF-8 plain text up to256 KB.")
    except (ValueError, UnicodeError) as error:
        raise ApiError("HCI_ATTACHMENT_FORMAT", str(error), 422) from None
    digest = sha256(content).hexdigest()
    existing = db.scalar(
        select(HciResponseAsset).where(
            HciResponseAsset.company_id == employee.company_id,
            HciResponseAsset.assignment_id == row.id,
            HciResponseAsset.item_id == item_id,
            HciResponseAsset.sha256 == digest,
        )
    )
    if existing:
        return metadata(existing)
    count, total = db.execute(
        select(func.count(), func.coalesce(func.sum(HciResponseAsset.byte_size), 0)).where(
            HciResponseAsset.company_id == employee.company_id,
            HciResponseAsset.assignment_id == row.id,
        )
    ).one()
    if count >= 12 or total + len(content) > MAX_ATTEMPT_BYTES:
        raise ApiError(
            "HCI_ATTACHMENT_BUDGET",
            "This assessment supports up to12 files and24 MB in total.",
            413,
        )
    identity = uuid4()
    name = (
        "".join(
            char
            for char in filename.replace("\\", "/").split("/")[-1]
            if 32 <= ord(char) and char not in '"'
        )[:240]
        or "response"
    )
    asset = HciResponseAsset(
        id=identity,
        company_id=employee.company_id,
        assignment_id=row.id,
        item_id=item_id,
        original_name=name,
        content_type=content_type,
        byte_size=len(content),
        sha256=digest,
        encrypted_payload=seal(
            {"data": b64encode(content).decode("ascii")},
            employee.company_id,
            identity,
            "response_asset",
        ),
    )
    db.add(asset)
    commit(db)
    return metadata(asset)


def validate_references(db, assignment, items, answers):
    expected = {
        key: value[11:]
        for key, value in answers.items()
        if isinstance(value, str) and value.startswith("attachment:")
    }
    if not expected:
        return
    try:
        identities = [UUID(value) for value in expected.values()]
    except ValueError:
        raise ApiError(
            "HCI_ATTACHMENT_NOT_FOUND", "Choose a retained file uploaded for this response.", 422
        ) from None
    assets = {
        str(row.id): row
        for row in db.scalars(
            select(HciResponseAsset).where(
                HciResponseAsset.company_id == assignment.company_id,
                HciResponseAsset.assignment_id == assignment.id,
                HciResponseAsset.id.in_(identities),
                HciResponseAsset.encrypted_payload.is_not(None),
            )
        )
    }
    item_map = {row["original_id"]: row for row in items}
    if any(
        identity not in assets
        or assets[identity].item_id != key
        or item_map.get(key, {}).get("response_format", "text") == "text"
        for key, identity in expected.items()
    ):
        raise ApiError(
            "HCI_ATTACHMENT_NOT_FOUND",
            "A file belongs to a different response or is no longer retained.",
            422,
        )


def erase(db, assignment_id, company_id):
    db.execute(
        update(HciResponseAsset)
        .where(
            HciResponseAsset.assignment_id == assignment_id,
            HciResponseAsset.company_id == company_id,
        )
        .values(encrypted_payload=None)
    )


def _read(db, assignment, campaign, identity):
    if (
        assignment.status not in {"in_progress", "submitted"}
        or not assignment.consented_at
        or (campaign.purge_after is not None and now() >= utc(campaign.purge_after))
    ):
        raise ApiError("HCI_ATTACHMENT_NOT_FOUND", "Response file is unavailable.", 404)
    asset = db.scalar(
        select(HciResponseAsset)
        .where(
            HciResponseAsset.id == identity,
            HciResponseAsset.company_id == assignment.company_id,
            HciResponseAsset.assignment_id == assignment.id,
        )
        .options(undefer(HciResponseAsset.encrypted_payload))
    )
    if asset is None or not asset.encrypted_payload:
        raise ApiError("HCI_ATTACHMENT_NOT_FOUND", "Response file is unavailable.", 404)
    content = b64decode(
        unseal(asset.encrypted_payload, asset.company_id, asset.id, "response_asset")["data"],
        validate=True,
    )
    db.commit()
    return content, metadata(asset)


def own_read(db, employee, assignment_id, identity):
    assignment, campaign = own_assignment(db, employee, assignment_id)
    return _read(db, assignment, campaign, identity)


def assessor_read(db, context, assignment_id, identity):
    from app.models.hci_delivery import HciAssignment
    from app.services.hci_reporting import scoped_assignments

    context.require("hci.assessor.manage")
    context.require("hci.results.view")
    pair = db.execute(
        scoped_assignments(db, context).where(HciAssignment.id == assignment_id)
    ).first()
    if pair is None or pair[0].status != "submitted":
        raise ApiError(
            "HCI_ATTACHMENT_NOT_FOUND", "Submitted response file was not found in your scope.", 404
        )
    return _read(db, pair[0], pair[1], identity)
