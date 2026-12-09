import hashlib
import io
import os
import warnings
from pathlib import Path
from uuid import UUID, uuid4

from PIL import Image, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_media import wav_metadata
from app.models.hci_content import HciContentAsset
from app.services.hci_access import HciContext
from app.services.hci_content import instrument_or_404


MAX_ASSET_BYTES = 8 * 1024 * 1024


def asset_data(asset: HciContentAsset) -> dict:
    return {
        "id": str(asset.id),
        "original_name": asset.original_name,
        "content_type": asset.content_type,
        "byte_size": asset.byte_size,
        "sha256": asset.sha256,
    }


def asset_path(asset: HciContentAsset) -> Path:
    root = settings.hci_content_storage_path.resolve()
    candidate = root / asset.storage_key
    if candidate.is_symlink() or not candidate.resolve().is_relative_to(root):
        raise ApiError("HCI_ASSET_UNAVAILABLE", "Source figure is unavailable.", 404)
    return candidate.resolve()


def create_asset(
    db: Session, context: HciContext, instrument_id: UUID, filename: str, content: bytes
) -> tuple[dict, bool]:
    context.require("hci.content.manage", company_write=True)
    instrument_or_404(db, context, instrument_id)
    if not content or len(content) > MAX_ASSET_BYTES:
        raise ApiError("HCI_ASSET_SIZE", "Source figures must be between 1 byte and 8 MB.", 413)
    try:
        if content[:4] == b"RIFF":
            wav_metadata(content)
            content_type = "audio/wav"
        else:
            content_type = _image_type(content)
    except (ValueError, OSError):
        raise ApiError(
            "HCI_INVALID_FIGURE",
            "Upload a verified PNG/JPEG figure or PCM WAV source audio, up to8 MB.",
            422,
        ) from None
    return _persist_asset(db, context, instrument_id, filename, content, content_type)


def _image_type(content: bytes) -> str:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            image = Image.open(io.BytesIO(content))
            if image.format not in {"PNG", "JPEG"} or image.width * image.height > 20_000_000:
                raise ValueError("Unsupported source figure")
            content_type = "image/png" if image.format == "PNG" else "image/jpeg"
            image.verify()
            return content_type
    except (
        ValueError,
        OSError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise ApiError(
            "HCI_INVALID_FIGURE",
            "Upload an original PNG or JPEG figure up to 20 million pixels.",
            422,
        ) from None


def _persist_asset(db, context, instrument_id, filename, content, content_type):
    digest = hashlib.sha256(content).hexdigest()
    existing = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.company_id == context.admin.company_id,
            HciContentAsset.instrument_id == instrument_id,
            HciContentAsset.sha256 == digest,
        )
    )
    if existing is not None:
        path = asset_path(existing)
        if not path.is_file() or path.stat().st_size != existing.byte_size:
            raise ApiError(
                "HCI_ASSET_UNAVAILABLE", "An existing source figure needs storage recovery.", 503
            )
        return asset_data(existing), False
    key = f"{context.admin.company_id}/{instrument_id}/{uuid4().hex}.bin"
    filename = (
        "".join(
            char for char in filename.replace("\\", "/").split("/")[-1] if ord(char) >= 32
        ).strip()
        or "source-figure"
    )
    asset = HciContentAsset(
        company_id=context.admin.company_id,
        instrument_id=instrument_id,
        storage_key=key,
        original_name=filename[:255],
        content_type=content_type,
        byte_size=len(content),
        sha256=digest,
    )
    destination = asset_path(asset)
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = destination.with_suffix(".pending")
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            if handle.write(content) != len(content):
                raise OSError("Incomplete write")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, destination)
        if os.name != "nt":
            descriptor = os.open(destination.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
    except OSError:
        temporary.unlink(missing_ok=True)
        destination.unlink(missing_ok=True)
        raise ApiError(
            "HCI_STORAGE_UNAVAILABLE", "The figure could not be saved. Try again.", 503
        ) from None
    db.add(asset)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        destination.unlink(missing_ok=True)  # This transaction never reached commit.
        existing = db.scalar(
            select(HciContentAsset).where(
                HciContentAsset.company_id == context.admin.company_id,
                HciContentAsset.instrument_id == instrument_id,
                HciContentAsset.sha256 == digest,
            )
        )
        if existing is not None:
            return asset_data(existing), False
        raise ApiError(
            "HCI_ASSET_CONFLICT", "The figure changed. Refresh and try again.", 409
        ) from None
    try:
        db.commit()
    except Exception:
        db.rollback()
        # A lost commit acknowledgement may mean the row was accepted. Retain
        # the immutable file; a retry deduplicates by company/instrument/hash.
        raise ApiError(
            "HCI_ASSET_CONFIRMATION",
            "The save could not be confirmed. The source is retained; retry safely.",
            503,
        ) from None
    return asset_data(asset), True


def read_asset(db: Session, context: HciContext, asset_id: UUID) -> tuple[HciContentAsset, Path]:
    context.require("hci.content.view")
    asset = db.scalar(
        select(HciContentAsset).where(
            HciContentAsset.id == asset_id, HciContentAsset.company_id == context.admin.company_id
        )
    )
    if asset is None:
        raise ApiError("HCI_ASSET_NOT_FOUND", "Source figure was not found.", 404)
    path = asset_path(asset)
    if not path.is_file() or path.stat().st_size != asset.byte_size:
        raise ApiError(
            "HCI_ASSET_UNAVAILABLE", "Source figure is unavailable. Contact the owner.", 503
        )
    db.commit()  # Do not pin a DB connection while streaming the file.
    return asset, path
